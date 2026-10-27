/**
 * Studio.tsx's markup: the painting surface with the floating chrome over it (`.chrome`), in the order and the
 * stacking of styles.css.
 */
import Combine
import SwiftUI

#if os(iOS)
  import UIKit
#else
  import AppKit
#endif

extension Notification.Name {
  /** A text field outside the studio's own state (a layer's name) finished editing: the studio takes the keys back. */
  static let studioTakeFocus = Notification.Name("verbena.studioTakeFocus")
}

struct StudioView: View {
  let model: StudioModel
  /**
   * Draw the ⌘ shortcuts (undo, redo, zoom) as hidden keyboard-shortcut buttons. Pass false when the scene
   * attaches `StudioCommands`, which carries them in the menu bar instead (so a key never fires twice).
   */
  var keyboardShortcuts = true

  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.displayScale) private var displayScale
  @FocusState private var focused: Bool
  @State private var keyboardH: CGFloat = 0
  /** The studio's height in the window, to tell how much of it the keyboard covers. */
  @State private var screenH: CGFloat = 0

  var body: some View {
    // The outer reader keeps the safe area so its insets are real (the web's env(safe-area-inset-*));
    // the inner one fills the whole screen, as the chrome positions itself with those insets.
    GeometryReader { outer in
      let safe = outer.safeAreaInsets
      GeometryReader { geo in
        let L = StudioLayout(size: geo.size, safe: safe, keyboard: keyboardH)
        chrome(L)
          .frame(width: geo.size.width, height: geo.size.height)
          .coordinateSpace(.named(STUDIO_SPACE))
          .environment(\.studioLayout, L)
          .environment(\.dockRect, model.dockRect)
          .onChange(of: L.phone, initial: true) { _, phone in model.isPhone = phone }
      }
      .ignoresSafeArea()
    }
    .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { screenH = $0 }
    .background(Color(hex: "#0b0b0b"))
    .environment(\.colorScheme, .dark)
    .focusable()
    .focused($focused)
    .focusEffectDisabled()
    .onKeyPress(phases: [.down, .repeat, .up]) { model.handleKey($0) }
    .background { if keyboardShortcuts { shortcutButtons } }
    .focusedSceneValue(\.studioModel, model)
    .onAppear {
      focused = true
      ToolArtStore.shared.dpr = min(3, Double(displayScale))
      #if os(iOS)
        // Keep the screen awake while painting.
        UIApplication.shared.isIdleTimerDisabled = true
      #endif
    }
    .onDisappear {
      #if os(iOS)
        UIApplication.shared.isIdleTimerDisabled = false
      #endif
    }
    .onChange(of: displayScale) { _, s in ToolArtStore.shared.dpr = min(3, Double(s)) }
    // Save when backgrounded; a lost focus ends a space-pan.
    .onChange(of: scenePhase) { _, phase in if phase != .active { model.backgrounded() } }
    // The studio takes the keys back when a panel with a text field closes.
    .onChange(of: model.editing) { _, v in if v == nil { focused = true } }
    .onChange(of: model.menuOpen) { _, v in if !v { focused = true } }
    // A key-up that goes elsewhere (focus moved while Space was held) must not leave the canvas grabbed.
    .onChange(of: focused) { _, f in if !f { model.setPanMode(false) } }
    .onReceive(NotificationCenter.default.publisher(for: .studioTakeFocus)) { _ in focused = true }
    #if os(iOS)
      .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) { n in
        guard let end = n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        keyboardH = max(0, screenH - end.minY)
      }
      .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
        keyboardH = 0
      }
    #endif
  }

  @ViewBuilder private func chrome(_ L: StudioLayout) -> some View {
    let m = model
    let brush = m.brush
    let preset = m.preset
    let palette = m.palette
    let inspector = m.inspector

    ZStack {
      PaintCanvas(engine: m.engine, capture: m.capture) { w, h, pw, ph, dpr in
        m.surfaceResized(w, h, pw, ph, dpr)
      }
      .ignoresSafeArea()
      .accessibilityLabel("Painting canvas")

      TopBar(
        title: m.title,
        strokes: m.strokes,
        canUndo: m.canUndo,
        canRedo: m.canRedo,
        menuOpen: m.menuOpen,
        onUndo: { m.undo() },
        onRedo: { m.redo() },
        onFit: { m.fitSmooth() },
        onExport: { m.onExport() },
        onDry: { m.onDry() },
        onMenu: { m.onMenu() },
        onNew: { m.onNewButton() },
        lightOpen: inspector == .light,
        onLight: { m.onLight() },
        onGallery: m.onShowGallery)
        .ignoresSafeArea()

      if m.menuOpen {
        Menu(
          engine: m.engine,
          persistence: m.persistence,
          fingerPaints: m.fingerPaints,
          setFingerPaints: { m.setFingerPaints($0) },
          mousePressure: m.mousePressure,
          setMousePressure: { m.setMousePressure($0) },
          onGestures: {
            m.menuOpen = false
            m.hint = true
          },
          onNew: { m.onNew($0) },
          onRename: { m.engine.setTitle($0) },
          onClose: { m.menuOpen = false },
          startNew: m.menuNew,
          onShowGallery: {
            m.menuOpen = false
            m.onShowGallery?()
          })
          .id(m.menuNew ? "new" : "root")
          .ignoresSafeArea()
          .zIndex(20)
      }

      Rail(brush: brush, preset: preset, setBrush: { m.setBrush($0) }, zoom: m.zoom)
        .ignoresSafeArea()

      if inspector == .brush {
        ToolBox(
          brushId: brush.brushId,
          hex: m.loadedHex,
          onPick: { m.pickTool($0) },
          onClose: { if m.inspector == .brush { m.inspector = nil } })
          .ignoresSafeArea()
          .zIndex(18)
      }

      Dock(
        brush: brush,
        preset: preset,
        palette: palette,
        loadedHex: m.loadedHex,
        active: inspector,
        mix: m.mix,
        onPick: { m.onPick($0) },
        onColour: { m.pickColour($0, $1) },
        onEdit: { m.onEdit($0) },
        onMix: { m.onMix() },
        // The tones stand where the dock's own panels open: they make way rather than cover them.
        hideTones: m.sideOpen || inspector == .brush || inspector == .palettes || m.editing != nil,
        onRect: { r in if m.dockRect != r { m.dockRect = r } })
        .ignoresSafeArea()
        .zIndex(19)

      if let editing = m.editing, editing < palette.pigments.count {
        ColourPicker(
          value: pigmentHex(palette.pigments[editing]),
          original: pigmentHex(paletteById(palette.id).pigments[editing]),
          onChange: { m.setSlotColour(editing, $0) },
          onReset: { m.setSlotColour(editing, nil) },
          // A drag-dismiss closes ~0.2 s later: only if this slot's picker is still the one open.
          onClose: { if m.editing == editing { m.editing = nil } })
          .id("\(palette.id)-\(editing)")
          .ignoresSafeArea()
          .zIndex(20)
      }

      if inspector == .palettes {
        PaletteBox(
          palette: palette,
          palettes: m.palettes,
          onPick: { m.setPalette($0) },
          onClose: { if m.inspector == .palettes { m.inspector = nil } })
          .ignoresSafeArea()
          .zIndex(18)
      }

      if let kind = inspector, kind != .brush, kind != .palettes {
        Inspector(
          kind: kind,
          brush: brush,
          setBrush: { m.setBrush($0) },
          onMix: { m.mix = true },
          engine: m.engine,
          onClose: { if m.inspector == kind { m.inspector = nil } })
          .id(kind)
          .ignoresSafeArea()
          .zIndex(20)
      }

      SidePanel(
        engine: m.engine,
        open: m.sideOpen,
        onOpenChange: { m.onSideOpenChange($0) })
        .ignoresSafeArea()
        .zIndex(20)

      if m.hint {
        GestureHint(fingerPaints: m.fingerPaints, onDismiss: { m.dismissHint() })
          .ignoresSafeArea()
          .zIndex(25)
      }

      BrushCursor(state: m.cursor)
        .ignoresSafeArea()

      if m.diagOpen {
        StudioSheet(placement: .diag, onClose: { m.diagOpen = false }) {
          EmptyView()
        } content: {
          Diagnostics(engine: m.engine, onClose: { m.diagOpen = false })
        }
        .ignoresSafeArea()
        .zIndex(20)
      }

      if let toast = m.toast {
        Toast(text: toast)
          .ignoresSafeArea()
          .zIndex(30)
      }
    }
  }

  /** ⌘Z, ⇧⌘Z, ⌘+, ⌘−, ⌘0: the canvas's, never the page's. */
  private var shortcutButtons: some View {
    ZStack {
      Button("Undo") { model.undo() }.keyboardShortcut("z", modifiers: .command)
      Button("Redo") { model.redo() }.keyboardShortcut("z", modifiers: [.command, .shift])
      Button("Zoom In") { model.zoomIn() }.keyboardShortcut("=", modifiers: .command)
      Button("Zoom In") { model.zoomIn() }.keyboardShortcut("+", modifiers: .command)
      Button("Zoom Out") { model.zoomOut() }.keyboardShortcut("-", modifiers: .command)
      Button("Fit") { model.fitSmooth() }.keyboardShortcut("0", modifiers: .command)
    }
    .buttonStyle(.plain)
    .opacity(0)
    .frame(width: 0, height: 0)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

/** `.toast`: a white pill under the top bar. */
private struct Toast: View {
  var text: String
  @Environment(\.studioLayout) private var L

  var body: some View {
    Text(text)
      .font(Theme.font(14))
      .tracking(Theme.tracking(14, em: -0.006))
      .foregroundStyle(.black)
      .lineLimit(1)
      .fixedSize()
      .padding(.vertical, 11)
      .padding(.horizontal, 18)
      .background(Capsule().fill(.white))
      .shadow(color: .black.opacity(0.42), radius: 24, y: 18)
      .shadow(color: .black.opacity(0.25), radius: 3, y: 2)
      .cssAppear(.drop, Theme.springCurve(Theme.tSlow))
      .allowsHitTesting(false)
      .accessibilityAddTraits(.updatesFrequently)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
      .padding(.top, L.sat + L.gap + 6)
  }
}

// MARK: - Menu-bar commands (Mac, and the iPadOS menu bar)

struct StudioModelFocusedKey: FocusedValueKey {
  typealias Value = StudioModel
}

extension FocusedValues {
  var studioModel: StudioModel? {
    get { self[StudioModelFocusedKey.self] }
    set { self[StudioModelFocusedKey.self] = newValue }
  }
}

/**
 * Every shortcut Studio.tsx handles, as menu commands: attach with `.commands { StudioCommands() }` and give
 * the studio `keyboardShortcuts: false`.
 */
struct StudioCommands: Commands {
  @FocusedValue(\.studioModel) private var model

  /** A text field has the keyboard (the field editor on the Mac; UIKit's text fields handle ⌘Z themselves). */
  private var textEditing: Bool {
    #if os(macOS)
      return NSApp.keyWindow?.firstResponder is NSTextView
    #else
      return false
    #endif
  }

  /** Sends undo / redo to the text being edited; false when no text field has the keyboard. */
  private func textUndo(redo: Bool) -> Bool {
    #if os(macOS)
      guard let field = NSApp.keyWindow?.firstResponder as? NSTextView, let um = field.undoManager else { return false }
      if redo { um.redo() } else { um.undo() }
      return true
    #else
      return false
    #endif
  }

  var body: some Commands {
    CommandGroup(replacing: .undoRedo) {
      // While a text field is being edited, ⌘Z / ⇧⌘Z undo the typing (as Studio.tsx leaves inputs alone);
      // otherwise the painting's history.
      Button("Undo") { if !textUndo(redo: false) { model?.undo() } }
        .keyboardShortcut("z", modifiers: .command)
        .disabled(!(model?.canUndo ?? false) && !textEditing)
      Button("Redo") { if !textUndo(redo: true) { model?.redo() } }
        .keyboardShortcut("z", modifiers: [.command, .shift])
        .disabled(!(model?.canRedo ?? false) && !textEditing)
    }
    CommandMenu("Canvas") {
      Group {
      Button("Zoom In") { model?.zoomIn() }.keyboardShortcut("=", modifiers: .command)
      Button("Zoom Out") { model?.zoomOut() }.keyboardShortcut("-", modifiers: .command)
      Button("Fit to Screen") { model?.fitSmooth() }.keyboardShortcut("0", modifiers: .command)
      Button("Actual Pixels") { model?.actualPixels() }
      Divider()
      Button("Smaller Brush") { model?.smaller() }
      Button("Bigger Brush") { model?.bigger() }
      Divider()
      Button("Let the Paint Dry") { model?.onDry() }
      Button("Export PNG…") { model?.onExport() }
      }
      .disabled(model == nil)
    }
  }
}
