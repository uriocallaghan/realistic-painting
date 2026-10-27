/**
 * Menu.tsx + menu.css — the top-left menu: icon tiles, a strip of paintings,
 * and New painting with its format.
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
  var lab: Bool
  var toggleLab: () -> Void
  var mousePressure: Double
  var setMousePressure: (Double) -> Void
  var onDiagnostics: () -> Void
  /** Show the touch gestures cheat sheet again. */
  var onGestures: () -> Void
  var onNew: (NewPaintingSpec) -> Void
  var onOpen: (String) -> Void
  var onDelete: (String) async -> Void
  var onRename: (String) -> Void
  var onClose: () -> Void
  /** Open straight on the new painting form (the top bar's New button). */
  var startNew: Bool = false
  /** The gallery of every painting ("All works"). */
  var onShowGallery: () -> Void

  @State private var docs: [DocumentSummary] = []
  @State private var view: MenuView
  @State private var info = false
  @State private var title: String
  @State private var size: Int
  @State private var format: String
  @State private var landscape: Bool
  @State private var substrate: SubstratePreset
  @State private var confirmDelete: String? = nil
  @State private var storage: (usage: Double, quota: Double)? = nil
  @FocusState private var titleFocused: Bool

  private let desktop = PANEL_DESKTOP
  private let touch = PANEL_TOUCH

  init(
    engine: Engine, persistence: Persistence?, fingerPaints: Bool, setFingerPaints: @escaping (Bool) -> Void,
    lab: Bool, toggleLab: @escaping () -> Void, mousePressure: Double,
    setMousePressure: @escaping (Double) -> Void, onDiagnostics: @escaping () -> Void,
    onGestures: @escaping () -> Void, onNew: @escaping (NewPaintingSpec) -> Void,
    onOpen: @escaping (String) -> Void, onDelete: @escaping (String) async -> Void,
    onRename: @escaping (String) -> Void, onClose: @escaping () -> Void, startNew: Bool = false,
    onShowGallery: @escaping () -> Void
  ) {
    self.engine = engine
    self.persistence = persistence
    self.fingerPaints = fingerPaints
    self.setFingerPaints = setFingerPaints
    self.lab = lab
    self.toggleLab = toggleLab
    self.mousePressure = mousePressure
    self.setMousePressure = setMousePressure
    self.onDiagnostics = onDiagnostics
    self.onGestures = onGestures
    self.onNew = onNew
    self.onOpen = onOpen
    self.onDelete = onDelete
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
    .task(id: view) {
      docs = await engine.listDocuments()
      storage = await Menu.estimateStorage()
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
            .padding(.horizontal, 12)
          }
          .scrollIndicators(.hidden)
          .padding(.horizontal, -12)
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
      header(leading: { EmptyView() }, title: String(localized: "Rename"), hint: engine.doc.title)
      SheetScrollBody {
        VStack(alignment: .leading, spacing: 0) {
          // .field
          VStack(alignment: .leading, spacing: 8) {
            Text("Title")
              .font(Theme.font(13))
              .foregroundStyle(Theme.text2)
            TextField(String(localized: "Title"), text: $title)
              .textFieldStyle(.plain)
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

          if desktop {
            // .menu-pressure
            HStack(spacing: 10) {
              Text("Pressure")
              RangeTrack(
                value: mousePressure, min: 0.3, max: 1, step: 0.05, onChange: setMousePressure)
              Text(verbatim: "\(Int((mousePressure * 100).rounded()))%")
                .monospacedDigit()
                .frame(minWidth: 32, alignment: .trailing)
            }
            .font(Theme.font(12, weight: .regular))
            .foregroundStyle(Theme.text2)
            .padding(.horizontal, 12)
            .frame(height: 40)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.fill))
            .padding(.top, 8)
            .help(Text("Mouse / trackpad pressure"))
          }

          SheetHeading(text: String(localized: "Paintings"))
            .padding(.top, 18)
            .padding(.bottom, 8)
          allWorksRow
          if !docs.isEmpty {
            docStrip
              .padding(.top, 6)
          }

          if info {
            if desktop {
              SheetHeading(text: String(localized: "Shortcuts"))
                .padding(.top, 18)
                .padding(.bottom, 8)
              shortcuts
            }
            SheetHeading(text: String(localized: "About"))
              .padding(.top, 18)
              .padding(.bottom, 8)
            about
          }
        }
      }
    }
    .accessibilityIdentifier("menu")
  }

  private var tiles: some View {
    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 4), spacing: 6) {
      Tile(
        icon: .newCanvas, label: String(localized: "New"),
        onClick: {
          title = String(localized: "Untitled Painting")
          view = .new
        }, testid: "menu-new-painting", title: String(localized: "New painting"))
      Tile(
        icon: .rename, label: String(localized: "Rename"),
        onClick: {
          title = engine.doc.title
          view = .rename
        })
      Tile(
        icon: .finger, label: String(localized: "Finger"), on: fingerPaints,
        onClick: { setFingerPaints(!fingerPaints) }, title: String(localized: "Finger painting"))
      Tile(
        icon: .lab, label: String(localized: "Lab"), on: lab, onClick: toggleLab, testid: "lab-toggle",
        title: String(localized: "Physical Paint Lab"))
      if touch {
        Tile(
          icon: .gestures, label: String(localized: "Gestures"), onClick: onGestures,
          testid: "menu-gestures")
      }
      Tile(
        icon: .pulse, label: String(localized: "Diagnostics"), onClick: onDiagnostics,
        testid: "menu-diagnostics")
      Tile(icon: .info, label: String(localized: "About"), on: info, onClick: { info.toggle() })
    }
  }

  /** "All works": opens the gallery of every painting. */
  private var allWorksRow: some View {
    AllWorksRow(count: docs.count, action: onShowGallery)
  }

  /** `.menu-docs`: a strip of cards that scrolls sideways. */
  private var docStrip: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 6) {
        ForEach(docs) { d in
          DocCard(
            d: d, current: d.id == engine.doc.id, confirming: confirmDelete == d.id,
            onOpen: { onOpen(d.id) },
            onAskDelete: { confirmDelete = d.id },
            onDelete: {
              confirmDelete = nil
              Task {
                await onDelete(d.id)
                docs = await engine.listDocuments()
              }
            })
        }
      }
      .padding(.horizontal, 12)
      .scrollTargetLayout()
    }
    .scrollIndicators(.hidden)
    .scrollTargetBehavior(.viewAligned(limitBehavior: .never))
    .padding(.horizontal, -12)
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
    (String(localized: "⌥click"), String(localized: "probe (Lab)")),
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

  private var about: some View {
    let a = engine.caps.adapter
    let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
    return VStack(alignment: .leading, spacing: 3) {
      Text(verbatim: "Verbena Studio \(version)")
        .font(Theme.font(14, weight: .regular))
        .foregroundStyle(Theme.text)
      Group {
        Text(verbatim: "\(a.vendor.isEmpty ? "gpu" : a.vendor) \(a.architecture) · \(engine.pigmentModel.label)")
        Text("Physical oil paint simulation · Metal")
        if let s = storage, s.quota > 0 {
          Text(
            "Local storage \(String(format: "%.0f", s.usage / 1048576)) MB of \(String(format: "%.0f", s.quota / 1048576)) MB"
          )
        }
      }
      .font(Theme.font(12, weight: .regular))
      .foregroundStyle(Theme.text2)
    }
    .padding(.vertical, 4)
    .padding(.horizontal, 6)
  }

  /**
   * `navigator.storage.estimate()`: what the app keeps on disk (Application
   * Support), out of that plus what the volume still has room for.
   */
  private static func estimateStorage() async -> (usage: Double, quota: Double)? {
    await Task.detached(priority: .utility) { () -> (usage: Double, quota: Double)? in
      let fm = FileManager.default
      guard let dir = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
      var usage = 0.0
      if let e = fm.enumerator(at: dir, includingPropertiesForKeys: [.totalFileAllocatedSizeKey]) {
        for case let url as URL in e {
          let v = try? url.resourceValues(forKeys: [.totalFileAllocatedSizeKey])
          usage += Double(v?.totalFileAllocatedSize ?? 0)
        }
      }
      let free = (try? URL(fileURLWithPath: NSHomeDirectory())
        .resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        .volumeAvailableCapacityForImportantUsage).flatMap { $0 }
      return (usage, usage + Double(free ?? 0))
    }.value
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

/** The "All works" row above the strip (not on the web: the native gallery). */
private struct AllWorksRow: View {
  var count: Int
  var action: () -> Void
  @State private var hover = false

  var body: some View {
    Button(action: action) {
      HStack(spacing: 10) {
        Text("All works")
          .font(Theme.font(13))
          .foregroundStyle(Theme.text)
        Spacer(minLength: 0)
        if count > 0 {
          Text(verbatim: "\(count)")
            .font(Theme.font(12, weight: .regular))
            .monospacedDigit()
            .foregroundStyle(Theme.text2)
        }
        Icon(.back, size: 16, lineWidth: 1.6)
          .rotationEffect(.degrees(180))
          .foregroundStyle(Theme.text2)
      }
      .padding(.horizontal, 14)
      .frame(height: 44)
      .background(
        RoundedRectangle(cornerRadius: 14, style: .continuous).fill(hover ? Theme.fill2 : Theme.fill))
      .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
    .buttonStyle(PressScale(scale: 0.98))
    .onHover { hover = $0 }
    .animation(.linear(duration: Theme.tFast), value: hover)
    .accessibilityIdentifier("menu-all-works")
  }
}

/** `.menu-doc`: a painting card with its delete button. */
private struct DocCard: View {
  var d: DocumentSummary
  var current: Bool
  var confirming: Bool
  var onOpen: () -> Void
  var onAskDelete: () -> Void
  var onDelete: () -> Void

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
    ZStack(alignment: .topTrailing) {
      Button {
        if !current { onOpen() }
      } label: {
        VStack(alignment: .leading, spacing: 2) {
          Spacer(minLength: 0)
          Text(verbatim: d.title)
            .font(Theme.font(12))
            .foregroundStyle(Theme.text)
            .lineLimit(1)
            .truncationMode(.tail)
          Text(
            verbatim:
              "\(d.strokes) · \(Date(timeIntervalSince1970: d.modifiedAt / 1000).formatted(date: .numeric, time: .omitted))"
          )
          .font(Theme.font(11, weight: .regular))
          .foregroundStyle(Theme.text2)
          .lineLimit(1)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(width: 112, height: 64, alignment: .leading)
        .background(shape.fill(Theme.fill))
        .overlay { if current { shape.strokeBorder(Theme.focus, lineWidth: 1.5) } }
        .contentShape(shape)
      }
      .buttonStyle(.plain)
      .disabled(current)
      .help(Text(verbatim: d.title))

      if confirming {
        Button(action: onDelete) {
          Text("Delete?")
            .font(Theme.font(11))
            .foregroundStyle(Color.white)
            .padding(.horizontal, 8)
            .frame(height: 26)
            .background(Capsule().fill(Theme.danger))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .padding(4)
      } else {
        Button(action: onAskDelete) {
          Icon(.trash, size: 15, lineWidth: 1.6)
            .foregroundStyle(Theme.text3)
            .frame(width: 26, height: 26)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .padding(4)
        .accessibilityLabel(Text("Delete \(d.title)"))
      }
    }
    .frame(width: 112)
  }
}
