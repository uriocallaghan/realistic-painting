/**
 * Studio.tsx's state and effects: the brush in hand, the palette, which panel is open, the pointer capture of
 * the canvas, the engine events, the keyboard, and what is remembered between sessions (localStorage there,
 * UserDefaults here, under the same keys and in the same JSON).
 */
import SwiftUI

#if os(iOS)
  import UIKit
#endif

struct BrushState: Codable, Equatable {
  var brushId: String
  var size: Double
  var load: BrushLoad

  /** `{ ...b, …changes }` */
  func with(_ f: (inout BrushState) -> Void) -> BrushState {
    var b = self
    f(&b)
    return b
  }
}

private let BRUSH_KEY = "linseed.brush.v2"
/** Before the tools grew their bigger default sizes: the size saved there is dropped. */
private let OLD_BRUSH_KEY = "linseed.brush.v1"
private let PALETTE_KEY = "linseed.palette.v1"
/** Colours the painter changed, per palette: { paletteId: { slot: '#rrggbb' } }. */
private let EDITS_KEY = "linseed.paletteEdits.v1"
/** "Let it dry" advances document time by a day: oil is touch-dry overnight. */
private let DRY_SECONDS: Double = 86400
private let PENCIL_KEY = "linseed.pencilSeen"
private let FINGER_KEY = "linseed.fingerPaints"
private let HINT_KEY = "linseed.gestureHint.v1"
private let LAB_KEY = "linseed.lab"
private let MOUSE_PRESSURE_KEY = "linseed.mousePressure"

/** localStorage: strings under the web's keys. */
private enum Store {
  static var d: UserDefaults { .standard }
  static func get(_ key: String) -> String? { d.string(forKey: key) }
  static func set(_ key: String, _ value: String) { d.set(value, forKey: key) }
}

private func readFlag(_ key: String, _ fallback: Bool) -> Bool {
  guard let v = Store.get(key) else { return fallback }
  return v == "1"
}

private func loadBrush() -> BrushState {
  let dec = JSONDecoder()
  if let raw = Store.get(BRUSH_KEY)?.data(using: .utf8), let b = try? dec.decode(BrushState.self, from: raw),
     BRUSHES.contains(where: { $0.id == b.brushId }) {
    return b
  }
  if let old = Store.get(OLD_BRUSH_KEY)?.data(using: .utf8), let b = try? dec.decode(BrushState.self, from: old),
     BRUSHES.contains(where: { $0.id == b.brushId }) {
    return b.with { $0.size = brushById(b.brushId).defaultSize }
  }
  return BrushState(
    brushId: "hog-flat",
    size: brushById("hog-flat").defaultSize,
    load: BrushLoad(primary: "cadmium-yellow", secondary: "ultramarine-blue", ratio: 0.45, amount: 0.85, wetness: 0.9))
}

/** `{ paletteId: { "slot": "#rrggbb" } }` as JSON, as the web stores it. */
private func loadEdits() -> [String: PaletteEdits] {
  guard let raw = Store.get(EDITS_KEY)?.data(using: .utf8),
        let all = try? JSONDecoder().decode([String: [String: String]].self, from: raw)
  else { return [:] }
  var out: [String: PaletteEdits] = [:]
  for (pal, slots) in all {
    var e: PaletteEdits = [:]
    for (k, v) in slots { if let i = Int(k) { e[i] = v } }
    out[pal] = e
  }
  return out
}

private func saveEdits(_ all: [String: PaletteEdits]) {
  var json: [String: [String: String]] = [:]
  for (pal, e) in all { json[pal] = Dictionary(uniqueKeysWithValues: e.map { (String($0.key), $0.value) }) }
  if let data = try? JSONEncoder().encode(json), let s = String(data: data, encoding: .utf8) { Store.set(EDITS_KEY, s) }
}

@Observable
@MainActor
final class StudioModel {
  let engine: Engine
  let persistence: Persistence?
  /** The TopBar's title (and the Menu's "All works") return to the gallery of works. */
  var onShowGallery: (() -> Void)?

  private(set) var brush: BrushState
  var inspector: InspectorKind? = nil
  /** Right-hand drawer with layers and the sheet settings. */
  var sideOpen = false
  private(set) var paletteId: String
  private(set) var edits: [String: PaletteEdits]
  /** Slot of the active palette open in the colour picker. */
  var editing: Int? = nil
  var mix = false
  @ObservationIgnored private var lastPaintBrush: String
  var menuOpen = false
  var menuNew = false
  private(set) var toast: String? = nil
  /** Bumped on every engine change: views that read the engine (undo state, title…) re-render. */
  private(set) var revision = 0
  private(set) var lab: Bool
  private(set) var viewMode: ViewMode = .rendered
  private(set) var fingerPaints: Bool
  var hint: Bool
  /** The ring under a mouse or a hovering pencil; a store of its own so it moves without the chrome. */
  let cursor = BrushCursorState()
  private(set) var probeAt: (Double, Double)? = nil
  var diagOpen = false
  private(set) var mousePressure: Double
  /** The dock's box on screen (`useDockRect`), reported by the dock. */
  var dockRect: CGRect? = nil
  /** Space is held: the canvas is grabbed instead of painted (`.surface.panning`). */
  private(set) var panning = false

  /** `isPhone()`: panels are bottom sheets. Kept current by the view. */
  @ObservationIgnored var isPhone = false
  @ObservationIgnored private(set) var capture: PointerCapture!
  /** The drawable's size in device px and its scale (the canvas element's width/height and the DPR). */
  @ObservationIgnored private var surfaceW = 1
  @ObservationIgnored private var surfaceH = 1
  @ObservationIgnored private(set) var dpr: Double = 1
  @ObservationIgnored private var fitted = false
  @ObservationIgnored private var offs: [() -> Void] = []

  init(engine: Engine, persistence: Persistence?, onShowGallery: (() -> Void)? = nil) {
    self.engine = engine
    self.persistence = persistence
    self.onShowGallery = onShowGallery
    let b = loadBrush()
    brush = b
    lastPaintBrush = b.brushId
    if let id = Store.get(PALETTE_KEY), PALETTES.contains(where: { $0.id == id }) {
      paletteId = id
    } else {
      paletteId = DEFAULT_PALETTE_ID
    }
    edits = loadEdits()
    lab = readFlag(LAB_KEY, false)
    fingerPaints = readFlag(FINGER_KEY, !readFlag(PENCIL_KEY, false))
    #if os(iOS)
      // matchMedia('(pointer: coarse)')
      hint = !readFlag(HINT_KEY, false)
    #else
      hint = false
    #endif
    mousePressure = Store.get(MOUSE_PRESSURE_KEY).flatMap(Double.init).flatMap { $0 == 0 ? nil : $0 } ?? 0.65
    capture = makeCapture()
    capture.fingerPaints = fingerPaints
    capture.mousePressure = mousePressure
    engine.collectTimings = lab
    subscribe()
  }

  /** Unsubscribes from the engine and lets the pointer capture go (the effects' cleanups). */
  func destroy() {
    for off in offs { off() }
    offs = []
    capture.destroy()
  }

  // MARK: derived

  var palettes: [Palette] { PALETTES.map { withEdits($0, edits[$0.id]) } }
  var palette: Palette { withEdits(paletteById(paletteId), edits[paletteId]) }
  var preset: BrushPreset { brushById(brush.brushId) }
  /** The colour on the brush, as the palette shows it: the tool box draws it on the tools. */
  var loadedHex: String {
    pigmentHex(palette.pigments.first { $0.id == brush.load.primary } ?? pigmentById(brush.load.primary))
  }

  /* Engine state the chrome shows; reading `revision` re-renders on every change. */
  var title: String { _ = revision; return engine.doc.title }
  var strokes: Int { _ = revision; return engine.doc.undoCursor }
  var canUndo: Bool { _ = revision; return engine.canUndo }
  var canRedo: Bool { _ = revision; return engine.canRedo }
  /** screen pt per canvas px, for the rail's true-size dot */
  var zoom: Double { _ = revision; return engine.view.scale / dpr }

  // MARK: setters that remember

  func setBrush(_ f: (BrushState) -> BrushState) {
    let v = f(brush)
    if v == brush { return }
    brush = v
    if brushById(v.brushId).loadsPaint { lastPaintBrush = v.brushId }
    if let data = try? JSONEncoder().encode(v), let s = String(data: data, encoding: .utf8) { Store.set(BRUSH_KEY, s) }
  }

  func setPalette(_ id: String) {
    if id != paletteId { Haptics.select() }
    paletteId = id
    editing = nil
    Store.set(PALETTE_KEY, id)
  }

  /** Repaint one slot of the active palette (nil puts the original back) and load it. */
  func setSlotColour(_ slot: Int, _ hex: String?) {
    var mine = edits[paletteId] ?? [:]
    if let hex { mine[slot] = hex.lowercased() } else { mine.removeValue(forKey: slot) }
    edits[paletteId] = mine
    saveEdits(edits)
    let id = hex.map { customPigmentId($0) } ?? paletteById(paletteId).pigments[slot].id
    setBrush { b in
      b.with {
        $0.load.primary = id
        if $0.load.secondary == id { $0.load.secondary = nil }
      }
    }
  }

  /** Tap a colour: load it alone. As the second colour (after +, or long-press): add it beside the first. */
  func pickColour(_ id: String, _ asSecond: Bool) {
    mix = false
    inspector = nil
    Haptics.select()
    let lastPaint = lastPaintBrush
    setBrush { cur in
      // Picking a colour with a clean tool (blender, rag) goes back to the last painting brush.
      var b = cur
      if !brushById(cur.brushId).loadsPaint {
        let back = brushById(lastPaint)
        b = cur.with {
          $0.brushId = back.id
          $0.size = min(back.sizeBounds.hi, max(back.sizeBounds.lo, cur.size))
        }
      }
      if asSecond {
        if id == b.load.primary { return b }
        let secondary: String? = b.load.secondary == id ? nil : id
        return b.with { $0.load.secondary = secondary }
      }
      return b.with {
        $0.load.primary = id
        $0.load.secondary = nil
      }
    }
  }

  /** Take up another tool, keeping the size when it fits the new tool's range. */
  /** The tool in hand before the current one: an Apple Pencil double tap goes back to it. */
  private(set) var previousTool: String?

  func pickTool(_ id: String) {
    let b = brushById(id)
    if id != brush.brushId {
      Haptics.select()
      previousTool = brush.brushId
    }
    setBrush { cur in
      // Within a case the size carries over; a pencil taken after a brush starts at a pencil's size.
      let same = BRUSHES.first { $0.id == cur.brushId }?.collection == b.collection
      let size = same && cur.size != 0 ? cur.size : b.defaultSize
      return cur.with {
        $0.brushId = id
        $0.size = min(b.sizeBounds.hi, max(b.sizeBounds.lo, size))
      }
    }
  }

  func setFingerPaints(_ v: Bool) {
    fingerPaints = v
    capture.fingerPaints = v
    Store.set(FINGER_KEY, v ? "1" : "0")
  }

  func setMousePressure(_ v: Double) {
    mousePressure = v
    capture.mousePressure = v
    Store.set(MOUSE_PRESSURE_KEY, String(v))
  }

  func dismissHint() {
    hint = false
    Store.set(HINT_KEY, "1")
  }

  func setViewMode(_ m: ViewMode) {
    engine.viewMode = m
    viewMode = m
  }

  func toggleLab() {
    let next = !lab
    lab = next
    Store.set(LAB_KEY, next ? "1" : "0")
    engine.collectTimings = next
    if !next { setViewMode(.rendered) }
  }

  func showToast(_ msg: String, ms: Int = 2200) {
    toast = msg
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ms)) { [weak self] in
      guard let self else { return }
      if self.toast == msg { self.toast = nil }
    }
  }

  // MARK: engine events

  private func subscribe() {
    // Engine change events re-render the chrome (undo state, title…).
    offs.append(engine.on(.change) { [weak self] in self?.revision += 1 })
    offs.append(
      engine.on(.lost) { [weak self] in
        guard let self else { return }
        self.showToast("GPU device lost — recovering…")
        Task { @MainActor in
          let ok = await self.engine.recover()
          if ok { self.showToast("Recovered from local storage.") }
          else { self.showToast("Could not recover the GPU — restart the app (your work is saved).") }
        }
      })
    offs.append(
      engine.on(.storageFull) { [weak self] in
        self?.showToast("Local storage is full — the painting may not be saved. Delete old paintings.")
      })
    offs.append(
      engine.on(.saveFailed) { [weak self] in
        self?.showToast("Couldn’t save the latest changes — they’ll be retried with your next stroke.")
      })
  }

  // MARK: view helpers

  private func getFit() -> ViewTransform {
    let sw = Double(surfaceW)
    let sh = Double(surfaceH)
    let cw = Double(engine.canvasWidth)
    let ch = Double(engine.canvasHeight)
    let scale = min(sw / cw, sh / ch) * 0.9
    return ViewTransform(scale: scale, rotation: 0, tx: (sw - cw * scale) / 2, ty: (sh - ch * scale) / 2)
  }

  func fitView() {
    engine.view = getFit()
    revision += 1
  }

  /** Fit with a glide (the Fit button, the zoom badge, F). */
  func fitSmooth() {
    capture.animateTo(getFit())
  }

  /**
   * The drawable changed size (the canvas's `resize()`): fit on the first call, then keep the canvas centre
   * where it was across resizes and rotation.
   */
  func surfaceResized(_ w: Int, _ h: Int, _ prevW: Int, _ prevH: Int, _ dpr: Double) {
    surfaceW = w
    surfaceH = h
    // A new pixel density (the view reaching its window, a Mac window changing screens) changes the drawable's
    // pixel size without changing what is on screen: re-fit instead of re-centring by the pixel difference.
    let densityChanged = dpr != self.dpr
    self.dpr = dpr
    if !fitted || densityChanged {
      fitView()
      fitted = true
    } else {
      var v = engine.view
      v.tx += Double(w - prevW) / 2
      v.ty += Double(h - prevH) / 2
      engine.view = v
    }
  }

  /** A panel is open: a finger tap should only dismiss it, not leave a dab. */
  private var overlay: Bool {
    inspector != nil || menuOpen || editing != nil || diagOpen || (sideOpen && isPhone)
  }

  // MARK: pointer input

  private func makeCapture() -> PointerCapture {
    let engine = self.engine
    var cb = PointerCaptureCallbacks(
      getView: { engine.view },
      setView: { v in engine.view = v },
      onStrokeBegin: { [weak self] s in
        guard let self else { return }
        self.inspector = nil
        self.menuOpen = false
        self.editing = nil
        if self.isPhone { self.sideOpen = false }
        if self.hint { self.dismissHint() }
        let b = self.brush
        engine.beginStroke(StrokeStart(brushId: b.brushId, size: b.size, load: b.load), s)
      },
      onStrokeExtend: { s in engine.extendStroke(s) },
      onStrokeEnd: { engine.endStroke() })
    cb.getBounds = { [weak self] in
      ViewBounds(
        cw: Double(engine.canvasWidth), ch: Double(engine.canvasHeight),
        sw: Double(self?.surfaceW ?? 1), sh: Double(self?.surfaceH ?? 1))
    }
    cb.isOverlayOpen = { [weak self] in self?.overlay ?? false }
    cb.onNavigate = { [weak self] active in
      guard let self else { return }
      if active && self.hint { self.dismissHint() }
    }
    cb.onPenSeen = { [weak self] in
      guard let self else { return }
      if !readFlag(PENCIL_KEY, false) {
        Store.set(PENCIL_KEY, "1")
        if Store.get(FINGER_KEY) == nil {
          self.fingerPaints = false
          self.capture.fingerPaints = false
        }
      }
    }
    cb.onTap = { [weak self] sx, sy in
      guard let self else { return }
      self.inspector = nil
      self.menuOpen = false
      self.editing = nil
      self.diagOpen = false
      if self.isPhone { self.sideOpen = false }
      self.probeAt = (sx, sy)
    }
    cb.onTwoFingerTap = { [weak self] in
      guard let self else { return }
      if self.hint { self.dismissHint() }
      if engine.canUndo {
        engine.undo()
        self.showToast("Undo", ms: 700)
      } else {
        self.showToast("Nothing to undo", ms: 700)
      }
    }
    cb.onThreeFingerTap = { [weak self] in
      guard let self else { return }
      if self.hint { self.dismissHint() }
      if engine.canRedo {
        engine.redo()
        self.showToast("Redo", ms: 700)
      } else {
        self.showToast("Nothing to redo", ms: 700)
      }
    }
    cb.onHover = { [weak self] sx, sy, visible in
      guard let self else { return }
      let el = self.cursor
      let dpr = self.capture.dpr
      el.visible = visible
      if visible {
        let d = max(4, (self.brush.size * engine.view.scale) / dpr)
        el.d = d
        el.x = sx / dpr - d / 2
        el.y = sy / dpr - d / 2
      }
    }
    // Apple Pencil: the brush ring follows the predicted tip while painting, so it doesn't trail the pencil.
    cb.onPredict = { [weak self] sx, sy in
      guard let self else { return }
      let el = self.cursor
      let dpr = self.capture.dpr
      el.x = sx / dpr - el.d / 2
      el.y = sy / dpr - el.d / 2
    }
    // Double tap (Pencil 2 / Pro) and squeeze (Pro) do what the user chose in Settings › Apple Pencil.
    cb.onPencilTap = { [weak self] _ in self?.pencilAction(PointerCapture.preferredTapAction) }
    cb.onPencilSqueeze = { [weak self] phase, _ in
      if phase == .ended { self?.pencilAction(PointerCapture.preferredSqueezeAction) }
    }
    let capture = PointerCapture(cb)
    // Rolling an Apple Pencil Pro turns the brush with it (a flat brush's edge follows the barrel).
    capture.barrelRoll = true
    return capture
  }

  /**
   * An Apple Pencil gesture, as the system setting asks: the eraser is the rag (it wipes back to the canvas),
   * "previous tool" swaps with the last tool in hand, the colour palette opens the palettes and the
   * attributes / contextual palette open the tool box. Tapping again toggles back.
   */
  func pencilAction(_ action: PencilPreferredAction) {
    switch action {
    case .switchEraser:
      if brush.brushId == "rag" {
        pickTool(previousTool ?? "hog-flat")
      } else {
        pickTool("rag")
      }
    case .switchPrevious:
      if let prev = previousTool { pickTool(prev) }
    case .showColorPalette:
      inspector = inspector == .palettes ? nil : .palettes
    case .showInkAttributes, .showContextualPalette:
      inspector = inspector == .brush ? nil : .brush
    case .ignore, .runSystemShortcut:
      break
    }
  }

  // MARK: keyboard

  /** ⌘+ / ⌘− / ⌘0 zoom the canvas. */
  func zoomIn() { capture.zoomBy(1.5) }
  func zoomOut() { capture.zoomBy(1 / 1.5) }
  /** ⇧0: actual pixels. */
  func actualPixels() { capture.zoomBy(dpr / engine.view.scale) }

  func undo() { engine.undo() }
  func redo() { engine.redo() }

  func escape() {
    inspector = nil
    menuOpen = false
    editing = nil
  }

  func smaller() {
    setBrush { b in b.with { $0.size = max(brushById(b.brushId).sizeBounds.lo, jsRound(b.size * 0.9)) } }
  }

  func bigger() {
    setBrush { b in b.with { $0.size = min(brushById(b.brushId).sizeBounds.hi, jsRound(b.size * 1.1) + 1) } }
  }

  /** 1–9 take up the tools in order. */
  func pickToolNumber(_ n: Int) {
    guard n >= 1, n <= BRUSHES.count else { return }
    let b = BRUSHES[n - 1]
    if b.id != brush.brushId { previousTool = brush.brushId }
    setBrush { cur in
      cur.with {
        $0.brushId = b.id
        $0.size = min(b.sizeBounds.hi, max(b.sizeBounds.lo, cur.size))
      }
    }
  }

  /** Hold space and drag to pan. */
  func setPanMode(_ on: Bool) {
    if capture.panMode == on { return }
    capture.panMode = on
    panning = on
  }

  /**
   * The keys of Studio.tsx's keydown/keyup listeners that carry no ⌘ (those are keyboard shortcuts on buttons
   * and menu commands, see StudioView). Text fields keep their keys: this only runs while the studio has focus.
   */
  func handleKey(_ press: KeyPress) -> KeyPress.Result {
    let meta = press.modifiers.contains(.command) || press.modifiers.contains(.control)
    let ch = press.characters
    if press.key == .space {
      if meta { return .ignored }
      if press.phase == .up {
        setPanMode(false)
      } else {
        setPanMode(true)
      }
      return .handled
    }
    if press.phase == .up { return .ignored }
    if meta { return .ignored }
    if press.modifiers.contains(.shift) && (ch == "0" || ch == ")" || ch == "1" || ch == "!") {
      // ⇧0 actual pixels, ⇧1 fit (Figma).
      if ch == "1" || ch == "!" { fitSmooth() } else { actualPixels() }
      return .handled
    }
    switch ch {
    case "f": fitSmooth()
    case "+", "=": zoomIn()
    case "-", "_": zoomOut()
    case "[": smaller()
    case "]": bigger()
    default:
      if press.key == .escape {
        escape()
      } else if ch.count == 1, let n = Int(ch), n >= 1, n <= 9 {
        pickToolNumber(n)
      } else {
        return .ignored
      }
    }
    return .handled
  }

  // MARK: app lifecycle

  /** Save when backgrounded. */
  /** Ends whatever the hands were doing: a stroke in progress, a space-pan. */
  func endInput() {
    setPanMode(false)
    if engine.isPainting { engine.endStroke() }
  }

  /**
   * The app left the foreground: write everything now. On iOS a background assertion keeps the app running
   * until the paint is on disk, instead of being suspended halfway through the save.
   */
  func backgrounded() {
    endInput()
    let engine = engine
    #if os(iOS)
      var task = UIBackgroundTaskIdentifier.invalid
      task = UIApplication.shared.beginBackgroundTask(withName: "Save painting") {
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
      }
      Task { @MainActor in
        await engine.flush()
        if task != .invalid { UIApplication.shared.endBackgroundTask(task) }
      }
    #else
      Task { await engine.flush() }
    #endif
  }

  // MARK: actions (top bar, menu)

  func onExport() {
    if engine.isPainting { engine.endStroke() }
    showToast("Rendering export…")
    let name = engine.doc.title.replacingOccurrences(of: "[^A-Za-z0-9_-]+", with: "-", options: .regularExpression)
    Task { @MainActor in
      do {
        let px = await engine.exportPixels()
        // Only when the image went somewhere: cancelling the share sheet or save panel says nothing.
        if try await exportPng(px, "\(name.isEmpty ? "painting" : name).png") { showToast("Exported") }
      } catch {
        print(error)
        showToast("Export failed")
      }
    }
  }

  func onNew(_ spec: NewPaintingSpec) {
    menuOpen = false
    Task { @MainActor in
      await engine.newDocument(
        CanvasSpecPatch(width: spec.width, height: spec.height, substratePreset: spec.substrate), spec.title)
      fitView()
      showToast("New \(spec.width) × \(spec.height) canvas")
    }
  }

  func onDelete(_ id: String) async {
    let wasCurrent = id == engine.doc.id
    try? await engine.deleteDocument(id)
    if wasCurrent { fitView() }
    showToast("Painting deleted")
  }

  func onOpen(_ id: String) {
    Task { @MainActor in
      let ok = await engine.loadDocument(id)
      menuOpen = false
      if ok {
        fitView()
        showToast("Opened \(engine.doc.title)")
      }
    }
  }

  func onDry() {
    if engine.isPainting { engine.endStroke() }
    engine.advanceTime(DRY_SECONDS)
    Task { await engine.saveNow() }
    showToast("The paint is dry. A day has passed.")
  }

  func onMenu() {
    let wasNew = menuNew
    menuNew = false
    menuOpen = !menuOpen || wasNew
    inspector = nil
    editing = nil
  }

  func onNewButton() {
    let wasNew = menuNew
    menuNew = true
    menuOpen = !menuOpen || !wasNew
    inspector = nil
    editing = nil
  }

  func onLight() {
    menuOpen = false
    editing = nil
    mix = false
    inspector = inspector == .light ? nil : .light
    // Canvas & light docks on the right too.
    sideOpen = false
  }

  // MARK: actions (dock)

  func onPick(_ k: InspectorKind) {
    menuOpen = false
    editing = nil
    mix = false
    inspector = inspector == k ? nil : k
  }

  func onEdit(_ slot: Int) {
    menuOpen = false
    inspector = nil
    mix = false
    editing = editing == slot ? nil : slot
  }

  func onMix() { mix.toggle() }

  func onSideOpenChange(_ open: Bool) {
    sideOpen = open
    if open {
      menuOpen = false
      editing = nil
      if inspector == .light { inspector = nil }
    }
  }
}
