/**
 * Engine — the public facade of the painting core.
 *
 * Owns the GPU backend, the physical canvas state, the simulation pipeline, the
 * renderer, undo history and persistence. The UI only talks to this class.
 * No SwiftUI in here; the canvas view drives `frame()` from its display link.
 */
import CoreGraphics
import Foundation
import ImageIO
import Metal
import QuartzCore

let ENGINE_VERSION = 1

struct EngineOptions {
  var backend: MetalBackend
  var persistence: Persistence? = nil
  /** Initial document; a new one is created when omitted. */
  var document: PaintingDocument? = nil
  /** Undo budget in 64×64 tiles (each tile costs 80 KB of GPU memory). */
  var historyBudgetTiles: Int = 1024
  var pigmentModel: PigmentModelId? = nil
  /** `Partial<SimParams>`: edits applied over DEFAULT_SIM_PARAMS. */
  var params: ((inout SimParams) -> Void)? = nil
  /** Render into an offscreen texture instead of the view's drawable (thumbnails, headless tests). */
  var offscreen: Bool = false

  init(
    backend: MetalBackend, persistence: Persistence? = nil, document: PaintingDocument? = nil,
    historyBudgetTiles: Int = 1024, pigmentModel: PigmentModelId? = nil,
    params: ((inout SimParams) -> Void)? = nil, offscreen: Bool = false
  ) {
    self.backend = backend
    self.persistence = persistence
    self.document = document
    self.historyBudgetTiles = historyBudgetTiles
    self.pigmentModel = pigmentModel
    self.params = params
    self.offscreen = offscreen
  }
}

struct EngineStats {
  var fps: Double = 0
  var frameMs: Double = 0
  var gpuPassMs: [String: Double] = [:]
  var splatsPerFrame: Int = 0
  var pendingSubsteps: Int = 0
  var gpuMemoryBytes: Int = 0
  var historySlots: Int = 0
  var historyBudget: Int = 0
  var documentTime: Double = 0
  var lastBatchRect: Rect? = nil
}

struct StrokeStart {
  var brushId: String
  var size: Double
  var load: BrushLoad
}

enum EngineEvent: Hashable {
  case change, lost, recovered, saved, storageFull
  /** A document or tile save failed for a reason other than a full disk (iCloud, coordination, I/O). */
  case saveFailed
}

/** Engine.probe: one pixel's physical state. */
struct PixelProbe {
  var height: Double
  var wet: Double
  /** What binds the film: −1 loose dust, 0 oil, +1 wax (stroke/media.ts). */
  var binder: Double
  var roughness: Double
  var hiding: Double
  var coverage: Double
  var rgb: RGB
}

private func nowEpochMs() -> Double { Date().timeIntervalSince1970 * 1000 }
private func performanceNow() -> Double { CACurrentMediaTime() * 1000 }

@MainActor
final class Engine {
  private(set) var backend: MetalBackend
  private(set) var caps: GpuCapabilities
  private(set) var doc: PaintingDocument
  private var _view = ViewTransform(scale: 1, rotation: 0, tx: 0, ty: 0)
  private var _viewMode: ViewMode = .rendered
  private var _exposure: Double = 1.0
  private var _background: (Double, Double, Double) = (0.006, 0.006, 0.006)
  /** Set when something visible changed; idle frames are skipped entirely (battery). */
  private var dirty = true
  /** When true, per-pass GPU timings are collected (costs a little). */
  var collectTimings = false
  private(set) var stats = EngineStats()

  private var canvasState: CanvasState
  private var pipeline: Pipeline
  private var renderer: Renderer
  private var history: TileHistory
  private var scheduler: StrokeScheduler
  private var sim: BrushSimulator? = nil
  private var activeStroke: Stroke? = nil
  private var activePreset: BrushPreset? = nil
  private var strokeRect: Rect? = nil
  private var splatScratch = [Float](repeating: 0, count: 256 * MAX_SUBSTEPS_PER_BATCH * SPLAT_FLOATS)
  /** Per substep of a batch: travel (px), then duration (s). */
  private var stepDsScratch = [Float](repeating: 0, count: MAX_SUBSTEPS_PER_BATCH * 2)
  /** The frame's GPU timing promises (reused: no allocation per frame). */
  private var frameTimings: [TimingsPromise] = []
  private var surfaceW = 1
  private var surfaceH = 1
  private let offscreen: Bool
  private var frameTex: GpuTexture? = nil
  private var lastNow: Double = 0
  private var frameTimes: [Double] = []
  private var listeners: [EngineEvent: [(id: Int, cb: () -> Void)]] = [:]
  private var listenerSeq = 0
  private var saveTimer: DispatchWorkItem? = nil
  private var tileRev = 0
  private var destroyed = false
  private var lostReason: String? = nil
  /** Array slot of every paint layer (engine-local, rebuilt on load). */
  private var slotOf: [String: Int] = [:]
  /** Tiles that hold paint, per slot: what a merge has to save. */
  private var painted: [Int: Set<Int>] = [:]
  private let persistence: Persistence?
  private let historyBudget: Int
  /**
   * `(rec, rect) => this.history.markDirty(rec, rect)`, made once (not a closure per frame). The
   * pipeline calls it synchronously on the main thread.
   */
  private lazy var markDirty: BeforeSim = { [unowned self] rec, rect in
    MainActor.assumeIsolated { self.history.markDirty(rec, rect) }
  }
  private var pigmentModelRef: PigmentModel = kmLite

  private init(
    _ backend: MetalBackend, _ persistence: Persistence?, _ doc: PaintingDocument, _ historyBudget: Int,
    _ pigment: PigmentModel, _ params: SimParams, _ offscreen: Bool
  ) {
    self.offscreen = offscreen
    self.backend = backend
    caps = backend.caps
    self.doc = doc
    self.persistence = persistence
    self.historyBudget = historyBudget
    scheduler = StrokeScheduler(spacing: params.spacing, maxPerFrame: params.maxSubstepsPerFrame)
    canvasState = CanvasState(backend, doc.canvas, doc.layers.count)
    pigmentModelRef = pigment
    pipeline = Pipeline(backend, canvasState, pigment, params)
    renderer = Renderer(backend, canvasState)
    history = TileHistory(backend, canvasState, historyBudget)
    frameTimings.reserveCapacity(16)
    frameTimes.reserveCapacity(256)
    assignSlots()
    watchLost(backend)
    // iCloud turned off or on under an open painting: its package now lives elsewhere, so write all of it
    // again there (otherwise only tiles painted from now on would reach the new store).
    storeOff = persistence?.observe { [weak self] e in
      guard case .storeMoved = e else { return }
      Task { @MainActor in self?.resaveEverything() }
    }
  }

  private var storeOff: (() -> Void)?

  private func resaveEverything() {
    if destroyed { return }
    for (slot, tiles) in painted where !tiles.isEmpty { persistTiles(Array(tiles), slot) }
    scheduleDocSave()
  }

  private func watchLost(_ backend: MetalBackend) {
    // Metal reports errors on a completion thread: hop to the main actor.
    backend.onLost { [weak self] reason in
      Task { @MainActor in
        guard let self else { return }
        self.lostReason = reason
        self.emit(.lost)
      }
    }
  }

  static func isSupported() -> Bool {
    MTLCreateSystemDefaultDevice() != nil
  }

  /** True when the system can actually hand out a Metal device. */
  static func hasAdapter() async -> Bool {
    MTLCreateSystemDefaultDevice() != nil
  }

  static func create(_ opts: EngineOptions) async throws -> Engine {
    var params = DEFAULT_SIM_PARAMS
    opts.params?(&params)
    let pigment = pigmentModels[opts.pigmentModel ?? .kmLite]!
    let doc = opts.document ?? createEmptyDocument()
    let engine = Engine(
      opts.backend, opts.persistence, doc, opts.historyBudgetTiles, pigment, params, opts.offscreen)
    engine.refreshSubstrate()
    _ = engine.syncLook()
    engine.pipeline.shadeAll()
    return engine
  }

  /* ------------------------------------------------------------ events */

  @discardableResult
  func on(_ event: EngineEvent, _ cb: @escaping () -> Void) -> () -> Void {
    listenerSeq += 1
    let id = listenerSeq
    listeners[event, default: []].append((id, cb))
    return { [weak self] in
      MainActor.assumeIsolated {
        self?.listeners[event]?.removeAll { $0.id == id }
      }
    }
  }

  private func emit(_ event: EngineEvent) {
    guard let list = listeners[event] else { return }
    for l in list { l.cb() }
  }

  var deviceLost: String? { lostReason }

  /**
   * After a device loss: create a new device, rebuild every GPU resource and
   * restore the painting from local storage. The stroke in progress is lost.
   */
  func recover() async -> Bool {
    if lostReason == nil || destroyed { return false }
    do {
      let old = backend
      // The old device's handlers must not report it lost again once its work drains.
      old.destroy()
      let backend = try MetalBackend.create()
      backend.currentDrawable = old.currentDrawable
      self.backend = backend
      caps = backend.caps
      watchLost(backend)
      sim = nil
      activeStroke = nil
      activePreset = nil
      scheduler.reset()
      // Textures of the lost device are gone; scans are loaded again.
      scans.removeAll()
      canvasState = CanvasState(backend, doc.canvas, doc.layers.count)
      pipeline = Pipeline(backend, canvasState, pigmentModelRef, params)
      renderer = Renderer(backend, canvasState)
      history = TileHistory(backend, canvasState, historyBudget)
      lostReason = nil
      lastNow = 0
      frameTex = nil
      let tiles = persistence != nil ? await persistence!.loadTiles(doc.id) : []
      await installDocument(doc, tiles)
      emit(.recovered)
      emit(.change)
      return true
    } catch {
      print("[verbena] recovery failed", error)
      return false
    }
  }

  /* ------------------------------------------------------------ config */

  var view: ViewTransform {
    get { _view }
    set {
      _view = newValue
      dirty = true
    }
  }
  var viewMode: ViewMode {
    get { _viewMode }
    set {
      _viewMode = newValue
      dirty = true
    }
  }
  var exposure: Double {
    get { _exposure }
    set {
      _exposure = newValue
      dirty = true
    }
  }
  var background: (Double, Double, Double) {
    get { _background }
    set {
      _background = newValue
      dirty = true
    }
  }
  /** Force a redraw on the next frame. */
  func invalidate() {
    dirty = true
  }

  /** Advance document time by `seconds` and run the drying passes for it (Lab scenes). */
  func advanceTime(_ seconds: Double) {
    settleInk()
    doc.documentTime += seconds * 1000
    pipeline.tickDrying(seconds + 1, doc.documentTime / 1000)
    dirty = true
  }

  var params: SimParams { pipeline.params }

  /** `setParams(Partial<SimParams>)`: edit the current parameters in place. */
  func setParams(_ patch: (inout SimParams) -> Void) {
    var p = pipeline.params
    patch(&p)
    pipeline.params = p
    // As the TS: the options change in place, the queue (last sample, carry) carries on mid-stroke.
    scheduler.opts.spacing = p.spacing
    scheduler.opts.maxPerFrame = p.maxSubstepsPerFrame
  }

  var pigmentModel: PigmentModel { pipeline.pigmentModel }

  func setPigmentModel(_ id: PigmentModelId) {
    pigmentModelRef = pigmentModels[id]!
    pipeline.setPigmentModel(pigmentModels[id]!)
    dirty = true
  }

  var light: StudioLight { doc.light }

  /** `setLight(Partial<StudioLight>)`: edit the document's light in place. */
  func setLight(_ patch: (inout StudioLight) -> Void) {
    patch(&doc.light)
    // Depth and weave are baked into the normals: re-shade the whole canvas,
    // once per frame however many slider events arrive.
    if syncLook() { reshadePending = true }
    dirty = true
    scheduleDocSave()
  }

  func setLight(_ light: StudioLight) {
    setLight { $0 = light }
  }

  private var reshadePending = false
  private func flushReshade() {
    if !reshadePending { return }
    reshadePending = false
    pipeline.shadeAll()
  }

  /** Push the document's relief settings to the shade pass; true when they changed. */
  private func syncLook() -> Bool {
    let l = doc.light
    let heightScale = l.depth * IMPASTO_GAIN
    let weave = l.weave
    let look = pipeline.look
    if look.heightScale == heightScale && look.weave == weave { return false }
    pipeline.look = (heightScale, weave)
    return true
  }

  var canvasWidth: Int { canvasState.width }
  var canvasHeight: Int { canvasState.height }

  func resizeSurface(_ width: Int, _ height: Int) {
    surfaceW = max(1, width)
    surfaceH = max(1, height)
    if offscreen {
      frameTex?.destroy()
      frameTex = nil
    }
    // On screen the canvas view sizes the CAMetalLayer drawable itself (no configureSurface).
    dirty = true
  }

  private func frameTarget() -> (target: RenderTarget, format: TextureFormat) {
    if !offscreen { return (.surface, backend.surfaceFormat) }
    if frameTex == nil {
      frameTex = backend.createTexture(
        TextureDesc(
          label: "frame", width: surfaceW, height: surfaceH, format: .rgba8unorm, usage: [.renderTarget, .copySrc]))
    }
    return (.texture(frameTex!), .rgba8unorm)
  }

  /** The last rendered frame (offscreen mode only). */
  func readFrame() async -> ImagePixels? {
    if !offscreen { return nil }
    let (target, _) = frameTarget()
    guard case .texture(let tex) = target else { return nil }
    return await Renderer.readTexture(backend, tex)
  }

  var diagnostics: GpuDiagnostics { backend.diagnostics }

  /* ------------------------------------------------------------ frame */

  func frame(nowMs: Double) {
    frame(nowMs)
  }

  func frame(_ nowMs: Double) {
    if destroyed || lostReason != nil { return }
    let t0 = performanceNow()
    let dtWall = lastNow != 0 ? min(0.1, max(0, (nowMs - lastNow) / 1000)) : 0
    lastNow = nowMs
    doc.documentTime += dtWall * 1000

    frameTimings.removeAll(keepingCapacity: true)
    var splats = 0
    flushReshade()
    if activeStroke != nil && sim != nil {
      // Fast sweeps queue more substeps than one frame processes: catch up
      // with a second batch set rather than let the paint trail the pen.
      let steps = scheduler.take()
      splats = processSubsteps(steps)
      if scheduler.pending > scheduler.opts.maxPerFrame {
        splats += processSubsteps(scheduler.take())
      }
      if splats > 0 { dirty = true }
    }
    if pipeline.tickDrying(dtWall, doc.documentTime / 1000) { dirty = true }
    if pipeline.tickWash(dtWall, markDirty) != nil {
      dirty = true
    }
    if let s = settling, !pipeline.washActive {
      settling = nil
      closeStroke(s)
    }

    stats.pendingSubsteps = scheduler.pending
    stats.documentTime = doc.documentTime
    if !dirty {
      stats.splatsPerFrame = 0
      return
    }
    dirty = false

    let rec = backend.beginCommands("render", wantTiming: collectTimings)
    let ft = frameTarget()
    renderer.render(
      rec,
      RenderOptions(
        target: ft.target, targetFormat: ft.format, width: surfaceW, height: surfaceH, view: view,
        light: doc.light, mode: viewMode, exposure: exposure, background: background,
        ground: groundLinear(doc.canvas.ground), scatterLen: params.scatterLen, timingLabel: "render"))
    // No drawable this tick (the view is mid-resize or off screen): draw again next tick, or the layer
    // keeps showing a frame of the old size, stretched.
    if !offscreen && !rec.presentsDrawable { dirty = true }
    frameTimings.append(TimingsPromise.submit(rec, collectTimings))

    let frameMs = performanceNow() - t0
    frameTimes.append(nowMs)
    while let first = frameTimes.first, first < nowMs - 1000 { frameTimes.removeFirst() }
    stats.fps = Double(frameTimes.count)
    stats.frameMs = stats.frameMs * 0.9 + frameMs * 0.1
    stats.splatsPerFrame = splats
    stats.gpuMemoryBytes = canvasState.memoryBytes + history.memoryBytes
    stats.historySlots = history.usedSlots
    stats.historyBudget = history.budget
    if collectTimings {
      TimingsPromise.all(frameTimings) { [weak self] maps in
        MainActor.assumeIsolated {
          guard let self else { return }
          var acc: [String: Double] = [:]
          for m in maps { if let m { for (k, v) in m { acc[k] = (acc[k] ?? 0) + v } } }
          for (k, v) in acc { self.stats.gpuPassMs[k] = (self.stats.gpuPassMs[k] ?? v) * 0.8 + v * 0.2 }
        }
      }
    }
  }

  private func processSubsteps(_ steps: [Substep]) -> Int {
    guard let sim, activePreset != nil else { return 0 }
    var splats = 0
    var i = 0
    while i < steps.count {
      let chunk = steps[i..<min(i + MAX_SUBSTEPS_PER_BATCH, steps.count)]
      i += MAX_SUBSTEPS_PER_BATCH
      // The geometry shares splatScratch's storage: keep only its count and bbox so the next step
      // writes the scratch in place instead of copying it.
      let (geomCount, geomBBox) = { () -> (Int, SplatBBox?) in
        let g = sim.step(chunk, out: &splatScratch)
        return (g.count, g.bbox)
      }()
      guard geomCount != 0, let bbox = geomBBox else { continue }
      for k in 0..<stepDsScratch.count { stepDsScratch[k] = 0 }
      var dt: Double = 0
      for (k, step) in chunk.enumerated() {
        stepDsScratch[k] = Float(step.ds)
        stepDsScratch[MAX_SUBSTEPS_PER_BATCH + k] = Float(step.dt)
        dt += step.dt
      }
      let run = pipeline.runBatch(
        BatchInput(
          geom: splatScratch, count: geomCount,
          bbox: BatchBBox(x0: bbox.x0, y0: bbox.y0, x1: bbox.x1, y1: bbox.y1),
          stepDs: stepDsScratch, bristleCount: sim.layout.count, dt: dt, substeps: chunk.count),
        doc.documentTime / 1000, collectTimings, markDirty)
      if let run {
        splats += run.result.splats
        strokeRect = unionRect(strokeRect, run.result.shadeRect)
        stats.lastBatchRect = run.result.rect
        frameTimings.append(run.timings)
      }
    }
    return splats
  }

  /* ------------------------------------------------------------ strokes */

  var isPainting: Bool { activeStroke != nil }

  func beginStroke(_ start: StrokeStart, _ first: StrokeSample) {
    if activeStroke != nil { endStroke() }
    // Painting into wet ink is the point: the previous stroke's record closes, the wash goes on and
    // what it changes from now on belongs to this stroke.
    if let prev = settling {
      settling = nil
      closeStroke(prev)
    }
    // Painting on a hidden layer would be painting blind: show it.
    if let layer = layerById(doc.activeLayer), !layer.visible { updateLayer(layer.id, visible: true) }
    let preset = brushById(start.brushId)
    let size = min(max(start.size, preset.sizeRange[0]), preset.sizeRange[1])
    let seed = Int(
      hashString(doc.id) ^ (UInt32(truncatingIfNeeded: doc.undoCursor + 1) &* 0x9e37_79b1))
    let sim = BrushSimulator(preset, size, seed)
    self.sim = sim
    sim.begin(first.x, first.y, first.azimuth)
    activePreset = preset
    pipeline.beginStroke(preset, size, bristleState(preset, size, start.load), seed)
    // Thick hairs need fewer substeps: keep the per-hair overlap, not the px step.
    scheduler.opts.spacing = pipeline.params.spacing * hairScale(preset, size)
    scheduler.reset()
    scheduler.push([first])
    history.beginStroke()
    strokeRect = nil
    activeStroke = Stroke(
      id: cryptoId(), brushId: preset.id, size: size, seed: seed, load: start.load, startTime: doc.documentTime,
      samples: [first], engineVersion: ENGINE_VERSION, layer: doc.activeLayer)
  }

  private func bristleState(_ preset: BrushPreset, _ size: Double, _ load: BrushLoad) -> [Float] {
    initialBristleState(preset, size, load, sim!.layout, pigment)
  }

  private var pigment: PigmentModel { pipeline.pigmentModel }

  func extendStroke(_ samples: [StrokeSample]) {
    if activeStroke == nil { return }
    activeStroke!.samples.append(contentsOf: samples)
    scheduler.push(samples)
  }

  func endStroke() {
    guard let stroke = activeStroke else { return }
    // Flush whatever input is still queued so the stroke is complete.
    frameTimings.removeAll(keepingCapacity: true)
    while scheduler.pending != 0 { _ = processSubsteps(scheduler.take()) }
    frameTimings.removeAll(keepingCapacity: true)
    pipeline.endStroke()
    sim = nil
    activePreset = nil
    activeStroke = nil
    // Ink keeps spreading after the brush lifts: the stroke's undo record stays open (and takes the
    // tiles the wash changes) until the paper is dry or something else needs a settled surface.
    if pipeline.washActive {
      settling = stroke
      return
    }
    closeStroke(stroke)
  }

  /** A finished stroke whose ink is still spreading; its undo record is still open. */
  private var settling: Stroke? = nil

  /** Close the stroke's undo record and keep it in the document. */
  private func closeStroke(_ stroke: Stroke) {
    let rec = backend.beginCommands("end-stroke")
    let tiles = history.endStroke(rec)
    rec.submit()
    if tiles.isEmpty || strokeRect == nil {
      // The brush never touched the canvas (hover, zero pressure): nothing to record.
      return
    }

    doc.strokes.removeSubrange(min(doc.undoCursor, doc.strokes.count)..<doc.strokes.count)
    doc.strokes.append(stroke)
    doc.undoCursor = doc.strokes.count
    doc.modifiedAt = nowEpochMs()
    let slot = canvasState.activeSlot
    if painted[slot] != nil { for t in tiles { painted[slot]!.insert(t) } }
    persistTiles(tiles, slot)
    scheduleDocSave()
    emit(.change)
  }

  /* ------------------------------------------------------------ undo */

  /** Run the ink wash to the end now and close the stroke it belonged to. */
  func settleInk() {
    if pipeline.washActive {
      pipeline.finishWash(markDirty)
      dirty = true
    }
    if let s = settling {
      settling = nil
      closeStroke(s)
    }
  }

  var canUndo: Bool { history.canUndo || settling != nil }
  var canRedo: Bool { history.canRedo }

  func undo() {
    settleInk()
    if !history.canUndo { return }
    let rec = backend.beginCommands("undo")
    let res = history.undo(rec)
    rec.submit()
    if let res {
      pipeline.shade(expandRect(res.rect, 8))
      pipeline.assumeWet(doc.documentTime / 1000, [res.layer])
    }
    dirty = true
    doc.undoCursor = max(0, doc.undoCursor - 1)
    doc.modifiedAt = nowEpochMs()
    if let res {
      persistTiles(
        tilesInRect(res.rect, TILE_SIZE, canvasState.tilesPerRow, canvasState.tileRows), res.layer)
    }
    scheduleDocSave()
    emit(.change)
  }

  func redo() {
    settleInk()
    if !history.canRedo { return }
    let rec = backend.beginCommands("redo")
    let res = history.redo(rec)
    rec.submit()
    if let res {
      pipeline.shade(expandRect(res.rect, 8))
      pipeline.assumeWet(doc.documentTime / 1000, [res.layer])
    }
    dirty = true
    doc.undoCursor = min(doc.strokes.count, doc.undoCursor + 1)
    doc.modifiedAt = nowEpochMs()
    if let res {
      persistTiles(
        tilesInRect(res.rect, TILE_SIZE, canvasState.tilesPerRow, canvasState.tileRows), res.layer)
    }
    scheduleDocSave()
    emit(.change)
  }

  /* ------------------------------------------------------------ layers */

  /** Most layers a painting can have (each costs ~20 bytes per canvas pixel of GPU memory). */
  let maxLayers = MAX_LAYERS

  /** Paint layers, bottom to top. */
  var layers: [Layer] { doc.layers }

  /** The layer strokes go to. Wet paint only mixes with paint on the same layer. */
  var activeLayer: String { doc.activeLayer }

  private func layerById(_ id: String) -> Layer? {
    doc.layers.first { $0.id == id }
  }

  private func layerOfSlot(_ slot: Int) -> String? {
    // Insertion order of the TS Map: the document's layer order, then any others.
    for l in doc.layers where slotOf[l.id] == slot { return l.id }
    for (id, s) in slotOf where s == slot { return id }
    return nil
  }

  /** Give every layer of the document a slot, in order, and point the simulation at the active one. */
  private func assignSlots() {
    slotOf.removeAll()
    painted.removeAll()
    for (i, l) in doc.layers.enumerated() {
      slotOf[l.id] = i
      painted[i] = Set()
    }
    if slotOf[doc.activeLayer] == nil { doc.activeLayer = doc.layers[doc.layers.count - 1].id }
    canvasState.setActiveSlot(slotOf[doc.activeLayer]!)
    syncStack()
  }

  /** Tell the renderer and the relief which slots to composite, in order. */
  private func syncStack() {
    canvasState.setStack(
      doc.layers.map { StackEntry(slot: slotOf[$0.id]!, weight: $0.visible ? $0.opacity : 0) })
    reshadePending = true
    dirty = true
  }

  private func layersChanged() {
    syncStack()
    doc.modifiedAt = nowEpochMs()
    scheduleDocSave()
    emit(.change)
  }

  /** Add an empty layer above the active one and make it active. Nil when the stack is full. */
  @discardableResult
  func addLayer() -> String? {
    if doc.layers.count >= MAX_LAYERS { return nil }
    if activeStroke != nil { endStroke() }
    settleInk()
    let used = Set(slotOf.values)
    var slot = 0
    while used.contains(slot) { slot += 1 }
    if slot >= canvasState.capacity { canvasState.grow(slot + 1) } else { canvasState.clearSlot(slot) }
    let taken = Set(doc.layers.map(\.name))
    var k = doc.layers.count + 1
    while taken.contains("Layer \(k)") { k += 1 }
    let id = cryptoId()
    let at = (doc.layers.firstIndex { $0.id == doc.activeLayer } ?? -1) + 1
    doc.layers.insert(Layer(id: id, name: "Layer \(k)", visible: true, opacity: 1), at: at)
    slotOf[id] = slot
    painted[slot] = Set()
    setActiveLayer(id)
    return id
  }

  func setActiveLayer(_ id: String) {
    guard let slot = slotOf[id] else { return }
    if activeStroke != nil { endStroke() }
    settleInk()
    doc.activeLayer = id
    canvasState.setActiveSlot(slot)
    layersChanged()
  }

  /** Rename, show/hide or fade a layer. */
  func updateLayer(_ id: String, name: String? = nil, visible: Bool? = nil, opacity: Double? = nil) {
    guard let i = doc.layers.firstIndex(where: { $0.id == id }) else { return }
    if let name {
      let t = String(name.trimmingCharacters(in: .whitespacesAndNewlines).utf16.prefix(40)) ?? ""
      if !t.isEmpty { doc.layers[i].name = t }
    }
    if let visible { doc.layers[i].visible = visible }
    if let opacity { doc.layers[i].opacity = min(1, max(0, opacity)) }
    layersChanged()
  }

  /** Move a layer to position `index` (0 = bottom). */
  func moveLayer(_ id: String, _ index: Int) {
    guard let from = doc.layers.firstIndex(where: { $0.id == id }) else { return }
    let to = min(doc.layers.count - 1, max(0, index))
    if to == from { return }
    let l = doc.layers.remove(at: from)
    doc.layers.insert(l, at: to)
    layersChanged()
  }

  /** Delete a layer and its paint. The last layer cannot be deleted. */
  @discardableResult
  func deleteLayer(_ id: String) async -> Bool {
    guard let i = doc.layers.firstIndex(where: { $0.id == id }), doc.layers.count > 1 else { return false }
    if activeStroke != nil { endStroke() }
    settleInk()
    let slot = slotOf[id]!
    doc.layers.remove(at: i)
    slotOf[id] = nil
    painted[slot] = nil
    history.dropLayer(slot)
    if doc.activeLayer == id {
      let next = doc.layers[max(0, i - 1)]
      doc.activeLayer = next.id
      canvasState.setActiveSlot(slotOf[next.id]!)
    }
    layersChanged()
    if let persistence {
      await persistChain?.value
      try? await persistence.deleteLayerTiles(doc.id, id)
    }
    return true
  }

  /**
   * Merge a layer into the one beneath it: the paint is combined as it is
   * seen (glazes tint, opaque paint covers) and the relief adds up. Undo
   * history of both layers is dropped. False when there is no layer below.
   */
  @discardableResult
  func mergeDown(_ id: String) -> Bool {
    guard let i = doc.layers.firstIndex(where: { $0.id == id }), i > 0 else { return false }
    if activeStroke != nil { endStroke() }
    settleInk()
    let top = doc.layers[i]
    let low = doc.layers[i - 1]
    let ts = slotOf[top.id]!
    let ls = slotOf[low.id]!
    pipeline.mergeLayers(ts, ls, top.visible ? top.opacity : 0)
    let tiles = (painted[ts] ?? []).union(painted[ls] ?? [])
    painted[ls] = tiles
    history.dropLayer(ts)
    history.dropLayer(ls)
    doc.layers.remove(at: i)
    slotOf[top.id] = nil
    painted[ts] = nil
    if doc.activeLayer == top.id || doc.activeLayer == low.id {
      doc.activeLayer = low.id
      canvasState.setActiveSlot(ls)
    }
    pipeline.assumeWet(doc.documentTime / 1000, [ls])
    layersChanged()
    let docId = doc.id
    let persist = persistTiles(Array(tiles), ls)
    let persistence = self.persistence
    Task { @MainActor in
      await persist?.value
      try? await persistence?.deleteLayerTiles(docId, top.id)
    }
    return true
  }

  /* ------------------------------------------------------------ canvas */

  /**
   * Change the ground of the current painting: canvas texture, primer colour
   * and imperfections. Size and aspect ratio need a new painting.
   */
  func setGround(substratePreset: SubstratePreset? = nil, ground: String? = nil, imperfections: Double? = nil) {
    if let substratePreset { doc.canvas.substratePreset = substratePreset }
    if let ground { doc.canvas.ground = ground }
    if let imperfections { doc.canvas.imperfections = imperfections }
    canvasState.spec = doc.canvas
    if substratePreset != nil || imperfections != nil { refreshSubstrate() }
    reshadePending = true
    dirty = true
    doc.modifiedAt = nowEpochMs()
    scheduleDocSave()
    emit(.change)
  }

  /**
   * Regenerate the ground texture. A scanned ground needs its height map:
   * until it has been loaded the ground is drawn flat, then it is
   * regenerated and the whole surface reshaded.
   */
  private func refreshSubstrate() {
    let id = doc.canvas.substratePreset
    let scan = isScannedSubstrate(id) ? scans[id] : nil
    pipeline.setScan(scan)
    pipeline.generateSubstrate()
    if !isScannedSubstrate(id) || scan != nil {
      substrateReady = Task {}
      return
    }
    let load = loadScan(id)
    substrateReady = Task { @MainActor [weak self] in
      let tex = await load.value
      guard let self, let tex, !self.destroyed, self.doc.canvas.substratePreset == id else { return }
      self.pipeline.setScan(tex)
      self.pipeline.generateSubstrate()
      self.pipeline.shadeAll()
      self.dirty = true
      self.emit(.change)
    }
  }

  /** Resolves once the current ground is fully generated (scanned height map included). */
  private(set) var substrateReady: Task<Void, Never> = Task {}

  private var scans: [SubstratePreset: GpuTexture] = [:]
  private var scanLoads: [SubstratePreset: Task<GpuTexture?, Never>] = [:]

  /** Load `textures/<id>.png` (a greyscale height map) into a GPU texture, once per device. */
  private func loadScan(_ id: SubstratePreset) -> Task<GpuTexture?, Never> {
    if let pending = scanLoads[id] { return pending }
    let backend = self.backend
    let load = Task { @MainActor [weak self] () -> GpuTexture? in
      defer { self?.scanLoads[id] = nil }
      let name = id.rawValue
      let decoded = await Task.detached(priority: .userInitiated) { decodeScan(name) }.value
      guard let px = decoded else {
        print("[verbena] canvas texture \(name) could not be loaded")
        return nil
      }
      guard let self, !self.destroyed, backend === self.backend else { return nil }
      let tex = backend.createTexture(
        TextureDesc(
          label: "scan-\(name)", width: px.width, height: px.height, format: .rgba8unorm, usage: [.sampled, .copyDst]))
      backend.writeTexture(tex, 0, 0, px.width, px.height, px.data, bytesPerRow: px.width * 4)
      self.scans[id] = tex
      return tex
    }
    scanLoads[id] = load
    return load
  }

  /* ------------------------------------------------------------ documents */

  /** Start a fresh document (same size reuses the GPU state; a new size rebuilds it). */
  func newDocument(_ spec: CanvasSpecPatch? = nil, _ title: String? = nil) async {
    if activeStroke != nil { endStroke() }
    // The painting being left is written in full first: its queued tile saves read the canvas, which
    // installDocument is about to clear, and its pending document save would otherwise be cancelled.
    await flush()
    await startDocument(spec, title)
  }

  /** A blank painting in place of the current one, which is not saved again (it was just written or deleted). */
  private func startDocument(_ spec: CanvasSpecPatch?, _ title: String?) async {
    let doc = createEmptyDocument(title: title, canvas: spec)
    await installDocument(doc, [])
    scheduleDocSave()
    emit(.change)
  }

  /** Rename the current painting. */
  func setTitle(_ title: String) {
    let trimmed = String(title.trimmingCharacters(in: .whitespacesAndNewlines).utf16.prefix(80)) ?? ""
    let t = trimmed.isEmpty ? "Untitled Painting" : trimmed
    if t == doc.title { return }
    doc.title = t
    doc.modifiedAt = nowEpochMs()
    scheduleDocSave()
    emit(.change)
  }

  func listDocuments() async -> [DocumentSummary] {
    guard let persistence else { return [] }
    return await persistence.listDocuments()
  }

  /** Delete a painting from local storage. Deleting the current one starts a fresh canvas. */
  func deleteDocument(_ id: String) async throws {
    guard let persistence else { return }
    if id == doc.id {
      if activeStroke != nil { endStroke() }
      settleInk()
      await persistChain?.value
      // A save still pending for this painting must not write it back after the delete.
      saveTimer?.cancel()
      saveTimer = nil
      try await persistence.deleteDocument(id)
      let c = doc.canvas
      await startDocument(
        CanvasSpecPatch(
          width: c.width, height: c.height, pxPitchUm: c.pxPitchUm, substratePreset: c.substratePreset,
          substrateSeed: c.substrateSeed, ground: c.ground, imperfections: c.imperfections),
        "Untitled Painting")
      return
    }
    try await persistence.deleteDocument(id)
    emit(.change)
  }

  @discardableResult
  func loadDocument(_ id: String) async -> Bool {
    guard let persistence else { return false }
    if activeStroke != nil { endStroke() }
    await flush()
    guard let doc = await persistence.loadDocument(id) else { return false }
    let tiles = await persistence.loadTiles(id)
    await installDocument(doc, tiles)
    emit(.change)
    return true
  }

  private func installDocument(_ doc: PaintingDocument, _ tiles: [TilePlanes]) async {
    let same = doc.canvas.width == canvasState.width && doc.canvas.height == canvasState.height
    self.doc = doc
    history.clear()
    if same {
      canvasState.clear(doc.layers.count)
      // The substrate depends on the seed/preset: regenerate in place.
      canvasState.spec = doc.canvas
    } else {
      pipeline.destroy()
      renderer.destroy()
      history.destroy()
      canvasState.destroy()
      canvasState = CanvasState(backend, doc.canvas, doc.layers.count)
      pipeline = Pipeline(backend, canvasState, pigment, params)
      renderer = Renderer(backend, canvasState)
      history = TileHistory(backend, canvasState, historyBudget)
    }
    assignSlots()
    refreshSubstrate()
    for t in tiles {
      let r = canvasState.tileRect(t.tile)
      if r.iw != t.w || r.ih != t.h { continue }
      guard let slot = slotOf[t.layer ?? BASE_LAYER_ID] else { continue }  // tiles of a layer that no longer exists
      if t.paint.count < 64 * 512 || t.height.count < 64 * 256 || t.phys.count < 64 * 512 { continue }
      t.paint.withUnsafeBytes {
        backend.writeTexture(canvasState.paint, r.ix, r.iy, r.iw, r.ih, $0, bytesPerRow: 512, layer: slot)
      }
      t.height.withUnsafeBytes {
        backend.writeTexture(canvasState.height_, r.ix, r.iy, r.iw, r.ih, $0, bytesPerRow: 256, layer: slot)
      }
      t.phys.withUnsafeBytes {
        backend.writeTexture(canvasState.phys, r.ix, r.iy, r.iw, r.ih, $0, bytesPerRow: 512, layer: slot)
      }
      painted[slot]?.insert(t.tile)
    }
    _ = syncLook()
    pipeline.shadeAll()
    if !tiles.isEmpty { pipeline.assumeWet(doc.documentTime / 1000) }
    dirty = true
  }

  /* ------------------------------------------------------------ persistence */

  private func scheduleDocSave() {
    if persistence == nil { return }
    saveTimer?.cancel()
    let item = DispatchWorkItem { [weak self] in
      Task { @MainActor in await self?.saveNow() }
    }
    saveTimer = item
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: item)
  }

  /** When the gallery thumbnail was last rendered (a full-canvas export: not after every stroke). */
  private var thumbnailAt: Double = -.infinity

  func saveNow(thumbnail force: Bool = false) async {
    guard let persistence else { return }
    if let t = saveTimer {
      t.cancel()
      saveTimer = nil
    }
    let docId = doc.id
    do {
      try await persistence.saveDocument(doc)
      await persistence.setMeta("lastDocId", docId)
      emit(.saved)
    } catch is StorageFullError {
      emit(.storageFull)
      return
    } catch {
      print("[verbena] document save failed", error)
      emit(.saveFailed)
      return
    }
    // The gallery shows the painting as it is now. Rendering it reads the whole canvas back, so autosaves
    // refresh it at most every 15 s; closing, backgrounding and quitting always do (flush).
    let now = performanceNow()
    guard force || now - thumbnailAt >= 15_000 else { return }
    thumbnailAt = now
    if let png = await thumbnailPNG(), !destroyed, doc.id == docId {
      await persistence.saveThumbnail(docId, png: png)
    }
  }

  /**
   * Everything painted reaches the disk: a spreading ink wash is settled into its stroke, every queued tile
   * save is written, then the document and its thumbnail. Await it before `destroy()` (closing a painting) and
   * when the app leaves the foreground — `saveNow()` alone writes the stroke list but not the paint.
   */
  func flush() async {
    if destroyed { return }
    settleInk()
    for slot in Array(unsaved.keys) { persistTiles([], slot) }
    await persistChain?.value
    await saveNow(thumbnail: true)
  }

  /** Read tiles of one layer slot (default: the active layer) back from the GPU (three planes, raw bytes). */
  func readTiles(_ tiles: [Int], _ slot: Int? = nil) async -> [TilePlanes]? {
    let slot = slot ?? canvasState.activeSlot
    var out: [TilePlanes] = []
    let CHUNK = 128
    let TILE_BYTES = 64 * 512 + 64 * 256 + 64 * 512
    var i = 0
    while i < tiles.count {
      let part = Array(tiles[i..<min(i + CHUNK, tiles.count)])
      i += CHUNK
      let c = canvasState
      let staging = backend.createBuffer(
        BufferDesc(label: "tile-readback", size: part.count * TILE_BYTES, usage: [.mapRead, .copyDst]))
      let rec = backend.beginCommands("tile-readback")
      for (k, tile) in part.enumerated() {
        let r = c.tileRect(tile)
        let off = k * TILE_BYTES
        rec.copyTextureToBuffer(c.paint, r.ix, r.iy, r.iw, r.ih, staging, off, bytesPerRow: 512, layer: slot)
        rec.copyTextureToBuffer(
          c.height_, r.ix, r.iy, r.iw, r.ih, staging, off + 64 * 512, bytesPerRow: 256, layer: slot)
        rec.copyTextureToBuffer(
          c.phys, r.ix, r.iy, r.iw, r.ih, staging, off + 64 * 512 + 64 * 256, bytesPerRow: 512, layer: slot)
      }
      // A copy that didn't run (GPU work refused in the background) leaves the staging buffer as it was:
      // saving that would overwrite good tiles on disk with zeros.
      guard await rec.submitAndCheck() else {
        staging.destroy()
        return nil
      }
      let buf = await backend.readBuffer(staging, part.count * TILE_BYTES)
      staging.destroy()
      buf.withUnsafeBytes { raw in
        for (k, tile) in part.enumerated() {
          let r = c.tileRect(tile)
          let off = k * TILE_BYTES
          out.append(
            TilePlanes(
              tile: tile, layer: nil, w: r.iw, h: r.ih,
              paint: Data(raw[off..<(off + 64 * 512)]),
              height: Data(raw[(off + 64 * 512)..<(off + 64 * 512 + 64 * 256)]),
              phys: Data(raw[(off + 64 * 512 + 64 * 256)..<(off + TILE_BYTES)])))
        }
      }
    }
    return out
  }

  /**
   * Total paint volume on the canvas: the sum of the height plane in µm·px².
   * A physical quantity for tests (a heavier stroke deposits more volume).
   */
  func paintVolume() async -> Double {
    let all = Array(0..<canvasState.tileCount)
    var sum: Double = 0
    for t in await readTiles(all) ?? [] {
      t.height.withUnsafeBytes { raw in
        for y in 0..<t.h {
          for x in 0..<t.w { sum += Double(raw.loadUnaligned(fromByteOffset: (y * 64 + x) * 4, as: Float.self)) }
        }
      }
    }
    return sum
  }

  /**
   * A small picture of one layer's paint for the layers panel: sRGB bytes,
   * alpha = coverage, at most `maxSide` px on the long side. Only the tiles
   * the layer has been painted on are read back.
   */
  func layerThumbnail(_ id: String, maxSide: Int = 96) async -> ImagePixels? {
    guard let slot = slotOf[id] else { return nil }
    let c = canvasState
    let scale = min(1, Double(maxSide) / Double(max(c.width, c.height)))
    let width = max(1, Int((Double(c.width) * scale).rounded(.toNearestOrAwayFromZero)))
    let height = max(1, Int((Double(c.height) * scale).rounded(.toNearestOrAwayFromZero)))
    var data = [UInt8](repeating: 0, count: width * height * 4)
    let tiles = Array(painted[slot] ?? [])
    if tiles.isEmpty { return ImagePixels(width: width, height: height, data: data) }

    let ROW = 64 * 8
    var acc = [Float](repeating: 0, count: width * height * 4)
    var n = [UInt32](repeating: 0, count: width * height)
    let half = f16Table
    let step = max(1, Int((1 / scale / 2).rounded(.down)))
    var i = 0
    while i < tiles.count {
      let part = Array(tiles[i..<min(i + 128, tiles.count)])
      i += 128
      let staging = backend.createBuffer(
        BufferDesc(label: "thumb-readback", size: part.count * 64 * ROW, usage: [.mapRead, .copyDst]))
      let rec = backend.beginCommands("thumb-readback")
      for (k, tile) in part.enumerated() {
        let r = c.tileRect(tile)
        rec.copyTextureToBuffer(c.paint, r.ix, r.iy, r.iw, r.ih, staging, k * 64 * ROW, bytesPerRow: ROW, layer: slot)
      }
      await rec.submitAndWait()
      let buf = await backend.readBuffer(staging, part.count * 64 * ROW)
      staging.destroy()
      if destroyed { return nil }
      buf.withUnsafeBytes { raw in
        let u16 = raw.bindMemory(to: UInt16.self)
        for (k, tile) in part.enumerated() {
          let r = c.tileRect(tile)
          let base = k * 64 * 256
          var y = 0
          while y < r.ih {
            let ty = min(height - 1, Int(((r.y + Double(y)) * scale).rounded(.down)))
            var x = 0
            while x < r.iw {
              let o = base + y * 256 + x * 4
              let a = half[Int(u16[o + 3])]
              let t = ty * width + min(width - 1, Int(((r.x + Double(x)) * scale).rounded(.down)))
              acc[t * 4] += half[Int(u16[o])] * a
              acc[t * 4 + 1] += half[Int(u16[o + 1])] * a
              acc[t * 4 + 2] += half[Int(u16[o + 2])] * a
              acc[t * 4 + 3] += a
              n[t] += 1
              x += step
            }
            y += step
          }
        }
      }
    }
    func enc(_ v: Double) -> Double {
      255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * pow(max(0, v), 1 / 2.4) - 0.055)
    }
    for t in 0..<n.count {
      let a = Double(acc[t * 4 + 3])
      if n[t] == 0 || a <= 0 { continue }
      data[t * 4] = uint8Clamped(enc(Double(acc[t * 4]) / a))
      data[t * 4 + 1] = uint8Clamped(enc(Double(acc[t * 4 + 1]) / a))
      data[t * 4 + 2] = uint8Clamped(enc(Double(acc[t * 4 + 2]) / a))
      data[t * 4 + 3] = uint8Clamped((255 * a) / Double(n[t]))
    }
    return ImagePixels(width: width, height: height, data: data)
  }

  /** Painted tiles (per slot) whose save failed to read them back; retried with the next save. */
  private var unsaved: [Int: Set<Int>] = [:]

  /** Tile autosaves are serialised so an older readback can never overwrite a newer one. */
  private var persistChain: Task<Void, Never>? = nil

  @discardableResult
  private func persistTiles(_ tiles: [Int], _ slot: Int? = nil) -> Task<Void, Never>? {
    let slot = slot ?? canvasState.activeSlot
    // Tiles whose last save couldn't be read back go out again with these.
    let tiles = Array(Set(tiles).union(unsaved.removeValue(forKey: slot) ?? []))
    guard let persistence, !tiles.isEmpty else { return nil }
    let docId = doc.id
    guard let layer = layerOfSlot(slot) else { return nil }
    tileRev += 1
    let rev = tileRev
    let prev = persistChain
    let task = Task { @MainActor [weak self] in
      await prev?.value
      guard let self else { return }
      do {
        guard let planes = await self.readTiles(tiles, slot) else {
          if !self.destroyed, self.doc.id == docId { self.unsaved[slot, default: []].formUnion(tiles) }
          return
        }
        if self.destroyed { return }
        try await persistence.saveTiles(docId, rev: rev, planes, layer: layer)
      } catch is StorageFullError {
        self.emit(.storageFull)
      } catch {
        print("[verbena] tile autosave failed", error)
        self.emit(.saveFailed)
      }
    }
    persistChain = task
    return task
  }

  /* ------------------------------------------------------------ export */

  func exportPixels() async -> ImagePixels {
    flushReshade()
    return await renderer.renderToPixels(
      doc.light, exposure, ground: groundLinear(doc.canvas.ground), scatterLen: params.scatterLen)
  }

  /**
   * The painting as the user sees it (lit, 1:1 export), at most `maxSide` px on
   * the long side, as PNG: the gallery preview.
   */
  func thumbnailPNG(maxSide: Int = 512) async -> Data? {
    if destroyed { return nil }
    let px = await exportPixels()
    return await Task.detached(priority: .utility) { encodeThumbnailPNG(px, maxSide: maxSide) }.value
  }

  /** Debug readback of a single pixel's physical state (Lab). */
  func probe(_ x: Double, _ y: Double) async -> PixelProbe? {
    let px = Int(x.rounded(.down))
    let py = Int(y.rounded(.down))
    if px < 0 || py < 0 || px >= canvasState.width || py >= canvasState.height { return nil }
    let staging = backend.createBuffer(BufferDesc(label: "probe", size: 256 * 3, usage: [.mapRead, .copyDst]))
    let rec = backend.beginCommands("probe")
    let c = canvasState
    let slot = c.activeSlot
    rec.copyTextureToBuffer(c.paint, px, py, 1, 1, staging, 0, bytesPerRow: 256, layer: slot)
    rec.copyTextureToBuffer(c.height_, px, py, 1, 1, staging, 256, bytesPerRow: 256, layer: slot)
    rec.copyTextureToBuffer(c.phys, px, py, 1, 1, staging, 512, bytesPerRow: 256, layer: slot)
    await rec.submitAndWait()
    let buf = await backend.readBuffer(staging, 768)
    staging.destroy()
    return buf.withUnsafeBytes { raw in
      func h(_ off: Int) -> Double { f16(raw.loadUnaligned(fromByteOffset: off, as: UInt16.self)) }
      return PixelProbe(
        height: Double(raw.loadUnaligned(fromByteOffset: 256, as: Float.self)),
        wet: h(512),
        binder: h(514),
        roughness: h(516),
        hiding: h(518),
        coverage: h(6),
        rgb: RGB(h(0), h(2), h(4)))
    }
  }

  func destroy() {
    destroyed = true
    storeOff?()
    storeOff = nil
    frameTex?.destroy()
    saveTimer?.cancel()
    pipeline.destroy()
    renderer.destroy()
    history.destroy()
    canvasState.destroy()
    for t in scans.values { t.destroy() }
    backend.destroy()
  }

  /** Expose the clamped canvas rect helper for the UI (fit-to-screen etc.). */
  nonisolated static func clampRect(_ r: Rect, _ width: Double, _ height: Double) -> Rect {
    engineClampRect(r, width, height)
  }
}

private func engineClampRect(_ r: Rect, _ width: Double, _ height: Double) -> Rect {
  clampRect(r, width, height)
}

/** One half-float bit pattern decoded (Engine.probe). */
private func f16(_ u: UInt16) -> Double {
  let s: Double = (u & 0x8000) != 0 ? -1 : 1
  let e = Int((u & 0x7c00) >> 10)
  let f = Double(u & 0x03ff)
  if e == 0 { return s * pow(2, -14) * (f / 1024) }
  if e == 0x1f { return f != 0 ? .nan : s * .infinity }
  return s * pow(2, Double(e - 15)) * (1 + f / 1024)
}

/** JS Uint8ClampedArray assignment: clamp to 0…255, round half to even, NaN → 0. */
private func uint8Clamped(_ v: Double) -> UInt8 {
  if v.isNaN || v <= 0 { return 0 }
  if v >= 255 { return 255 }
  return UInt8(v.rounded(.toNearestOrEven))
}

/** Every half-float bit pattern decoded once (for fast thumbnail readbacks). */
private let f16Table: [Float] = {
  var t = [Float](repeating: 0, count: 65536)
  for u in 0..<65536 {
    let s: Double = (u & 0x8000) != 0 ? -1 : 1
    let e = (u & 0x7c00) >> 10
    let f = Double(u & 0x03ff)
    t[u] = Float(
      e == 0
        ? s * pow(2, -14) * (f / 1024)
        : e == 0x1f
          ? 0
          : s * pow(2, Double(e - 15)) * (1 + f / 1024))
  }
  return t
}()

/**
 * `textures/<id>.png` from the bundle as raw RGBA8, as `createImageBitmap(…, { colorSpaceConversion:
 * 'none', premultiplyAlpha: 'none' })` + `getImageData` reads it: the stored values, no colour
 * management (drawn into a context in the image's own colour space).
 */
private func decodeScan(_ id: String) -> ImagePixels? {
  guard let url = Bundle.main.url(forResource: id, withExtension: "png", subdirectory: "textures"),
    let src = CGImageSourceCreateWithURL(url as CFURL, nil),
    let img = CGImageSourceCreateImageAtIndex(src, 0, [kCGImageSourceShouldCache: false] as CFDictionary)
  else { return nil }
  let w = img.width
  let h = img.height
  let cs = img.colorSpace
  if cs?.model == .monochrome {
    // A greyscale map: read the grey values as stored and repeat them in r, g and b.
    var grey = [UInt8](repeating: 0, count: w * h)
    let ok = grey.withUnsafeMutableBytes { buf -> Bool in
      guard
        let ctx = CGContext(
          data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: cs!,
          bitmapInfo: CGImageAlphaInfo.none.rawValue)
      else { return false }
      ctx.interpolationQuality = .none
      ctx.setBlendMode(.copy)
      ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
      return true
    }
    if !ok { return nil }
    var out = [UInt8](repeating: 255, count: w * h * 4)
    for i in 0..<(w * h) {
      out[i * 4] = grey[i]
      out[i * 4 + 1] = grey[i]
      out[i * 4 + 2] = grey[i]
    }
    return ImagePixels(width: w, height: h, data: out)
  }
  let space = (cs?.model == .rgb ? cs : nil) ?? CGColorSpace(name: CGColorSpace.sRGB)!
  var out = [UInt8](repeating: 0, count: w * h * 4)
  let ok = out.withUnsafeMutableBytes { buf -> Bool in
    guard
      let ctx = CGContext(
        data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
    else { return false }
    ctx.interpolationQuality = .none
    ctx.setBlendMode(.copy)
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    return true
  }
  if !ok { return nil }
  // premultiplyAlpha: 'none': undo the context's premultiplication (a no-op for opaque scans).
  if img.alphaInfo != .none && img.alphaInfo != .noneSkipLast && img.alphaInfo != .noneSkipFirst {
    for i in 0..<(w * h) {
      let a = Int(out[i * 4 + 3])
      if a == 0 || a == 255 { continue }
      for c in 0..<3 { out[i * 4 + c] = UInt8(min(255, (Int(out[i * 4 + c]) * 255 + a / 2) / a)) }
    }
  }
  return ImagePixels(width: w, height: h, data: out)
}

/** Box-filter `px` down to at most `maxSide` on the long side and encode it as an sRGB PNG. */
private func encodeThumbnailPNG(_ px: ImagePixels, maxSide: Int) -> Data? {
  let scale = min(1, Double(maxSide) / Double(max(px.width, px.height)))
  let w = max(1, Int((Double(px.width) * scale).rounded()))
  let h = max(1, Int((Double(px.height) * scale).rounded()))
  var out = [UInt8](repeating: 255, count: w * h * 4)
  px.data.withUnsafeBufferPointer { src in
    for ty in 0..<h {
      let y0 = ty * px.height / h
      let y1 = max(y0 + 1, (ty + 1) * px.height / h)
      for tx in 0..<w {
        let x0 = tx * px.width / w
        let x1 = max(x0 + 1, (tx + 1) * px.width / w)
        var r = 0
        var g = 0
        var b = 0
        for y in y0..<y1 {
          var o = (y * px.width + x0) * 4
          for _ in x0..<x1 {
            r += Int(src[o])
            g += Int(src[o + 1])
            b += Int(src[o + 2])
            o += 4
          }
        }
        let n = (y1 - y0) * (x1 - x0)
        let d = (ty * w + tx) * 4
        out[d] = UInt8((r + n / 2) / n)
        out[d + 1] = UInt8((g + n / 2) / n)
        out[d + 2] = UInt8((b + n / 2) / n)
      }
    }
  }
  let data = NSMutableData()
  guard let provider = CGDataProvider(data: Data(out) as CFData),
    let img = CGImage(
      width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
      space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: provider, decode: nil,
      shouldInterpolate: false, intent: .defaultIntent),
    let dest = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil)
  else { return nil }
  CGImageDestinationAddImage(dest, img, nil)
  guard CGImageDestinationFinalize(dest) else { return nil }
  return data as Data
}
