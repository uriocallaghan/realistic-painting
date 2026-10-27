/**
 * The physical surface on the GPU.
 *
 * State textures (full canvas size, one array layer per paint layer; the
 * simulation reads and writes only the active layer, `activeSlot`):
 *   paint     rgba16float  linear reflectance RGB of the paint film, A = coverage
 *   height    r32float     paint thickness in µm
 *   phys      rgba16float  wetness, binder (stroke/media.ts), roughness, hiding power of the film
 *   substrate rgba8unorm   relief, absorbency, tone, fibre connectivity (static, seeded)
 *   shade     rgba16float  normal.xy, ambient occlusion (derived, dirty-region updates)
 *
 * Plus a working window (≤ 1024²) that receives a snapshot of the region a
 * pass is about to modify, because storage textures cannot be read and written
 * in the same pass and full-size ping-pong would double the memory.
 */
import Foundation

let WINDOW_MAX = 1024
/** Paint layers a painting can hold (layers.wgsl MAX_LAYERS). */
let MAX_LAYERS = 8

/** One visible entry of the layer stack, bottom to top. */
struct StackEntry {
  var slot: Int
  /** visibility × opacity, 0..1 */
  var weight: Double
}

/**
 * The TS `SubstratePreset` interface. Renamed in Swift because the Schema's
 * `SubstratePreset` is the enum of preset ids (`CanvasSpec['substratePreset']`).
 */
struct SubstratePresetSpec {
  var periodPx: Double
  var gesso: Double
  var absorb: Double
  var reliefUm: Double
  /** Scanned grounds: height-map texels per canvas pixel at 150 µm/px (textures/<id>.png). */
  var scanScale: Double? = nil
}

private func substratePresetSpec(_ id: SubstratePreset) -> SubstratePresetSpec {
  switch id.rawValue {
  case "linen-fine": return SubstratePresetSpec(periodPx: 4.5, gesso: 0.55, absorb: 0.35, reliefUm: 22)
  case "linen-medium": return SubstratePresetSpec(periodPx: 6.5, gesso: 0.4, absorb: 0.4, reliefUm: 40)
  case "cotton-coarse": return SubstratePresetSpec(periodPx: 9, gesso: 0.3, absorb: 0.5, reliefUm: 65)
  case "jute-coarse": return SubstratePresetSpec(periodPx: 12, gesso: 0.2, absorb: 0.55, reliefUm: 90)
  case "oil-paper": return SubstratePresetSpec(periodPx: 6, gesso: 1, absorb: 0.45, reliefUm: 14)
  case "panel-smooth": return SubstratePresetSpec(periodPx: 6, gesso: 1, absorb: 0.2, reliefUm: 5)
  case "scan-linen-raw":
    return SubstratePresetSpec(periodPx: 4, gesso: 0.3, absorb: 0.4, reliefUm: 38, scanScale: 1)
  case "scan-linen-fine":
    return SubstratePresetSpec(periodPx: 5, gesso: 0.45, absorb: 0.35, reliefUm: 26, scanScale: 1.5)
  case "scan-canvas-heavy":
    return SubstratePresetSpec(periodPx: 8, gesso: 0.3, absorb: 0.45, reliefUm: 60, scanScale: 0.75)
  case "scan-burlap":
    return SubstratePresetSpec(periodPx: 13, gesso: 0.15, absorb: 0.55, reliefUm: 95, scanScale: 1)
  case "scan-paper":
    return SubstratePresetSpec(periodPx: 9, gesso: 0, absorb: 0.45, reliefUm: 16, scanScale: 1.5)
  case "xuan-raw": return SubstratePresetSpec(periodPx: 9, gesso: 0, absorb: 0.95, reliefUm: 10)
  case "xuan-sized": return SubstratePresetSpec(periodPx: 9, gesso: 0, absorb: 0.12, reliefUm: 8)
  default: fatalError("Unknown substrate preset \(id.rawValue)")
  }
}

private func substrateIndex(_ id: SubstratePreset) -> Int {
  switch id.rawValue {
  case "linen-fine": return 0
  case "linen-medium": return 1
  case "cotton-coarse": return 2
  case "panel-smooth": return 3
  case "jute-coarse": return 4
  case "oil-paper": return 5
  case "scan-linen-raw", "scan-linen-fine", "scan-canvas-heavy", "scan-burlap", "scan-paper": return 6
  case "xuan-raw", "xuan-sized": return 7
  default: fatalError("Unknown substrate preset \(id.rawValue)")
  }
}

let SUBSTRATE_PRESETS: [SubstratePreset: SubstratePresetSpec] = Dictionary(
  uniqueKeysWithValues: SubstratePreset.allCases.map { ($0, substratePresetSpec($0)) })

/** Grounds sampled from a scanned height map rather than generated. */
func isScannedSubstrate(_ id: SubstratePreset) -> Bool {
  SUBSTRATE_PRESETS[id]!.scanScale != nil
}

/** substrate.wgsl preset numbering. */
let SUBSTRATE_INDEX: [SubstratePreset: Int] = Dictionary(
  uniqueKeysWithValues: SubstratePreset.allCases.map { ($0, substrateIndex($0)) })

/** deposit.wgsl GROUND: the ground every film colour is computed over. */
let GROUND_REF: (Double, Double, Double) = (0.82, 0.78, 0.7)

/** Linear reflectance of an sRGB hex colour (the primed ground). */
func groundLinear(_ hex: String) -> (Double, Double, Double) {
  // parseInt(…, 16) reads the leading hex digits and stops at the first other character.
  let digits = hex.replacingOccurrences(of: "#", with: "", options: [], range: hex.range(of: "#"))
    .prefix { $0.isHexDigit }
  let n = Int(digits, radix: 16) ?? 0
  func lin(_ v: Int) -> Double {
    let c = Double(v) / 255
    return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
  }
  return (lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255))
}

final class CanvasState {
  let width: Int
  let height: Int
  let windowSize: Int
  let tilesPerRow: Int
  let tileRows: Int
  /** Array layers allocated for paint layers (slots); grows on demand. */
  var capacity: Int
  /** Slot the simulation, history snapshots and readbacks address. */
  var activeSlot = 0
  var paint: GpuTexture
  var height_: GpuTexture
  var phys: GpuTexture
  let substrate: GpuTexture
  let shade: GpuTexture
  /** Height of the active layer when the current stroke began (bristle_load.wgsl). */
  let strokeBase: GpuTexture
  let winPaint: GpuTexture
  let winHeight: GpuTexture
  let winPhys: GpuTexture
  /** Ink and water still moving in the paper of the active layer (stroke/wash.ts). */
  let water: WaterState
  /** layers.wgsl LayerStack: what the renderer and the relief composite. */
  let stackUniform: GpuBuffer
  /** 80 bytes: u32 count + slots[8] (12 words), then f32 weights[8]. */
  private var stackData = [UInt32](repeating: 0, count: 20)
  /** Bumped whenever state textures are replaced so bind groups can be rebuilt. */
  var generation = 0

  private let backend: MetalBackend
  var spec: CanvasSpec

  init(_ backend: MetalBackend, _ spec: CanvasSpec, _ capacity: Int = 1) {
    self.backend = backend
    self.spec = spec
    self.capacity = capacity
    width = Int(spec.width)
    height = Int(spec.height)
    windowSize = min(WINDOW_MAX, max(width, height))
    tilesPerRow = (width + TILE_SIZE - 1) / TILE_SIZE
    tileRows = (height + TILE_SIZE - 1) / TILE_SIZE
    let planes = CanvasState.createPlanes(backend, width, height, capacity)
    paint = planes.paint
    height_ = planes.height
    phys = planes.phys
    stackUniform = backend.createBuffer(BufferDesc(label: "layer-stack", size: 80, usage: [.uniform, .copyDst]))
    substrate = backend.createTexture(
      TextureDesc(
        label: "substrate", width: width, height: height, format: .rgba8unorm, usage: [.storage, .sampled]))
    strokeBase = backend.createTexture(
      TextureDesc(
        label: "stroke-base", width: width, height: height, format: .r32float, usage: [.sampled, .copyDst]))
    shade = backend.createTexture(
      TextureDesc(label: "shade", width: width, height: height, format: .rgba16float, usage: [.storage, .sampled]))
    let win: TextureUsage = [.sampled, .copyDst]
    winPaint = backend.createTexture(
      TextureDesc(label: "win-paint", width: windowSize, height: windowSize, format: .rgba16float, usage: win))
    winHeight = backend.createTexture(
      TextureDesc(label: "win-height", width: windowSize, height: windowSize, format: .r32float, usage: win))
    winPhys = backend.createTexture(
      TextureDesc(label: "win-phys", width: windowSize, height: windowSize, format: .rgba16float, usage: win))
    water = WaterState(backend, width, height, windowSize)
    setStack([StackEntry(slot: 0, weight: 1)])
    // WebGPU hands out zeroed textures; Metal does not.
    for slot in 0..<capacity { clearSlot(slot) }
  }

  private static func createPlanes(_ backend: MetalBackend, _ width: Int, _ height: Int, _ layers: Int) -> (
    paint: GpuTexture, height: GpuTexture, phys: GpuTexture
  ) {
    let usage: TextureUsage = [.storage, .sampled, .copySrc, .copyDst]
    func make(_ label: String, _ format: TextureFormat) -> GpuTexture {
      backend.createTexture(
        TextureDesc(label: label, width: width, height: height, format: format, usage: usage, layers: layers))
    }
    return (make("paint", .rgba16float), make("height", .r32float), make("phys", .rgba16float))
  }

  /** Make room for `capacity` layers, keeping the content of existing slots. */
  func grow(_ capacity: Int) {
    if capacity <= self.capacity { return }
    let next = CanvasState.createPlanes(backend, width, height, capacity)
    let rec = backend.beginCommands("grow-layers")
    for l in 0..<self.capacity {
      rec.copyTextureToTexture(paint, 0, 0, next.paint, 0, 0, width, height, srcLayer: l, dstLayer: l)
      rec.copyTextureToTexture(height_, 0, 0, next.height, 0, 0, width, height, srcLayer: l, dstLayer: l)
      rec.copyTextureToTexture(phys, 0, 0, next.phys, 0, 0, width, height, srcLayer: l, dstLayer: l)
    }
    // The command buffer retains the old planes until the copies are done.
    rec.submit()
    let old = self.capacity
    paint = next.paint
    height_ = next.height
    phys = next.phys
    self.capacity = capacity
    // The new slots start empty (WebGPU zeroes new textures; Metal does not).
    for slot in old..<capacity { clearSlot(slot) }
    generation += 1
  }

  /** Zero one slot (a new or reused layer). */
  func clearSlot(_ slot: Int) {
    let rows = min(height, 128)
    var y = 0
    while y < height {
      let h = min(rows, height - y)
      backend.clearTexture(paint, 0, y, width, h, layer: slot)
      backend.clearTexture(height_, 0, y, width, h, layer: slot)
      backend.clearTexture(phys, 0, y, width, h, layer: slot)
      y += rows
    }
  }

  /** Which slots are composited, in order, and how strongly. */
  func setStack(_ entries: [StackEntry]) {
    let n = min(entries.count, MAX_LAYERS)
    for i in 0..<20 { stackData[i] = 0 }
    stackData[0] = UInt32(n)
    for i in 0..<n {
      stackData[4 + i] = UInt32(entries[i].slot)
      stackData[12 + i] = Float(min(1, max(0, entries[i].weight))).bitPattern
    }
    backend.writeBuffer(stackUniform, 0, stackData)
  }

  /** Point the simulation at another slot. */
  func setActiveSlot(_ slot: Int) {
    if slot == activeSlot { return }
    activeSlot = slot
    generation += 1
  }

  var tileCount: Int { tilesPerRow * tileRows }

  /** Approximate GPU memory held by this state, in bytes. */
  var memoryBytes: Int {
    let px = width * height
    let win = windowSize * windowSize
    let f16 = TextureFormat.rgba16float.bytesPerPixel
    let r32 = TextureFormat.r32float.bytesPerPixel
    let u8 = TextureFormat.rgba8unorm.bytesPerPixel
    return px * (capacity * (f16 * 2 + r32) + f16 + u8 + r32) + win * (f16 * 2 + r32) + water.memoryBytes
  }

  /** Clamp a rect to the canvas and to the working window. */
  func clampToWindow(_ r: Rect) -> Rect {
    let c = clampRect(r, width, height)
    return Rect(x: c.x, y: c.y, w: min(c.w, Double(windowSize)), h: min(c.h, Double(windowSize)))
  }

  /** Remember the active layer's film as the stroke about to start finds it. */
  func captureStrokeBase(_ rec: CommandRecorder) {
    rec.copyTextureToTexture(height_, 0, 0, strokeBase, 0, 0, width, height, srcLayer: activeSlot, dstLayer: 0)
  }

  struct Planes {
    var paint = false
    var height = false
    var phys = false
    static let all = Planes(paint: true, height: true, phys: true)
  }

  /** Copy `rect` of the active (or given) slot into the window at (0,0). */
  func snapshot(_ rec: CommandRecorder, _ rect: Rect, _ planes: Planes = .all, _ slot: Int? = nil) {
    if rect.w <= 0 || rect.h <= 0 { return }
    let slot = slot ?? activeSlot
    let x = rect.ix, y = rect.iy, w = rect.iw, h = rect.ih
    if planes.paint { rec.copyTextureToTexture(paint, x, y, winPaint, 0, 0, w, h, srcLayer: slot, dstLayer: 0) }
    if planes.height {
      rec.copyTextureToTexture(height_, x, y, winHeight, 0, 0, w, h, srcLayer: slot, dstLayer: 0)
    }
    if planes.phys { rec.copyTextureToTexture(phys, x, y, winPhys, 0, 0, w, h, srcLayer: slot, dstLayer: 0) }
  }

  /** Replace the state textures with fresh (zeroed) ones holding `capacity` layers. */
  func clear(_ capacity: Int? = nil) {
    let capacity = capacity ?? self.capacity
    paint.destroy()
    height_.destroy()
    phys.destroy()
    let planes = CanvasState.createPlanes(backend, width, height, capacity)
    paint = planes.paint
    height_ = planes.height
    phys = planes.phys
    // Metal does not zero private textures on creation the way WebGPU does.
    for slot in 0..<capacity { clearSlot(slot) }
    self.capacity = capacity
    activeSlot = 0
    generation += 1
  }

  func tileRect(_ tile: Int) -> Rect {
    let tx = tile % tilesPerRow
    let ty = tile / tilesPerRow
    return clampRect(
      Rect(x: tx * TILE_SIZE, y: ty * TILE_SIZE, w: TILE_SIZE, h: TILE_SIZE), width, height)
  }

  func destroy() {
    for t in [paint, height_, phys, substrate, shade, strokeBase, winPaint, winHeight, winPhys] { t.destroy() }
    water.destroy()
    stackUniform.destroy()
  }
}
