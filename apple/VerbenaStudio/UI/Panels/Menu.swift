/**
 * Menu.tsx + menu.css — the top-left menu: New, All works (the full-screen
 * gallery) and Rename, the input settings, help, and New painting with its
 * format. The web's developer tiles (Lab, Diagnostics) are not in the app.
 *
 * Note: inside this module `Menu` is this sheet, not SwiftUI's `Menu`
 * (write `SwiftUI.Menu` for that). Studio gives it `.id(menuNew)` as the web
 * gives it `key={menuNew ? 'new' : 'root'}`, so `startNew` restarts it.
 *
 * CSS order: the bundle puts menu.css before styles.css, so `.sheet header`,
 * `.sheet h3`, `.sheet .body`, `.sheet h4` and `.sheet.top-left`'s width win
 * over the `.menu-sheet` overrides of the same specificity. This port draws
 * what the browser draws.
 */
import SwiftUI

#if os(iOS)
  import UIKit
#else
  import AppKit
#endif

struct NewPaintingSpec {
  var title: String
  var width: Int
  var height: Int
  var substrate: SubstratePreset
}

/** A tile in the menu grid: icon over a short label, white when on. */
private struct Tile: View {
  var icon: IconName
  var label: String
  var on: Bool? = nil
  var onClick: () -> Void
  var testid: String? = nil
  var title: String? = nil
  @State private var hover = false

  var body: some View {
    let isOn = on == true
    Button(action: onClick) {
      VStack(spacing: 5) {
        Icon(icon, size: 22, lineWidth: 1.6)
          .foregroundStyle(isOn ? Color.black : Theme.text)
        Text(label)
          .font(Theme.font(11))
          .foregroundStyle(isOn ? Color.black : Theme.text2)
          .lineLimit(1)
          .truncationMode(.tail)
      }
      .padding(.horizontal, 2)
      .frame(maxWidth: .infinity)
      .frame(height: 64)
      .background(
        RoundedRectangle(cornerRadius: 16, style: .continuous)
          .fill(isOn ? Color.white : (hover ? Theme.fill2 : Theme.fill)))
      .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
    .buttonStyle(PressScale(scale: 0.94))
    .animation(.linear(duration: Theme.tFast), value: isOn)
    .animation(.linear(duration: Theme.tFast), value: hover)
    .onHover { hover = $0 }
    .accessibilityLabel(Text(title ?? label))
    .accessibilityAddTraits(isOn ? [.isSelected] : [])
    .accessibilityIdentifier(testid ?? "")
    .help(Text(title ?? label))
  }
}

/** `.segment button` (in `.menu-row`: 32 pt high, 12 pt type). */
private struct SegmentButton<Label: View>: View {
  var on: Bool
  var action: () -> Void
  @ViewBuilder var label: () -> Label

  var body: some View {
    Button(action: action) {
      label()
        .font(Theme.font(12))
        .foregroundStyle(on ? Color.black : Theme.text2)
        .frame(minHeight: 32)
        .background(Capsule().fill(on ? Color.white : Color.clear))
        .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .animation(.timingCurve(0.22, 1, 0.36, 1, duration: Theme.tMed), value: on)
    .accessibilityAddTraits(on ? [.isSelected] : [])
  }
}

private enum MenuView: Hashable { case root, new, rename }

struct Menu: View {
  let engine: Engine
  var persistence: Persistence?
  var fingerPaints: Bool
  var setFingerPaints: (Bool) -> Void
  var mousePressure: Double
  var setMousePressure: (Double) -> Void
  /** Show the touch gestures cheat sheet again. */
  var onGestures: () -> Void
  var onNew: (NewPaintingSpec) -> Void
  var onRename: (String) -> Void
  var onClose: () -> Void
  /** Open straight on the new painting form (the top bar's New button). */
  var startNew: Bool = false
  /** The gallery of every painting ("All works"). */
  var onShowGallery: () -> Void

  @State private var view: MenuView
  @State private var shortcutsOpen = false
  @State private var title: String
  @State private var size: Int
  @State private var format: String
  @State private var landscape: Bool
  @State private var substrate: SubstratePreset
  @Environment(\.studioLayout) private var L
  @FocusState private var titleFocused: Bool

  private let desktop = PANEL_DESKTOP
  private let touch = PANEL_TOUCH

  init(
    engine: Engine, persistence: Persistence?, fingerPaints: Bool, setFingerPaints: @escaping (Bool) -> Void,
    mousePressure: Double, setMousePressure: @escaping (Double) -> Void,
    onGestures: @escaping () -> Void, onNew: @escaping (NewPaintingSpec) -> Void,
    onRename: @escaping (String) -> Void, onClose: @escaping () -> Void, startNew: Bool = false,
    onShowGallery: @escaping () -> Void
  ) {
    self.engine = engine
    self.persistence = persistence
    self.fingerPaints = fingerPaints
    self.setFingerPaints = setFingerPaints
    self.mousePressure = mousePressure
    self.setMousePressure = setMousePressure
    self.onGestures = onGestures
    self.onNew = onNew
    self.onRename = onRename
    self.onClose = onClose
    self.startNew = startNew
    self.onShowGallery = onShowGallery

    let spec = engine.doc.canvas
    let sizes = Menu.sizes(engine)
    let long0 = Double(max(spec.width, spec.height))
    let short0 = Double(min(spec.width, spec.height))
    _view = State(initialValue: startNew ? .new : .root)
    _title = State(initialValue: startNew ? String(localized: "Untitled Painting") : engine.doc.title)
    _size = State(initialValue: sizes.contains(Int(long0)) ? Int(long0) : 2048)
    _format = State(
      initialValue: FORMATS.reduce(FORMATS[0]) { best, f in
        abs(f.ratio - short0 / long0) < abs(best.ratio - short0 / long0) ? f : best
      }.id)
    _landscape = State(initialValue: spec.width > spec.height)
    _substrate = State(initialValue: spec.substratePreset)
  }

  private static func sizes(_ engine: Engine) -> [Int] {
    let bigCanvas = engine.caps.limits.maxTextureDimension2D >= 4096 && PANEL_DESKTOP
    return [1024, 1536, 2048] + (bigCanvas ? [3072] : [])
  }

  var body: some View {
    SheetGestures(placement: .topLeft, onClose: onClose) {
      Group {
        switch view {
        case .new: newView
        case .rename: renameView
        case .root: rootView
        }
      }
    }
  }

  /* ------------------------------------------------------------ header */

  /** `.sheet header`. */
  private func header<Leading: View>(
    @ViewBuilder leading: () -> Leading, title: String, hint: String? = nil
  ) -> some View {
    HStack(spacing: 12) {
      leading()
      VStack(alignment: .leading, spacing: 3) {
        Text(title)
          .font(Theme.font(19))
          .tracking(Theme.tracking(19, em: -0.02))
          .foregroundStyle(Theme.text)
          .lineLimit(1)
        if let hint {
          Text(hint)
            .font(Theme.font(13))
            .foregroundStyle(Theme.text2)
            .lineSpacing(13 * 0.35 / 2)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      RoundIconButton(icon: .close, label: String(localized: "Close"), action: onClose)
    }
    .padding(EdgeInsets(top: 18, leading: 22, bottom: 10, trailing: 14))
    .sheetDragHandle()
  }

  /* ------------------------------------------------------------ new */

  @ViewBuilder private var newView: some View {
    let spec = engine.doc.canvas
    let ratio = FORMATS.first { $0.id == format }?.ratio ?? 1
    let short = Int((Double(size) * ratio / 8).rounded()) * 8
    let w = landscape ? size : short
    let h = landscape ? short : size
    let cm = { (px: Int) in String(format: "%.0f", Double(px) * spec.pxPitchUm / 10000) }
    VStack(spacing: 0) {
      header(
        leading: {
          RoundIconButton(icon: .back, label: String(localized: "Back")) { view = .root }
        }, title: String(localized: "New painting"))
      SheetScrollBody {
        VStack(alignment: .leading, spacing: 0) {
          // .menu-input
          TextField(
            String(localized: "Title"), text: $title,
            prompt: Text("Untitled Painting").foregroundStyle(Color(hex: "#757575"))
          )
          .textFieldStyle(.plain)
          .autocorrectionDisabled()
          .font(.system(size: 16))
          .foregroundStyle(Theme.text)
          .focused($titleFocused)
          .padding(.horizontal, 14)
          .frame(height: 40)
          .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.fill)
              .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                  .strokeBorder(Color.white.opacity(titleFocused ? 0.4 : 0), lineWidth: 2)))
          .onChange(of: title) { _, v in if v.count > 80 { title = String(v.prefix(80)) } }
          .accessibilityLabel(Text("Title"))

          // .menu-formats
          LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 5), count: 6), spacing: 5) {
            ForEach(FORMATS) { f in
              FormatButton(f: f, landscape: landscape, on: format == f.id) { format = f.id }
            }
          }
          .padding(.top, 8)
          .accessibilityElement(children: .contain)
          .accessibilityLabel(Text("Aspect ratio"))

          // .menu-row: orientation and size.
          HStack(spacing: 6) {
            HStack(spacing: 2) {
              SegmentButton(on: !landscape, action: { landscape = false }) {
                Icon(.portrait, size: 18, lineWidth: 1.6).padding(.horizontal, 9)
              }
              .accessibilityLabel(Text("Portrait"))
              .help(Text("Portrait"))
              SegmentButton(on: landscape, action: { landscape = true }) {
                Icon(.landscape, size: 18, lineWidth: 1.6).padding(.horizontal, 9)
              }
              .accessibilityLabel(Text("Landscape"))
              .accessibilityIdentifier("landscape")
              .help(Text("Landscape"))
            }
            .padding(3)
            .background(Capsule().fill(Theme.fill))
            .accessibilityElement(children: .contain)
            .accessibilityLabel(Text("Orientation"))

            HStack(spacing: 2) {
              ForEach(Menu.sizes(engine), id: \.self) { s in
                SegmentButton(on: size == s, action: { size = s }) {
                  Text(verbatim: "\(s)")
                    .padding(.horizontal, 4)
                    .frame(maxWidth: .infinity)
                }
              }
            }
            .padding(3)
            .frame(maxWidth: .infinity)
            .background(Capsule().fill(Theme.fill))
            .accessibilityElement(children: .contain)
            .accessibilityLabel(Text("Size"))
          }
          .padding(.top, 8)

          // .menu-surfaces: every ground, scrolling sideways.
          ScrollView(.horizontal) {
            HStack(spacing: 5) {
              ForEach(SUBSTRATE_ORDER, id: \.self) { id in
                Button {
                  substrate = id
                } label: {
                  Text(SUBSTRATE_NAMES[id] ?? id.rawValue)
                    .font(Theme.font(12))
                    .foregroundStyle(substrate == id ? Color.black : Theme.text2)
                    .padding(.horizontal, 12)
                    .frame(height: 32)
                    .background(Capsule().fill(substrate == id ? Color.white : Theme.fill))
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(substrate == id ? [.isSelected] : [])
              }
            }
            .padding(.horizontal, 22)
          }
          .scrollIndicators(.hidden)
          // Runs to the sheet's edges, the first chip lined up with the body, softened where it scrolls on.
          .scrollEdgeFade()
          .padding(.horizontal, -22)
          .padding(.top, 8)
          .accessibilityLabel(Text("Surface"))

          // .menu-create
          HStack(spacing: 10) {
            Text(verbatim: "\(w) × \(h) px · \(cm(w)) × \(cm(h)) cm")
              .font(Theme.font(12, weight: .regular))
              .foregroundStyle(Theme.text2)
            Spacer(minLength: 0)
            LabelButton(title: String(localized: "Create"), primary: true) {
              let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
              onNew(
                NewPaintingSpec(
                  title: t.isEmpty ? String(localized: "Untitled Painting") : t, width: w, height: h,
                  substrate: substrate))
            }
            .accessibilityIdentifier("create-painting")
          }
          .padding(.top, 12)
        }
      }
    }
    .accessibilityIdentifier("menu-new")
  }

  /* ------------------------------------------------------------ rename */

  @ViewBuilder private var renameView: some View {
    VStack(spacing: 0) {
      // Like New painting: a way back to the menu beside the title.
      header(
        leading: {
          RoundIconButton(icon: .back, label: String(localized: "Back")) { view = .root }
        }, title: String(localized: "Rename"), hint: engine.doc.title)
      SheetScrollBody {
        VStack(alignment: .leading, spacing: 0) {
          // .field
          VStack(alignment: .leading, spacing: 8) {
            Text("Title")
              .font(Theme.font(13))
              .foregroundStyle(Theme.text2)
            TextField(String(localized: "Title"), text: $title)
              .textFieldStyle(.plain)
              .autocorrectionDisabled()
              .font(.system(size: 16))
              .foregroundStyle(Theme.text)
              .focused($titleFocused)
              .padding(.horizontal, 16)
              .frame(height: 48)
              .background(
                RoundedRectangle(cornerRadius: Theme.rTile, style: .continuous).fill(Theme.fill)
                  .overlay(
                    RoundedRectangle(cornerRadius: Theme.rTile, style: .continuous)
                      .strokeBorder(Color.white.opacity(titleFocused ? 0.4 : 0), lineWidth: 2)))
              .onChange(of: title) { _, v in if v.count > 80 { title = String(v.prefix(80)) } }
              .onSubmit {
                onRename(title)
                view = .root
              }
              .onAppear { titleFocused = true }
          }
          .padding(.top, 14)

          // .actions
          HStack(spacing: 8) {
            Spacer(minLength: 0)
            LabelButton(title: String(localized: "Cancel")) { view = .root }
            LabelButton(title: String(localized: "Save"), primary: true) {
              onRename(title)
              view = .root
            }
          }
          .padding(.top, 18)
        }
      }
    }
    .accessibilityIdentifier("menu-rename")
  }

  /* ------------------------------------------------------------ root */

  @ViewBuilder private var rootView: some View {
    VStack(spacing: 0) {
      header(
        leading: {
          Icon(.mark, size: 20)
            .foregroundStyle(Theme.text)
            .frame(width: 24, height: 24)
        }, title: String(localized: "Verbena Studio"))
      SheetScrollBody {
        VStack(alignment: .leading, spacing: 0) {
          tiles

          // Settings that change how the painting responds: finger painting where the
          // Apple Pencil paints (iPad), the pointer's pressure where a mouse does (Mac).
          if (touch && !L.phone) || desktop {
            SheetHeading(text: String(localized: "Input"))
              .padding(.top, 18)
              .padding(.bottom, 8)
            if touch && !L.phone {
              MenuRow(
                icon: .finger, title: String(localized: "Paint with finger"),
                hint: String(localized: "Off: only Apple Pencil paints, fingers move the canvas")
              ) {
                MenuSwitch(on: fingerPaints) { setFingerPaints(!fingerPaints) }
              }
            }
            if desktop {
              HStack(spacing: 10) {
                Text("Pressure")
                  .font(Theme.font(13))
                  .foregroundStyle(Theme.text)
                RangeTrack(
                  value: mousePressure, min: 0.3, max: 1, step: 0.05, onChange: setMousePressure)
                Text(verbatim: "\(Int((mousePressure * 100).rounded()))%")
                  .font(Theme.font(12, weight: .regular))
                  .foregroundStyle(Theme.text2)
                  .monospacedDigit()
                  .frame(minWidth: 32, alignment: .trailing)
              }
              .padding(.horizontal, 14)
              .frame(height: 44)
              .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.fill))
              .help(Text("Mouse / trackpad pressure"))
            }
          }

          SheetHeading(text: String(localized: "Help"))
            .padding(.top, 18)
            .padding(.bottom, 8)
          if touch {
            MenuRow(icon: .gestures, title: String(localized: "Gestures"), action: onGestures) {
              Chevron()
            }
            .accessibilityIdentifier("menu-gestures")
          }
          if desktop {
            MenuRow(
              icon: .info, title: String(localized: "Keyboard shortcuts"), action: { shortcutsOpen.toggle() }
            ) {
              Chevron().rotationEffect(.degrees(shortcutsOpen ? 90 : 0))
            }
            if shortcutsOpen {
              shortcuts
                .padding(.top, 8)
                .transition(.opacity)
            }
          }

          Text(verbatim: "Verbena Studio \(Menu.version)")
            .font(Theme.font(12, weight: .regular))
            .foregroundStyle(Theme.text3)
            .frame(maxWidth: .infinity)
            .padding(.top, 20)
            .padding(.bottom, 4)
        }
        .animation(Theme.springCurve(Theme.tMed), value: shortcutsOpen)
      }
    }
    .accessibilityIdentifier("menu")
  }

  private static var version: String {
    Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
  }

  /** New, every painting (a full screen), and the open painting's name. */
  private var tiles: some View {
    HStack(spacing: 6) {
      Tile(
        icon: .newCanvas, label: String(localized: "New"),
        onClick: {
          title = String(localized: "Untitled Painting")
          view = .new
        }, testid: "menu-new-painting", title: String(localized: "New painting"))
      Tile(
        icon: .works, label: String(localized: "All works"), onClick: onShowGallery,
        testid: "menu-all-works", title: String(localized: "All works"))
      Tile(
        icon: .rename, label: String(localized: "Rename"),
        onClick: {
          title = engine.doc.title
          view = .rename
        })
    }
  }

  private static let SHORTCUTS: [(String, String)] = [
    ("⌘Z / ⇧⌘Z", String(localized: "undo / redo")),
    ("[ / ]", String(localized: "brush size")),
    ("F", String(localized: "fit canvas")),
    (String(localized: "scroll · space drag"), String(localized: "pan")),
    (String(localized: "pinch · ⌘scroll · ⌘+ / ⌘−"), String(localized: "zoom")),
    ("⇧0 / ⇧1", String(localized: "100% / fit")),
    (String(localized: "⌥scroll"), String(localized: "rotate")),
    (String(localized: "⌥drag · middle drag"), String(localized: "pan")),
  ]

  /** `.keys`: two columns, the keys in mono. */
  private var shortcuts: some View {
    Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
      ForEach(Menu.SHORTCUTS.indices, id: \.self) { i in
        GridRow {
          Text(verbatim: Menu.SHORTCUTS[i].0)
            .font(Theme.mono(13))
            .foregroundStyle(Theme.text)
          Text(verbatim: Menu.SHORTCUTS[i].1)
            .font(Theme.font(13, weight: .regular))
            .foregroundStyle(Theme.text2)
        }
      }
    }
    .padding(.vertical, 4)
    .padding(.horizontal, 6)
  }
}

/** `.menu-formats button`: the shape of the format over its name. */
private struct FormatButton: View {
  var f: CanvasFormat
  var landscape: Bool
  var on: Bool
  var action: () -> Void

  var body: some View {
    let fw = landscape ? 30 : 30 * f.ratio
    let fh = landscape ? 30 * f.ratio : 30
    Button(action: action) {
      VStack(spacing: 6) {
        Spacer(minLength: 0)
        RoundedRectangle(cornerRadius: 3, style: .continuous)
          .strokeBorder(lineWidth: 1.5)
          .frame(width: fw, height: fh)
          .animation(.timingCurve(0.24, 1.34, 0.38, 1, duration: Theme.tMed), value: landscape)
        Text(verbatim: f.id == "A" ? "A4" : f.id)
          .font(Theme.font(11))
      }
      .foregroundStyle(on ? Color.black : Theme.text2)
      .padding(EdgeInsets(top: 8, leading: 2, bottom: 7, trailing: 2))
      .frame(maxWidth: .infinity)
      .frame(height: 64)
      .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(on ? Color.white : Theme.fill))
      .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
    .buttonStyle(PressScale(scale: 0.94))
    .animation(.linear(duration: Theme.tFast), value: on)
    .accessibilityLabel(Text(f.name))
    .accessibilityAddTraits(on ? [.isSelected] : [])
    .accessibilityIdentifier("format-\(f.id)")
    .help(Text(f.name))
  }
}

/** A settings row: icon, title (and a line of hint), and what it controls on the right. */
private struct MenuRow<Trailing: View>: View {
  var icon: IconName
  var title: String
  var hint: String? = nil
  var action: (() -> Void)? = nil
  @ViewBuilder var trailing: () -> Trailing
  @State private var hover = false

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
    let row = HStack(spacing: 12) {
      Icon(icon, size: 20, lineWidth: 1.6)
        .foregroundStyle(Theme.text)
        .frame(width: 22)
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
          .font(Theme.font(14))
          .tracking(Theme.tracking(14, em: -0.006))
          .foregroundStyle(Theme.text)
        if let hint {
          Text(hint)
            .font(Theme.font(12, weight: .regular))
            .foregroundStyle(Theme.text2)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      trailing()
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 10)
    .frame(minHeight: 48)
    .background(shape.fill(action != nil && hover ? Theme.fill2 : Theme.fill))
    .contentShape(shape)

    Group {
      if let action {
        Button(action: action) { row }
          .buttonStyle(PressScale(scale: 0.98))
          .onHover { hover = $0 }
          .animation(.linear(duration: Theme.tFast), value: hover)
      } else {
        row.accessibilityElement(children: .combine)
      }
    }
    .padding(.bottom, 6)
  }
}

private struct Chevron: View {
  var body: some View {
    Icon(.back, size: 16, lineWidth: 1.6)
      .rotationEffect(.degrees(180))
      .foregroundStyle(Theme.text2)
  }
}

/** A white-on switch in the studio's style. */
private struct MenuSwitch: View {
  var on: Bool
  var action: () -> Void

  var body: some View {
    Button(action: action) {
      Capsule()
        .fill(on ? Color.white : Theme.fill2)
        .frame(width: 46, height: 28)
        .overlay(alignment: on ? .trailing : .leading) {
          Circle()
            .fill(on ? Color.black : Theme.text)
            .frame(width: 22, height: 22)
            .padding(3)
        }
        .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .animation(Theme.springCurve(Theme.tMed), value: on)
    .accessibilityAddTraits(.isToggle)
    .accessibilityValue(Text(on ? "On" : "Off"))
  }
}
