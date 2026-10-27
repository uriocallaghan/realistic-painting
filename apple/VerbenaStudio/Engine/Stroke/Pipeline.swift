/**
 * The simulation pipeline: owns the compute pipelines and per-batch buffers,
 * builds the spatial cell grid on the CPU and records the ordered passes.
 *
 * Per batch (≤ 32 substeps):
 *   snapshot(rect) → P1 bristle_load → P2 deposit → snapshot → P3 displace →
 *   snapshot → P3b paste → snapshot → P4 mixwet → shade(rect + halo)
 * Drying (P5) runs on a timer over window-sized chunks of the whole canvas.
 *
 * Ink brushes replace deposit → mixwet with ink_deposit, which lays ink and water into the wash; the
 * wash (wash_step, then wash_lay once a frame) runs over the wet region until the paper is dry.
 */
import Foundation

private let CELL_SIZE = 16
private let MAX_CELLS = (1024 / CELL_SIZE) * (1024 / CELL_SIZE)
private let MAX_CELL_ITEMS = MAX_SPLATS * 16
/** halo around the contact bbox: displacement (3 px) + mixing (1 px) + kernel growth */
private let SIM_HALO: Double = 6
/** shade needs the Sobel ring plus the AO reach (shade.wgsl: 1.5 × 1.55⁶ ≈ 21 px) */
private let SHADE_HALO: Double = 22
/** Most wash steps a frame runs; a slow frame slows the wash rather than stalling the next one. */
private let MAX_WASH_STEPS: Double = 12
/** Room the wash steps get round fresh ink before the wet bounds come back from the GPU, px. */
private let WASH_ROOM: Double = 24
/** wash_lay.wgsl FAR: no wet pixel. */
private let WASH_FAR: Int32 = 1 << 30

/**
 * The TS `Promise<Map<string, number> | null>` a submit returns: GPU timings once the work is done.
 * `TimingsPromise.none` is the already-resolved null (no timing was asked for), so the hot path
 * allocates nothing.
 */
final class TimingsPromise {
  static let none = TimingsPromise(resolved: nil)
  private var resolved: Bool
  private var value: [String: Double]?
  private var waiters: [([String: Double]?) -> Void] = []

  init() { resolved = false }
  init(resolved value: [String: Double]?) {
    resolved = true
    self.value = value
  }

  func resolve(_ v: [String: Double]?) {
    if resolved { return }
    resolved = true
    value = v
    let w = waiters
    waiters = []
    for cb in w { cb(v) }
  }

  func then(_ cb: @escaping ([String: Double]?) -> Void) {
    if resolved { cb(value) } else { waiters.append(cb) }
  }

  /** Promise.all */
  static func all(_ list: [TimingsPromise], _ cb: @escaping ([[String: Double]?]) -> Void) {
    if list.isEmpty {
      cb([])
      return
    }
    var out = [[String: Double]?](repeating: nil, count: list.count)
    var left = list.count
    for (i, p) in list.enumerated() {
      p.then { v in
        out[i] = v
        left -= 1
        if left == 0 { cb(out) }
      }
    }
  }

  /** `rec.submit()` as the TS writes it: the returned promise resolves with the timings. */
  static func submit(_ rec: CommandRecorder, _ wantTiming: Bool) -> TimingsPromise {
    if !wantTiming {
      rec.submit()
      return .none
    }
    let p = TimingsPromise()
    rec.submit { p.resolve($0) }
    return p
  }
}

struct BatchBBox {
  var x0: Double
  var y0: Double
  var x1: Double
  var y1: Double
}

struct BatchInput {
  /** [x, y, r, force, vx, vy, bristle, substep] × count */
  var geom: [Float]
  var count: Int
  var bbox: BatchBBox
  /** travel distance per substep index, then the duration of each (MAX_SUBSTEPS_PER_BATCH apart) */
  var stepDs: [Float]
  var bristleCount: Int
  /** seconds covered by this batch */
  var dt: Double
  /** substeps in this batch */
  var substeps: Int
}

struct BatchResult {
  var rect: Rect
  var shadeRect: Rect
  var splats: Int
}

/** Called with the batch's command list and rect before anything is modified (undo snapshots). */
typealias BeforeSim = (CommandRecorder, Rect) -> Void

private final class WashSet {
  let u: GpuBuffer
  let bg: [BindGroup]
  init(u: GpuBuffer, bg: [BindGroup]) {
    self.u = u
    self.bg = bg
  }
}

/** Wet bounds on their way back from the GPU: steps run since, ink laid down since. */
private final class WashProbe {
  var steps = 0
  var fresh: Rect? = nil
}

final class Pipeline {
  private var pBristle: ComputePipeline!
  private var pDeposit: ComputePipeline!
  private var pDisplace: ComputePipeline!
  private var pPaste: ComputePipeline!
  private var pInkDeposit: ComputePipeline!
  private var pWashStep: ComputePipeline!
  private var pWashLay: ComputePipeline!
  private var pMixwet: ComputePipeline!
  private var pDry: ComputePipeline!
  private var pShade: ComputePipeline!
  private var pSubstrate: ComputePipeline!
  private var pMerge: ComputePipeline!
  private let mergeUniform: GpuBuffer

  private let uniform: GpuBuffer
  /** 144 bytes: i32 × 8, then f32 × 28 (stored as raw 32-bit words). */
  private var uniformData = [UInt32](repeating: 0, count: 36)
  private let substrateUniform: GpuBuffer
  /** Scanned ground height map (setScan) and the mid-grey 1×1 used without one. */
  private let scanFallback: GpuTexture
  private var scanTex: GpuTexture
  /** Visual relief settings the shade pass bakes into normals and AO. */
  var look: (heightScale: Double, weave: Double) = (IMPASTO_GAIN, 1)

  private let geom: GpuBuffer
  private let order: GpuBuffer
  private let ranges: GpuBuffer
  private let bstate: GpuBuffer
  private let sout: GpuBuffer
  private let stepDs: GpuBuffer
  private let cellStart: GpuBuffer
  private let cellCount: GpuBuffer
  private let cellItems: GpuBuffer

  // CPU scratch
  private var orderCpu = [UInt32](repeating: 0, count: MAX_SPLATS)
  private var rangesCpu = [UInt32](repeating: 0, count: MAX_BRISTLES * 2)
  private var perBristle = [UInt32](repeating: 0, count: MAX_BRISTLES)
  private var cellCountCpu = [UInt32](repeating: 0, count: MAX_CELLS)
  private var cellStartCpu = [UInt32](repeating: 0, count: MAX_CELLS)
  private var cellCursor = [UInt32](repeating: 0, count: MAX_CELLS)
  private var cellItemsCpu = [UInt32](repeating: 0, count: MAX_CELL_ITEMS)
  private var washUniformScratch = [UInt32](repeating: 0, count: 16)
  private var washChunks: [(lay: BindGroup, win: Rect)] = []
  private var wetScratch: [Int] = []
  private let washFarFill = [Int32](repeating: WASH_FAR, count: 4)

  private var bgBristle: BindGroup!
  private var bgDeposit: BindGroup!
  private var bgDisplace: BindGroup!
  private var bgPaste: BindGroup!
  private var bgInkDeposit: BindGroup!
  /**
   * Wash uniforms and bind groups: 'step' (water → spare, spare → water), and one per window-sized
   * chunk of the wet region for wash_lay. Keyed by chunk index; the TS key 'step' is `STEP_KEY`.
   */
  private var washSets: [Int: WashSet] = [:]
  private static let STEP_KEY = -1
  /** Every pixel the water may reach (nil: the paper is dry): the brush rects plus WASH.REACH. */
  private var washReach: Rect? = nil
  /** The part of it that may still be wet, where the steps run (walls no water crosses). */
  private var washBox: Rect? = nil
  /** How long the wash has run since ink last landed, steps owed. */
  private var washClock: Double = 0
  private var washOwed: Double = 0
  /** Wet bounds on their way back from the GPU: steps run since, ink laid down since. */
  private var washProbe: WashProbe? = nil
  /** The GPU found nothing wet: the next tick finishes the wash. */
  private var washDry = false
  /** The bounds staging buffer is mapped or about to be: no copy into it until it is back. */
  private var washReading = false
  private let washBounds: GpuBuffer
  private let washStaging: GpuBuffer
  private var bgMixwet: BindGroup!
  /** one per layer slot: drying runs on every wet layer, not only the active one */
  private var bgDry: [BindGroup] = []
  private var bgShade: BindGroup!
  private var boundGeneration = -1

  private var brush: BrushPreset? = nil
  private var brushSize: Double = 0
  /** Where this stroke's paste crumbs sit in the noise field (deposit.wgsl crumb). */
  private var crumbOffset_: (Double, Double) = (0, 0)
  private var dryClock: Double = 0
  /** document time (s) until which each layer slot may still hold wet paint (nil: a JS array hole) */
  private var wetUntil: [Double?] = []

  private let backend: MetalBackend
  private let canvas: CanvasState
  private var pigment: PigmentModel
  var params: SimParams

  init(_ backend: MetalBackend, _ canvas: CanvasState, _ pigment: PigmentModel, _ params: SimParams) {
    self.backend = backend
    self.canvas = canvas
    self.pigment = pigment
    self.params = params
    let b = backend
    func buffer(_ label: String, _ size: Int, _ usage: BufferUsage) -> GpuBuffer {
      b.createBuffer(BufferDesc(label: label, size: size, usage: usage))
    }
    uniform = buffer("frame-uniforms", 144, [.uniform, .copyDst])
    washBounds = buffer("wash-bounds", 16, [.storage, .copySrc, .copyDst])
    washStaging = buffer("wash-bounds-read", 16, [.mapRead, .copyDst])
    mergeUniform = buffer("merge-uniforms", 32, [.uniform, .copyDst])
    substrateUniform = buffer("substrate-uniforms", 48, [.uniform, .copyDst])
    scanFallback = b.createTexture(
      TextureDesc(label: "scan-fallback", width: 1, height: 1, format: .rgba8unorm, usage: [.sampled, .copyDst]))
    b.writeTexture(scanFallback, 0, 0, 1, 1, [UInt8]([128, 128, 128, 255]), bytesPerRow: 4)
    scanTex = scanFallback
    geom = buffer("splat-geom", MAX_SPLATS * SPLAT_FLOATS * 4, [.storage, .copyDst])
    order = buffer("splat-order", MAX_SPLATS * 4, [.storage, .copyDst])
    ranges = buffer("bristle-ranges", MAX_BRISTLES * 8, [.storage, .copyDst])
    bstate = buffer("bristle-state", MAX_BRISTLES * 48, [.storage, .copyDst])
    sout = buffer("splat-out", MAX_SPLATS * 32, [.storage, .copyDst])
    stepDs = buffer("step-ds", MAX_SUBSTEPS_PER_BATCH * 8, [.storage, .copyDst])
    cellStart = buffer("cell-start", MAX_CELLS * 4, [.storage, .copyDst])
    cellCount = buffer("cell-count", MAX_CELLS * 4, [.storage, .copyDst])
    cellItems = buffer("cell-items", MAX_CELL_ITEMS * 4, [.storage, .copyDst])
    compile()
  }

  var pigmentModel: PigmentModel { pigment }

  func setPigmentModel(_ model: PigmentModel) {
    if model.id == pigment.id { return }
    pigment = model
    compile()
    boundGeneration = -1
  }

  private func compile() {
    let b = backend
    let pw = pigment
    func p(_ label: String, _ shader: String, _ bindings: [BindingDesc]) -> ComputePipeline {
      b.createComputePipeline(ComputePipelineDesc(label: label, shader: shader, bindings: bindings))
    }
    func d(_ binding: Int, _ kind: BindingKind, _ format: TextureFormat? = nil, array: Bool = false)
      -> BindingDesc
    {
      BindingDesc(binding: binding, kind: kind, format: format, array: array)
    }
    pBristle = p(
      "bristle_load", ShaderCatalog.key("bristle_load", pigment: pw),
      [
        d(0, .uniform),
        d(1, .texture, .rgba16float),
        d(2, .texture, .r32float),
        d(3, .texture, .rgba16float),
        d(4, .storageRead),
        d(5, .storageRead),
        d(6, .storageRead),
        d(7, .storageRW),
        d(8, .storageRW),
        d(9, .storageRead),
        d(10, .texture, .r32float),
      ])
    pDeposit = p(
      "deposit", ShaderCatalog.key("deposit", pigment: pw),
      [
        d(0, .uniform),
        d(1, .texture, .rgba16float),
        d(2, .texture, .r32float),
        d(3, .texture, .rgba16float),
        d(4, .texture, .rgba8unorm),
        d(5, .storageTextureWrite, .rgba16float),
        d(6, .storageTextureWrite, .r32float),
        d(7, .storageTextureWrite, .rgba16float),
        d(8, .storageRead),
        d(9, .storageRead),
        d(10, .storageRead),
        d(11, .storageRead),
        d(12, .storageRead),
        d(13, .texture, .r32float),
      ])
    pDisplace = p(
      "displace", ShaderCatalog.key("displace", pigment: pw),
      [
        d(0, .uniform),
        d(1, .texture, .rgba16float),
        d(2, .texture, .r32float),
        d(3, .texture, .rgba16float),
        d(4, .storageTextureWrite, .rgba16float),
        d(5, .storageTextureWrite, .r32float),
        d(6, .storageTextureWrite, .rgba16float),
        d(7, .storageRead),
        d(8, .storageRead),
        d(9, .storageRead),
        d(10, .storageRead),
      ])
    pPaste = p(
      "paste", "paste.main",
      [
        d(0, .uniform),
        d(1, .texture, .r32float),
        d(2, .texture, .rgba16float),
        d(3, .storageTextureWrite, .r32float),
        d(4, .storageRead),
        d(5, .storageRead),
        d(6, .storageRead),
        d(7, .storageRead),
        d(8, .storageTextureWrite, .rgba16float),
      ])
    pMixwet = p(
      "mixwet", ShaderCatalog.key("mixwet", pigment: pw),
      [
        d(0, .uniform),
        d(1, .texture, .rgba16float),
        d(2, .texture, .r32float),
        d(3, .texture, .rgba16float),
        d(4, .storageTextureWrite, .rgba16float),
        d(5, .storageTextureWrite, .r32float),
        d(6, .storageTextureWrite, .rgba16float),
      ])
    pDry = p(
      "dry", "dry.main",
      [
        d(0, .uniform),
        d(1, .texture, .r32float),
        d(2, .texture, .rgba16float),
        d(3, .storageTextureWrite, .rgba16float),
      ])
    pShade = p(
      "shade", "shade.main",
      [
        d(0, .uniform),
        d(1, .texture, .r32float, array: true),
        d(2, .uniform),
        d(3, .texture, .rgba8unorm),
        d(4, .storageTextureWrite, .rgba16float),
      ])
    pMerge = p(
      "merge", "merge.main",
      [
        d(0, .uniform),
        d(1, .texture, .rgba16float),
        d(2, .texture, .r32float),
        d(3, .texture, .rgba16float),
        d(4, .texture, .rgba16float),
        d(5, .texture, .r32float),
        d(6, .texture, .rgba16float),
        d(7, .storageTextureWrite, .rgba16float),
        d(8, .storageTextureWrite, .r32float),
        d(9, .storageTextureWrite, .rgba16float),
      ])
    pInkDeposit = p(
      "ink_deposit", ShaderCatalog.key("ink_deposit", pigment: pw),
      [
        d(0, .uniform),
        d(1, .texture, .rgba32uint),
        d(2, .texture, .rgba8unorm),
        d(3, .storageTextureWrite, .rgba32uint),
        d(4, .storageRead),
        d(5, .storageRead),
        d(6, .storageRead),
        d(7, .storageRead),
        d(8, .storageRead),
        d(9, .texture, .r32float),
        d(10, .texture, .rgba16float),
      ])
    pWashStep = p(
      "wash_step", "wash_step.main",
      [
        d(0, .uniform),
        d(1, .texture, .rgba32uint),
        d(2, .texture, .rgba8unorm),
        d(3, .storageTextureWrite, .rgba32uint),
        d(4, .texture, .r32float),
        d(5, .texture, .rgba16float),
      ])
    pWashLay = p(
      "wash_lay", ShaderCatalog.key("wash_lay", pigment: pw),
      [
        d(0, .uniform),
        d(1, .texture, .rgba32uint),
        d(2, .texture, .rgba16float),
        d(3, .texture, .r32float),
        d(4, .texture, .rgba16float),
        d(5, .storageTextureWrite, .rgba32uint),
        d(6, .storageTextureWrite, .rgba16float),
        d(7, .storageTextureWrite, .r32float),
        d(8, .storageTextureWrite, .rgba16float),
        d(9, .storageRW),
      ])
    pSubstrate = p(
      "substrate", "substrate.main",
      [
        d(0, .uniform),
        d(1, .storageTextureWrite, .rgba8unorm),
        d(2, .texture, .rgba8unorm),
      ])
  }

  private func ensureBindGroups() {
    if boundGeneration == canvas.generation { return }
    let b = backend
    let c = canvas
    let a = c.activeSlot
    bgBristle = b.createBindGroup(
      "bg-bristle", pBristle,
      [
        .buffer(0, uniform),
        .texture(1, c.paint, layer: a),
        .texture(2, c.height_, layer: a),
        .texture(3, c.phys, layer: a),
        .buffer(4, geom),
        .buffer(5, order),
        .buffer(6, ranges),
        .buffer(7, bstate),
        .buffer(8, sout),
        .buffer(9, stepDs),
        .texture(10, c.strokeBase),
      ])
    bgDeposit = b.createBindGroup(
      "bg-deposit", pDeposit,
      [
        .buffer(0, uniform),
        .texture(1, c.winPaint),
        .texture(2, c.winHeight),
        .texture(3, c.winPhys),
        .texture(4, c.substrate),
        .texture(5, c.paint, layer: a),
        .texture(6, c.height_, layer: a),
        .texture(7, c.phys, layer: a),
        .buffer(8, geom),
        .buffer(9, sout),
        .buffer(10, cellStart),
        .buffer(11, cellCount),
        .buffer(12, cellItems),
        .texture(13, c.strokeBase),
      ])
    bgDisplace = b.createBindGroup(
      "bg-displace", pDisplace,
      [
        .buffer(0, uniform),
        .texture(1, c.winPaint),
        .texture(2, c.winHeight),
        .texture(3, c.winPhys),
        .texture(4, c.paint, layer: a),
        .texture(5, c.height_, layer: a),
        .texture(6, c.phys, layer: a),
        .buffer(7, geom),
        .buffer(8, cellStart),
        .buffer(9, cellCount),
        .buffer(10, cellItems),
      ])
    bgPaste = b.createBindGroup(
      "bg-paste", pPaste,
      [
        .buffer(0, uniform),
        .texture(1, c.winHeight),
        .texture(2, c.winPhys),
        .texture(3, c.height_, layer: a),
        .buffer(4, geom),
        .buffer(5, cellStart),
        .buffer(6, cellCount),
        .buffer(7, cellItems),
        .texture(8, c.phys, layer: a),
      ])
    bgMixwet = b.createBindGroup(
      "bg-mixwet", pMixwet,
      [
        .buffer(0, uniform),
        .texture(1, c.winPaint),
        .texture(2, c.winHeight),
        .texture(3, c.winPhys),
        .texture(4, c.paint, layer: a),
        .texture(5, c.height_, layer: a),
        .texture(6, c.phys, layer: a),
      ])
    bgDry = (0..<c.capacity).map { slot in
      b.createBindGroup(
        "bg-dry-\(slot)", pDry,
        [
          .buffer(0, uniform),
          .texture(1, c.winHeight),
          .texture(2, c.winPhys),
          .texture(3, c.phys, layer: slot),
        ])
    }
    bgShade = b.createBindGroup(
      "bg-shade", pShade,
      [
        .buffer(0, uniform),
        .textureArray(1, c.height_),
        .buffer(2, c.stackUniform),
        .texture(3, c.substrate),
        .texture(4, c.shade),
      ])
    let w = c.water
    bgInkDeposit = b.createBindGroup(
      "bg-ink-deposit", pInkDeposit,
      [
        .buffer(0, uniform),
        .texture(1, w.win),
        .texture(2, c.substrate),
        .texture(3, w.water),
        .buffer(4, geom),
        .buffer(5, sout),
        .buffer(6, cellStart),
        .buffer(7, cellCount),
        .buffer(8, cellItems),
        // The film the hairs meet: wax and oil shed the water (common.wgsl water_resist).
        .texture(9, c.height_, layer: a),
        .texture(10, c.phys, layer: a),
      ])
    for set in washSets.values { set.u.destroy() }
    washSets.removeAll()
    boundGeneration = canvas.generation
  }

  /** Write the frame uniform block. Must be followed by a submit before the next write. */
  private func writeUniforms(
    _ rect: Rect, _ cellsPerRow: Int, _ dt: Double, _ docTime: Double, _ overlap: Double = 1,
    _ substeps: Int = 1
  ) {
    let c = canvas
    let p = params
    let brush = self.brush
    let preset = SUBSTRATE_PRESETS[c.spec.substratePreset]!
    @inline(__always) func i(_ k: Int, _ v: Int) { uniformData[k] = UInt32(bitPattern: Int32(truncatingIfNeeded: v)) }
    @inline(__always) func f(_ k: Int, _ v: Double) { uniformData[8 + k] = Float(v).bitPattern }
    i(0, rect.ix)
    i(1, rect.iy)
    i(2, rect.iw)
    i(3, rect.ih)
    i(4, c.width)
    i(5, c.height)
    i(6, CELL_SIZE)
    i(7, cellsPerRow)
    f(0, Double(c.spec.pxPitchUm))
    f(1, dt)
    f(2, docTime)
    f(3, overlap)
    f(4, brush.map { Double($0.depositRate) } ?? 0)
    f(5, brush.map { Double($0.pickupRate) } ?? 0)
    f(6, brush.map { Double(brushCapacity($0, brushSize)) } ?? 0)
    f(7, brush.map { Double($0.groove) } ?? 0)
    f(8, p.kCov)
    f(9, p.grooveCap)
    f(10, p.displaceGain)
    f(11, p.mixGain)
    f(12, p.wetTau)
    f(13, p.leveling)
    f(14, preset.reliefUm)
    f(15, p.scatterLen)
    f(16, look.heightScale)
    f(17, look.weave)
    f(18, Double(substeps))
    f(19, brush.map { Double($0.finish) } ?? 0.4)
    f(20, crumbOffset_.0)
    f(21, crumbOffset_.1)
    f(22, brush?.crumble ?? 0)
    f(23, Double(brush?.tooth ?? 0))
    f(24, brush?.hidingGain ?? 1)
    f(25, brush?.press ?? 0)
    f(26, brush.map { Double(toolBinder($0)) } ?? 0)
    f(27, brush?.hardness ?? 0)
    backend.writeBuffer(uniform, 0, uniformData)
  }

  /**
   * The scanned height map the substrate samples for a scanned ground
   * (rgba8unorm, relief in r). Pass nil to fall back to a flat 1×1 map.
   * The caller owns the texture.
   */
  func setScan(_ tex: GpuTexture?) {
    scanTex = tex ?? scanFallback
  }

  /** Generate the substrate texture for the current document. */
  func generateSubstrate() {
    let c = canvas
    let preset = SUBSTRATE_PRESETS[c.spec.substratePreset]!
    var data = [UInt32](repeating: 0, count: 12)
    data[0] = UInt32(bitPattern: Int32(c.width))
    data[1] = UInt32(bitPattern: Int32(c.height))
    data[2] = UInt32(bitPattern: Int32(SUBSTRATE_INDEX[c.spec.substratePreset]!))
    data[3] = 0
    let seed = Double(c.spec.substrateSeed)
    let floats: [Double] = [
      seed.truncatingRemainder(dividingBy: 1000) / 7.0,
      preset.periodPx,
      preset.gesso,
      preset.absorb,
      (c.spec.imperfections as Double?) ?? 0,
      // Scans are measured at 150 µm per canvas pixel.
      ((preset.scanScale ?? 1) * Double(c.spec.pxPitchUm)) / 150,
      0,
      0,
    ]
    for k in 0..<8 { data[4 + k] = Float(floats[k]).bitPattern }
    backend.writeBuffer(substrateUniform, 0, data)
    let bg = backend.createBindGroup(
      "bg-substrate", pSubstrate,
      [
        .buffer(0, substrateUniform),
        .texture(1, c.substrate),
        .texture(2, scanTex),
      ])
    let rec = backend.beginCommands("substrate")
    rec.compute(pSubstrate, bg, (c.width + 7) / 8, (c.height + 7) / 8, 1, timingLabel: "substrate")
    rec.submit()
  }

  /** Recompute normals + AO for `rect` (already expanded by the caller if needed). Own submit. */
  @discardableResult
  func shade(_ rect: Rect, _ wantTiming: Bool = false) -> TimingsPromise {
    ensureBindGroups()
    let r = clampRect(rect, canvas.width, canvas.height)
    if r.w <= 0 || r.h <= 0 { return .none }
    writeUniforms(r, 1, 0, 0)
    let rec = backend.beginCommands("shade", wantTiming: wantTiming)
    rec.compute(pShade, bgShade, (r.iw + 7) / 8, (r.ih + 7) / 8, 1, timingLabel: "shade")
    return TimingsPromise.submit(rec, wantTiming)
  }

  /** Shade the whole canvas (after load / undo of large regions). */
  func shadeAll() {
    shade(Rect(x: 0, y: 0, w: canvas.width, h: canvas.height))
  }

  /** Upload the per-bristle pigment/load state at the start of a stroke. */
  func beginStroke(_ brush: BrushPreset, _ size: Double, _ bristleState: [Float], _ seed: Int = 1) {
    self.brush = brush
    brushSize = size
    let co = crumbOffset(seed)
    crumbOffset_ = (Double(co.0), Double(co.1))
    backend.writeBuffer(bstate, 0, bristleState)
    // The film the stroke finds: hairs ride on it and scrape it (bristle_load.wgsl).
    let rec = backend.beginCommands("stroke-base")
    canvas.captureStrokeBase(rec)
    rec.submit()
  }

  func endStroke() {
    brush = nil
  }

  /**
   * Run one batch of contacts. Records and submits its own command list and
   * returns the modified rect. `beforeSim` lets the caller snapshot undo tiles
   * into the same command list before anything is modified.
   */
  func runBatch(_ input: BatchInput, _ docTime: Double, _ wantTiming: Bool, _ beforeSim: BeforeSim? = nil)
    -> (result: BatchResult, timings: TimingsPromise)?
  {
    guard let brush = self.brush, input.count != 0 else { return nil }
    ensureBindGroups()
    let c = canvas
    let bb = input.bbox
    let rect = c.clampToWindow(
      expandRect(Rect(x: bb.x0, y: bb.y0, w: bb.x1 - bb.x0, h: bb.y1 - bb.y0), SIM_HALO))
    if rect.w <= 0 || rect.h <= 0 { return nil }
    let cols = (rect.iw + CELL_SIZE - 1) / CELL_SIZE
    let rows = (rect.ih + CELL_SIZE - 1) / CELL_SIZE
    let nCells = cols * rows
    let count = min(input.count, MAX_SPLATS)
    let g = input.geom
    let SF = SPLAT_FLOATS

    // ---- bristle-major order (preserves substep order within a bristle)
    let nb = min(input.bristleCount, MAX_BRISTLES)
    var total = 0
    perBristle.withUnsafeMutableBufferPointer { perBristle in
      rangesCpu.withUnsafeMutableBufferPointer { rangesCpu in
        orderCpu.withUnsafeMutableBufferPointer { orderCpu in
          for b in 0..<nb { perBristle[b] = 0 }
          for i in 0..<count { perBristle[splatBristle(Double(g[i * SF + 6]))] += 1 }
          var acc: UInt32 = 0
          for b in 0..<nb {
            rangesCpu[b * 2] = acc
            rangesCpu[b * 2 + 1] = perBristle[b]
            acc += perBristle[b]
            perBristle[b] = rangesCpu[b * 2]
          }
          for i in 0..<count {
            let b = splatBristle(Double(g[i * SF + 6]))
            orderCpu[Int(perBristle[b])] = UInt32(i)
            perBristle[b] += 1
          }
        }
      }
    }

    // ---- cell grid (circle radius × 1.6 so the displacement pass can reuse it)
    let cs = Double(CELL_SIZE)
    let rx = rect.x
    let ry = rect.y
    var overflowed = false
    cellCountCpu.withUnsafeMutableBufferPointer { cc in
      cellStartCpu.withUnsafeMutableBufferPointer { cellStart in
        cellCursor.withUnsafeMutableBufferPointer { cur in
          cellItemsCpu.withUnsafeMutableBufferPointer { items in
            for k in 0..<nCells { cc[k] = 0 }
            for i in 0..<count {
              let o = i * SF
              let x = Double(g[o]) - rx
              let y = Double(g[o + 1]) - ry
              let r = Double(g[o + 2]) * 1.6 + 0.5
              if !(x.isFinite && y.isFinite && r.isFinite) { continue }  // as JS: no cells, no trap
              let cx0 = max(0, Int(((x - r) / cs).rounded(.down)))
              let cy0 = max(0, Int(((y - r) / cs).rounded(.down)))
              let cx1 = min(cols - 1, Int(((x + r) / cs).rounded(.down)))
              let cy1 = min(rows - 1, Int(((y + r) / cs).rounded(.down)))
              if cy0 > cy1 || cx0 > cx1 { continue }
              for cy in cy0...cy1 { for cx in cx0...cx1 { cc[cy * cols + cx] += 1 } }
            }
            for cIdx in 0..<nCells {
              cellStart[cIdx] = UInt32(total)
              cur[cIdx] = UInt32(total)
              total += Int(cc[cIdx])
            }
            if total > MAX_CELL_ITEMS {
              overflowed = true
              return
            }
            for i in 0..<count {
              let o = i * SF
              let x = Double(g[o]) - rx
              let y = Double(g[o + 1]) - ry
              let r = Double(g[o + 2]) * 1.6 + 0.5
              if !(x.isFinite && y.isFinite && r.isFinite) { continue }  // as JS: no cells, no trap
              let cx0 = max(0, Int(((x - r) / cs).rounded(.down)))
              let cy0 = max(0, Int(((y - r) / cs).rounded(.down)))
              let cx1 = min(cols - 1, Int(((x + r) / cs).rounded(.down)))
              let cy1 = min(rows - 1, Int(((y + r) / cs).rounded(.down)))
              if cy0 > cy1 || cx0 > cx1 { continue }
              for cy in cy0...cy1 {
                for cx in cx0...cx1 {
                  let k = cy * cols + cx
                  items[Int(cur[k])] = UInt32(i)
                  cur[k] += 1
                }
              }
            }
          }
        }
      }
    }
    if overflowed { return nil }

    // ---- uploads (ordered before this batch's submit)
    let be = backend
    be.writeBuffer(geom, 0, g[0..<(count * SF)])
    be.writeBuffer(order, 0, orderCpu[0..<count])
    // Zero the ranges of unused bristle slots so stale counts from a previous brush never run.
    for k in (nb * 2)..<rangesCpu.count { rangesCpu[k] = 0 }
    be.writeBuffer(ranges, 0, rangesCpu)
    be.writeBuffer(stepDs, 0, input.stepDs)
    be.writeBuffer(cellStart, 0, cellStartCpu[0..<nCells])
    be.writeBuffer(cellCount, 0, cellCountCpu[0..<nCells])
    be.writeBuffer(cellItems, 0, cellItemsCpu[0..<max(total, 1)])
    writeUniforms(rect, cols, input.dt, docTime, Double(contactOverlap(g, count)), input.substeps)

    // ---- passes
    let rec = be.beginCommands("sim-batch", wantTiming: wantTiming)
    beforeSim?(rec, rect)
    let wx = (rect.iw + 7) / 8
    let wy = (rect.ih + 7) / 8
    if isInk(brush) {
      // Ink and water go into the wash; the film only changes as the wash fixes the ink.
      c.water.snapshot(rec, rect)
      rec.compute(pBristle, bgBristle, (nb + 63) / 64, 1, 1, timingLabel: "bristle_load")
      rec.compute(pInkDeposit, bgInkDeposit, wx, wy, 1, timingLabel: "ink_deposit")
      let inkTimings = TimingsPromise.submit(rec, wantTiming)
      let reach = unionRect(washReach, clampRect(expandRect(rect, Double(WASH.REACH)), c.width, c.height))
      washReach = reach
      let room = intersectRect(expandRect(rect, WASH_ROOM), reach)!
      washBox = unionRect(washBox, room)
      if let probe = washProbe { probe.fresh = unionRect(probe.fresh, room) }
      washDry = false
      washClock = 0
      return (BatchResult(rect: rect, shadeRect: rect, splats: count), inkTimings)
    }
    c.snapshot(rec, rect)
    rec.compute(pBristle, bgBristle, (nb + 63) / 64, 1, 1, timingLabel: "bristle_load")
    rec.compute(pDeposit, bgDeposit, wx, wy, 1, timingLabel: "deposit")
    if params.passes.displace {
      c.snapshot(rec, rect)
      rec.compute(pDisplace, bgDisplace, wx, wy, 1, timingLabel: "displace")
    }
    if params.passes.paste {
      c.snapshot(rec, rect, CanvasState.Planes(height: true, phys: true))
      rec.compute(pPaste, bgPaste, wx, wy, 1, timingLabel: "paste")
    }
    if params.passes.mixwet {
      c.snapshot(rec, rect)
      rec.compute(pMixwet, bgMixwet, wx, wy, 1, timingLabel: "mixwet")
    }
    let timings = TimingsPromise.submit(rec, wantTiming)
    setWetUntil(c.activeSlot, docTime + params.wetTau * 40)
    // Shade in a second submit: its uniform rect differs.
    let shadeRect = clampRect(expandRect(rect, SHADE_HALO), c.width, c.height)
    let shadeTimings = shade(shadeRect, wantTiming)
    if !wantTiming {
      return (BatchResult(rect: rect, shadeRect: shadeRect, splats: count), .none)
    }
    let merged = TimingsPromise()
    TimingsPromise.all([timings, shadeTimings]) { maps in
      let a = maps[0]
      let b = maps[1]
      if a == nil && b == nil {
        merged.resolve(nil)
        return
      }
      var out = a ?? [:]
      for (k, v) in b ?? [:] { out[k] = (out[k] ?? 0) + v }
      merged.resolve(out)
    }
    return (BatchResult(rect: rect, shadeRect: shadeRect, splats: count), merged)
  }

  private func setWetUntil(_ slot: Int, _ until: Double) {
    if slot >= wetUntil.count { wetUntil.append(contentsOf: [Double?](repeating: nil, count: slot + 1 - wetUntil.count)) }
    wetUntil[slot] = until
  }

  /** True while ink and water are still moving in the paper. */
  var washActive: Bool { washBox != nil }

  /**
   * Run the ink wash for `dt` seconds of document time (whole steps, at most MAX_WASH_STEPS a frame).
   * `beforeSim` lets the caller snapshot undo tiles before the film changes. Returns the region it
   * worked on, or nil when nothing ran. When the paper is dry, or the wash time is up, the remaining
   * ink is fixed.
   */
  @discardableResult
  func tickWash(_ dt: Double, _ beforeSim: BeforeSim? = nil) -> Rect? {
    guard let box = washBox else { return nil }
    if washDry { return finishWash(beforeSim) }
    let hz = Double(WASH.HZ)
    washOwed = min(washOwed + dt * hz, MAX_WASH_STEPS)
    // An odd number of steps leaves the state in the spare texture, and wash_lay brings it back.
    var steps = Int(washOwed.rounded(.down))
    if steps % 2 == 0 { steps -= 1 }
    if steps <= 0 { return nil }
    washOwed -= Double(steps)
    washClock += Double(steps) / hz
    if washClock >= Double(WASH.SECONDS) { return finishWash(beforeSim) }
    runWash(box, steps, false, beforeSim)
    return box
  }

  /** Run the wash's final step now: every drop of water gone, every bit of ink fixed. */
  @discardableResult
  func finishWash(_ beforeSim: BeforeSim? = nil) -> Rect? {
    guard let box = washBox else { return nil }
    runWash(box, 1, true, beforeSim)
    washBox = nil
    washReach = nil
    washProbe = nil
    washDry = false
    washClock = 0
    washOwed = 0
    // The fixed ink is a film now (a thin one): bring the relief and occlusion up to date.
    shade(clampRect(expandRect(box, SHADE_HALO), canvas.width, canvas.height))
    return box
  }

  private func writeWashUniforms(_ u: GpuBuffer, _ win: Rect, _ inner: Rect, _ walls: (Int, Int, Int, Int), _ last: Bool)
  {
    @inline(__always) func i(_ k: Int, _ v: Int) {
      washUniformScratch[k] = UInt32(bitPattern: Int32(truncatingIfNeeded: v))
    }
    i(0, win.ix)
    i(1, win.iy)
    i(2, win.iw)
    i(3, win.ih)
    i(4, walls.0)
    i(5, walls.1)
    i(6, walls.2)
    i(7, walls.3)
    i(8, inner.ix)
    i(9, inner.iy)
    i(10, inner.ix + inner.iw - 1)
    i(11, inner.iy + inner.ih - 1)
    washUniformScratch[12] = Float(1 / Double(WASH.HZ)).bitPattern
    washUniformScratch[13] = Float(last ? 1 : 0).bitPattern
    washUniformScratch[14] = Float(params.scatterLen).bitPattern
    washUniformScratch[15] = Float(0).bitPattern
    backend.writeBuffer(u, 0, washUniformScratch)
  }

  private func runWash(_ box: Rect, _ steps: Int, _ final: Bool, _ beforeSim: BeforeSim?) {
    ensureBindGroups()
    let c = canvas
    let be = backend
    let walls = (box.ix, box.iy, box.ix + box.iw - 1, box.iy + box.ih - 1)
    let step = washSet(Pipeline.STEP_KEY)
    writeWashUniforms(step.u, box, box, walls, false)
    // wash_lay reads the film through window-sized snapshots.
    let span = c.windowSize
    washChunks.removeAll(keepingCapacity: true)
    var y = box.iy
    while y < box.iy + box.ih {
      var x = box.ix
      while x < box.ix + box.iw {
        let win = clampRect(Rect(x: x, y: y, w: span, h: span), box.x + box.w, box.y + box.h)
        let set = washSet(washChunks.count)
        writeWashUniforms(set.u, win, win, walls, final)
        washChunks.append((set.bg[0], win))
        x += span
      }
      y += span
    }
    // Ask where the paper is still wet, one question in flight at a time.
    let probe = !washReading && !final
    if probe { be.writeBuffer(washBounds, 0, washFarFill) }
    let rec = be.beginCommands("wash")
    beforeSim?(rec, box)
    let wx = (box.iw + 15) / 16
    let wy = (box.ih + 15) / 16
    for s in 0..<steps {
      rec.compute(pWashStep, step.bg[s % 2], wx, wy, 1, timingLabel: "wash_step")
    }
    for k in washChunks {
      c.snapshot(rec, k.win)
      rec.compute(pWashLay, k.lay, (k.win.iw + 7) / 8, (k.win.ih + 7) / 8, 1, timingLabel: "wash_lay")
    }
    if probe { rec.copyBufferToBuffer(washBounds, 0, washStaging, 0, 16) }
    rec.submit()
    if let p = washProbe { p.steps += steps }
    if probe {
      let p = WashProbe()
      washProbe = p
      washReading = true
      be.readBuffer(washStaging, 16) { [weak self] bytes in
        guard let self else { return }
        self.washReading = false
        guard bytes.count >= 16 else {
          if self.washProbe === p { self.washProbe = nil }
          return
        }
        let b: [Int32] = bytes.withUnsafeBytes { raw in
          (0..<4).map { raw.loadUnaligned(fromByteOffset: $0 * 4, as: Int32.self) }
        }
        self.probed(p, b)
      }
    }
  }

  /**
   * The wet bounds are back: shrink the steps to them, with room for how far the water can have run
   * since (a pixel a step at most), plus any ink laid down since; nothing wet ends the wash.
   */
  private func probed(_ p: WashProbe, _ b: [Int32]) {
    if washProbe !== p { return }
    washProbe = nil
    guard let reach = washReach else { return }
    var next: Rect? = nil
    if b[0] < WASH_FAR {
      let m = Double(p.steps + 2)
      let b0 = Double(b[0]), b1 = Double(b[1]), b2 = Double(b[2]), b3 = Double(b[3])
      let wet = Rect(x: b0 - m, y: b1 - m, w: -b2 - b0 + 1 + 2 * m, h: -b3 - b1 + 1 + 2 * m)
      next = intersectRect(wet, reach)
    }
    if let fresh = p.fresh { next = unionRect(next, fresh) }
    if let next { washBox = next } else { washDry = true }
  }

  private func washSet(_ key: Int) -> WashSet {
    if let set = washSets[key] { return set }
    let b = backend
    let c = canvas
    let w = c.water
    let a = c.activeSlot
    let name = key == Pipeline.STEP_KEY ? "step" : String(key)
    let u = b.createBuffer(BufferDesc(label: "wash-\(name)", size: 64, usage: [.uniform, .copyDst]))
    func stepBg(_ from: GpuTexture, _ to: GpuTexture, _ n: String) -> BindGroup {
      b.createBindGroup(
        "bg-wash-step-\(n)", pWashStep,
        [
          .buffer(0, u),
          .texture(1, from),
          .texture(2, c.substrate),
          .texture(3, to),
          // The film the water meets: wax and oil shed it (wash_step film_resist).
          .texture(4, c.height_, layer: a),
          .texture(5, c.phys, layer: a),
        ])
    }
    let set: WashSet
    if key == Pipeline.STEP_KEY {
      set = WashSet(u: u, bg: [stepBg(w.water, w.spare, "there"), stepBg(w.spare, w.water, "back")])
    } else {
      set = WashSet(
        u: u,
        bg: [
          b.createBindGroup(
            "bg-wash-lay-\(name)", pWashLay,
            [
              .buffer(0, u),
              .texture(1, w.spare),
              .texture(2, c.winPaint),
              .texture(3, c.winHeight),
              .texture(4, c.winPhys),
              .texture(5, w.water),
              .texture(6, c.paint, layer: a),
              .texture(7, c.height_, layer: a),
              .texture(8, c.phys, layer: a),
              .buffer(9, washBounds),
            ])
        ])
    }
    washSets[key] = set
    return set
  }

  /** Advance drying by `dt` seconds of document time; runs at most every 0.4 s. Returns true when it ran. */
  @discardableResult
  func tickDrying(_ dt: Double, _ docTime: Double) -> Bool {
    if !params.passes.drying { return false }
    // Compare against the start of the interval: one long jump of document
    // time ("let it dry") must still dry the paint it jumps over.
    wetScratch.removeAll(keepingCapacity: true)
    for (slot, until) in wetUntil.enumerated() {
      guard let until else { continue }  // a hole of the JS array: flatMap skips it
      if !(docTime - dt > until) { wetScratch.append(slot) }
    }
    if wetScratch.isEmpty {
      dryClock = 0
      return false
    }
    dryClock += dt
    if dryClock < 0.4 { return false }
    let elapsed = dryClock
    dryClock = 0
    ensureBindGroups()
    let c = canvas
    let win = c.windowSize
    for slot in wetScratch {
      if slot >= c.capacity { continue }
      var y = 0
      while y < c.height {
        var x = 0
        while x < c.width {
          let rect = clampRect(Rect(x: x, y: y, w: win, h: win), c.width, c.height)
          writeUniforms(rect, 1, elapsed, 0)
          let rec = backend.beginCommands("dry")
          c.snapshot(rec, rect, CanvasState.Planes(height: true, phys: true), slot)
          let wx = (rect.iw + 7) / 8
          rec.compute(pDry, bgDry[slot], wx, (rect.ih + 7) / 8, 1, timingLabel: "dry")
          rec.submit()
          x += win
        }
        y += win
      }
    }
    return true
  }

  /**
   * Merge layer slot `top` down into slot `bottom` (merge.wgsl), window by
   * window. `weight` is the upper layer's visibility × opacity.
   */
  func mergeLayers(_ top: Int, _ bottom: Int, _ weight: Double) {
    let c = canvas
    let bg = backend.createBindGroup(
      "bg-merge", pMerge,
      [
        .buffer(0, mergeUniform),
        .texture(1, c.paint, layer: top),
        .texture(2, c.height_, layer: top),
        .texture(3, c.phys, layer: top),
        .texture(4, c.winPaint),
        .texture(5, c.winHeight),
        .texture(6, c.winPhys),
        .texture(7, c.paint, layer: bottom),
        .texture(8, c.height_, layer: bottom),
        .texture(9, c.phys, layer: bottom),
      ])
    var data = [UInt32](repeating: 0, count: 8)
    let win = c.windowSize
    var y = 0
    while y < c.height {
      var x = 0
      while x < c.width {
        let rect = clampRect(Rect(x: x, y: y, w: win, h: win), c.width, c.height)
        data[0] = UInt32(bitPattern: Int32(rect.ix))
        data[1] = UInt32(bitPattern: Int32(rect.iy))
        data[2] = UInt32(bitPattern: Int32(rect.iw))
        data[3] = UInt32(bitPattern: Int32(rect.ih))
        data[4] = Float(weight).bitPattern
        data[5] = Float(params.scatterLen).bitPattern
        data[6] = 0
        data[7] = 0
        backend.writeBuffer(mergeUniform, 0, data)
        let rec = backend.beginCommands("merge")
        c.snapshot(rec, rect, .all, bottom)
        rec.compute(pMerge, bg, (rect.iw + 7) / 8, (rect.ih + 7) / 8, 1, timingLabel: "merge")
        rec.submit()
        x += win
      }
      y += win
    }
  }

  /** Mark layers as possibly wet (after loading a document, undo, or a merge). */
  func assumeWet(_ docTime: Double, _ slots: [Int]? = nil) {
    let until = docTime + params.wetTau * 40
    for s in slots ?? Array(0..<canvas.capacity) { setWetUntil(s, until) }
  }

  func destroy() {
    for b in [
      uniform, substrateUniform, mergeUniform, geom, order, ranges, bstate, sout, stepDs, cellStart, cellCount,
      cellItems, washBounds, washStaging,
    ] { b.destroy() }
    for s in washSets.values { s.u.destroy() }
    scanFallback.destroy()
  }
}

/** True for brushes whose `medium` is 'ink'. */
private func isInk(_ brush: BrushPreset) -> Bool {
  brush.medium == .ink
}
