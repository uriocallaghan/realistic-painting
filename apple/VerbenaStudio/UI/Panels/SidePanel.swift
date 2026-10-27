/**
 * SidePanel.tsx — layers as a slim strip on the right edge: a picture of each
 * layer, top first. Tap one to paint on it; tap the active one for its
 * opacity and actions. (The sheet itself — texture, ground, format — lives
 * with the lamp in the Canvas & light sheet.) Collapsed, it is a single button.
 *
 * Put it in the full-screen chrome layer (the one carrying `studioLayout`); it places itself (`.side-handle`,
 * `.side-panel`) from the safe area and the phone/iPad metrics there.
 */
import SwiftUI

/* Line icons on a 24×24 grid, styled by .side-panel svg. */
private enum Ic {
  static let layers: [IconElement] = [
    .path("M12 3.5l8.5 4.5-8.5 4.5L3.5 8z"), .path("M3.5 12.2l8.5 4.5 8.5-4.5"),
    .path("M3.5 16.2l8.5 4.5 8.5-4.5"),
  ]
  static let plus: [IconElement] = [.path("M12 5v14M5 12h14")]
  static let eye: [IconElement] = [
    .path("M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"), .circle(12, 12, 2.8),
  ]
  static let eyeOff: [IconElement] = [
    .path("M4 4l16 16"),
    .path(
      "M9.5 6a10 10 0 0 1 2.5-.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.3 7.6A16 16 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.5 0 2.8-.4 4-1"
    ),
  ]
  static let up: [IconElement] = [.path("M12 19V5M6 11l6-6 6 6")]
  static let down: [IconElement] = [.path("M12 5v14M6 13l6 6 6-6")]
  static let merge: [IconElement] = [.path("M7 4v5a5 5 0 0 0 5 5 5 5 0 0 0 5-5V4"), .path("M12 14v6M9 17l3 3 3-3")]
  static let trash: [IconElement] = [.path("M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13")]
  static let pencil: [IconElement] = [.path("M4 20l1-4.5L16 4.5l3.5 3.5-11 11z")]
  static let close: [IconElement] = [.path("M7 7l10 10M17 7L7 17")]
}

/* ------------------------------------------------------------ layers */

private let THUMB_PX = 120

/**
 * Thumbnails of every layer's paint, refreshed after each change: the active
 * layer at once (it is the one being painted), all of them when the stack
 * itself changes.
 */
@MainActor @Observable
final class LayerThumbnails {
  private(set) var thumbs: [String: CGImage] = [:]
  @ObservationIgnored private weak var engine: Engine?
  @ObservationIgnored private var alive = false
  @ObservationIgnored private var busy = false
  @ObservationIgnored private var again: Which? = nil
  @ObservationIgnored private var timer: DispatchWorkItem?
  @ObservationIgnored private var stack = ""
  @ObservationIgnored private var off: (() -> Void)?

  enum Which { case active, all }

  func start(_ engine: Engine) {
    stop()
    self.engine = engine
    alive = true
    busy = false
    again = nil
    stack = engine.layers.map(\.id).joined(separator: ",")
    run(.all)
    off = engine.on(.change) { [weak self] in self?.onChange() }
  }

  func stop() {
    alive = false
    timer?.cancel()
    off?()
    off = nil
  }

  private func onChange() {
    guard let engine else { return }
    let key = engine.layers.map(\.id).joined(separator: ",")
    let which: Which = key != stack ? .all : .active
    stack = key
    timer?.cancel()
    let item = DispatchWorkItem { [weak self] in self?.run(which) }
    timer = item
    DispatchQueue.main.asyncAfter(deadline: .now() + (which == .all ? 0 : 0.16), execute: item)
  }

  private func run(_ which: Which) {
    if busy {
      again = (again == .all || which == .all) ? .all : .active
      return
    }
    guard let engine else { return }
    busy = true
    let ids = which == .all ? engine.layers.map(\.id) : [engine.activeLayer]
    Task { @MainActor in
      var got: [String: CGImage] = [:]
      for id in ids {
        let t = await engine.layerThumbnail(id, maxSide: THUMB_PX)
        if !alive { return }
        if let t, let img = panelCGImage(width: t.width, height: t.height, data: t.data) { got[id] = img }
      }
      var next = thumbs
      for (id, d) in got { next[id] = d }
      let live = Set(engine.layers.map(\.id))
      for id in next.keys where !live.contains(id) { next[id] = nil }
      thumbs = next
      busy = false
      let a = again
      again = nil
      if let a { run(a) }
    }
  }
}

/** One layer's paint on the canvas ground. */
private struct Thumb: View {
  var image: CGImage?
  var ground: String
  var aspect: Double

  var body: some View {
    // width 100 %, aspect-ratio of the canvas, max-height 84, object-fit contain.
    let h = min(84, 60 / CGFloat(aspect))
    ZStack {
      Color(hex: ground)
      if let image {
        Image(decorative: image, scale: 1)
          .resizable()
          .interpolation(.medium)
          .aspectRatio(contentMode: .fit)
      }
    }
    .frame(width: 60, height: h)
    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    .accessibilityHidden(true)
  }
}

/** `.side-panel .icon-btn`: a round 40 pt glyph button. */
private struct IconBtn: View {
  var icon: [IconElement]
  var label: String
  var disabled = false
  var danger = false
  var size: CGFloat = 40
  var glyph: CGFloat = 20
  var color: Color = Theme.text
  var action: () -> Void
  @State private var hover = false

  var body: some View {
    Button(action: action) {
      Glyph(elements: icon, size: glyph)
        .foregroundStyle(danger ? Color.white : color)
        .frame(width: size, height: size)
        .background(
          Circle().fill(danger ? Theme.danger : (hover && !disabled ? Theme.fill2 : Color.clear)))
        .contentShape(Circle())
    }
    .buttonStyle(.plain)
    .disabled(disabled)
    .opacity(disabled ? 0.3 : 1)
    .animation(.timingCurve(0.22, 1, 0.36, 1, duration: Theme.tMed), value: hover)
    .animation(.timingCurve(0.22, 1, 0.36, 1, duration: Theme.tMed), value: danger)
    .animation(.linear(duration: Theme.tFast), value: disabled)
    .onHover { hover = $0 }
    .accessibilityLabel(Text(label))
    .help(Text(label))
  }
}

/** Opacity and actions of the active layer, beside the strip. */
private struct LayerTools: View {
  let engine: Engine
  var layer: Layer
  var index: Int
  var count: Int
  var top: CGFloat
  var onClose: () -> Void

  @State private var confirmDelete = false
  @State private var renaming = false
  @State private var name = ""
  @State private var appeared = false
  @FocusState private var focused: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 4) {
        if renaming {
          TextField(String(localized: "Layer name"), text: $name)
            .textFieldStyle(.plain)
            .autocorrectionDisabled()
            .font(Theme.font(14))
            .foregroundStyle(Theme.text)
            .focused($focused)
            .padding(.horizontal, 10)
            .frame(height: 40)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.fill2))
            .onChange(of: name) { _, v in if v.count > 40 { name = String(v.prefix(40)) } }
            .onSubmit { focused = false }
            .onChange(of: focused) { _, f in
              if !f && renaming {
                engine.updateLayer(layer.id, name: name)
                renaming = false
                NotificationCenter.default.post(name: .studioTakeFocus, object: nil)
              }
            }
            #if os(macOS)
              .onExitCommand {
                name = layer.name
                renaming = false
              }
            #endif
            .onAppear { focused = true }
        } else {
          Button {
            name = layer.name
            renaming = true
          } label: {
            HStack(spacing: 6) {
              Text(layer.name)
                .lineLimit(1)
                .truncationMode(.tail)
                .foregroundStyle(Theme.text)
              Glyph(elements: Ic.pencil, size: 14)
                .foregroundStyle(Theme.text2)
            }
            .font(Theme.font(14))
            // The name lines up with the Opacity label under it.
            .frame(maxWidth: .infinity, minHeight: 40, maxHeight: 40, alignment: .leading)
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
          }
          .buttonStyle(.plain)
          .help(Text("Rename"))
        }
        IconBtn(icon: Ic.close, label: String(localized: "Close layer options"), action: onClose)
      }
      .padding(.bottom, 2)
      .peekFade()

      Slider(
        label: String(localized: "Opacity"), value: layer.opacity, min: 0, max: 1,
        format: { "\(Int(($0 * 100).rounded()))%" },
        onChange: { engine.updateLayer(layer.id, opacity: $0) }, testId: "layer-opacity")
        .sliderLayout(.layerPop)

      HStack {
        IconBtn(icon: Ic.up, label: String(localized: "Move up"), disabled: index == count - 1) {
          engine.moveLayer(layer.id, index + 1)
        }
        Spacer(minLength: 0)
        IconBtn(icon: Ic.down, label: String(localized: "Move down"), disabled: index == 0) {
          engine.moveLayer(layer.id, index - 1)
        }
        Spacer(minLength: 0)
        IconBtn(icon: Ic.merge, label: String(localized: "Merge down"), disabled: index == 0) {
          _ = engine.mergeDown(layer.id)
        }
        .accessibilityIdentifier("layer-merge")
        Spacer(minLength: 0)
        IconBtn(
          icon: Ic.trash,
          label: confirmDelete ? String(localized: "Tap again to delete") : String(localized: "Delete layer"),
          disabled: count <= 1, danger: confirmDelete
        ) {
          if !confirmDelete {
            confirmDelete = true
          } else {
            Task { _ = await engine.deleteLayer(layer.id) }
          }
        }
        .accessibilityIdentifier("layer-delete")
      }
      .padding(.top, 2)
      .peekFade()
    }
    .padding(EdgeInsets(top: 8, leading: 12, bottom: 10, trailing: 12))
    .frame(width: 248)
    .background(SideGlass(shape: RoundedRectangle(cornerRadius: 22, style: .continuous)))
    // pop-in: from opacity 0, 10 pt to the right, 0.97.
    .opacity(appeared ? 1 : 0)
    .scaleEffect(appeared ? 1 : 0.97)
    .offset(x: appeared ? 0 : 10)
    .offset(y: top)
    .onAppear {
      withAnimation(.timingCurve(0.22, 1, 0.36, 1, duration: Theme.tMed)) { appeared = true }
    }
    .accessibilityIdentifier("layer-tools")
  }
}

/** The strong glass of the strip and the options card. */
private struct SideGlass<S: InsettableShape>: View {
  var shape: S
  var body: some View {
    ZStack {
      shape.fill(.ultraThinMaterial)
      shape.fill(Theme.glassStrong)
      shape.strokeBorder(Theme.hairline, lineWidth: 1)
    }
    .compositingGroup()
    .shadow(color: .black.opacity(0.42), radius: 24, y: 18)
    .shadow(color: .black.opacity(0.25), radius: 3, y: 2)
    .environment(\.colorScheme, .dark)
  }
}

/* ------------------------------------------------------------ panel */

struct SidePanel: View {
  let engine: Engine
  var open: Bool
  var onOpenChange: (Bool) -> Void

  @State private var tick = 0
  @State private var toolsFor: String?
  @State private var toolsTop: CGFloat = 0
  @State private var cardFrames: [String: CGRect] = [:]
  @State private var peeking = false
  @Environment(\.studioLayout) private var L

  var body: some View {
    let _ = tick
    Group {
      if open {
        panel
      } else {
        handle
      }
    }
    // Hold the opacity slider and the panel steps aside (phones).
    .environment(\.sheetPeeking, peeking)
    .environment(
      \.sheetPeek, L.phone ? { on in withAnimation(Theme.outCurve(Theme.tMed)) { peeking = on } } : nil
    )
    .environment(\.colorScheme, .dark)
    .onEngineChange(engine) {
      tick &+= 1
      // Picking another layer puts the options away.
      if toolsFor != nil && toolsFor != engine.activeLayer { toolsFor = nil }
    }
    .onChange(of: open) { _, o in if !o { toolsFor = nil } }
  }

  /** `.side-handle`: the collapsed panel, a round glass button with the active layer's number. */
  @ViewBuilder private var handle: some View {
    let activeIndex = engine.layers.firstIndex { $0.id == engine.activeLayer } ?? -1
    Button {
      onOpenChange(true)
    } label: {
      Glyph(elements: Ic.layers, size: 20)
        .foregroundStyle(Theme.text)
        .frame(width: 48, height: 48)
        .glass(Circle())
        .overlay(alignment: .bottomTrailing) {
          Text(verbatim: "\(activeIndex + 1)")
            .font(Theme.font(11, weight: .semibold))
            .foregroundStyle(Color.black)
            .padding(.horizontal, 4)
            .frame(minWidth: 18, minHeight: 18, maxHeight: 18)
            .background(Capsule().fill(Color.white))
            .offset(x: 2, y: 2)
        }
        .contentShape(Circle())
    }
    .buttonStyle(PressScale(scale: 0.94))
    .accessibilityLabel(Text("Layers"))
    .accessibilityIdentifier("side-handle")
    .help(Text("Layers"))
    .padding(.trailing, L.sar + L.gap)
    .padding(.bottom, L.phone ? L.sab + L.dockH + 2 * L.gap + 8 : 0)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: L.phone ? .bottomTrailing : .trailing)
    .zIndex(15)
  }

  /** `.side-panel`: the strip on the right, the options card to its left. */
  @ViewBuilder private var panel: some View {
    let layers = engine.layers
    let activeIndex = layers.firstIndex { $0.id == engine.activeLayer } ?? -1
    HStack(alignment: .top, spacing: 8) {
      if let id = toolsFor, activeIndex >= 0, id == engine.activeLayer {
        LayerTools(
          engine: engine, layer: layers[activeIndex], index: activeIndex, count: layers.count,
          top: toolsTop, onClose: { toolsFor = nil }
        )
        .id(id)
      }
      LayerStrip(
        engine: engine, toolsFor: toolsFor,
        onPick: { id in
          if id != engine.activeLayer {
            engine.setActiveLayer(id)
            toolsFor = nil
            return
          }
          if toolsFor == id {
            toolsFor = nil
            return
          }
          toolsTop = max(0, cardFrames[id]?.minY ?? 0)
          toolsFor = id
        },
        onClose: { onOpenChange(false) },
        onCardFrame: { id, r in cardFrames[id] = r }
      )
      .peekFade()
    }
    .coordinateSpace(.named("side-panel"))
    .frame(maxHeight: .infinity, alignment: .top)
    .padding(.top, L.sat + L.gap + 62)
    .padding(.bottom, L.sab + L.gap + L.dockH + 12)
    .padding(.trailing, L.sar + L.gap)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
    .zIndex(20)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(Text("Layers"))
    .accessibilityIdentifier("side-panel")
  }
}

private struct LayerStrip: View {
  let engine: Engine
  var toolsFor: String?
  var onPick: (String) -> Void
  var onClose: () -> Void
  var onCardFrame: (String, CGRect) -> Void

  @State private var thumbs = LayerThumbnails()
  @State private var appeared = false
  @State private var listH: CGFloat = 0
  @State private var tick = 0

  var body: some View {
    let _ = tick
    let layers = engine.layers
    let full = layers.count >= engine.maxLayers
    let ground = engine.doc.canvas.ground
    let aspect = Double(engine.canvasWidth) / Double(max(1, engine.canvasHeight))
    VStack(spacing: 6) {
      IconBtn(
        icon: Ic.close, label: String(localized: "Close"), size: 36, glyph: 18, color: Theme.text2,
        action: onClose)

      ScrollView(.vertical) {
        VStack(spacing: 8) {
          ForEach(Array(layers.enumerated().reversed()), id: \.element.id) { item in
            let index = item.offset
            let layer = item.element
            LayerRow(
              engine: engine, layer: layer, index: index,
              active: layer.id == engine.activeLayer,
              image: thumbs.thumbs[layer.id], ground: ground, aspect: aspect,
              onPick: { onPick(layer.id) }
            )
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named("side-panel")) } action: {
              onCardFrame(layer.id, $0)
            }
          }
        }
        // Room for the active card's outer ring all round: it sits as far from the column's edge as the
        // column's corners curve in, so card and column read as one family of radii.
        .padding(.vertical, 6)
        .padding(.horizontal, 12)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { listH = $0 }
      }
      .scrollIndicators(.hidden)
      .scrollBounceBehavior(.basedOnSize)
      .frame(maxHeight: listH)
      .accessibilityLabel(Text("Layers, top first"))

      Button {
        _ = engine.addLayer()
      } label: {
        Glyph(elements: Ic.plus, size: 20)
          .foregroundStyle(Color.black)
          .frame(width: 44, height: 44)
          .background(Circle().fill(Color.white))
          .contentShape(Circle())
      }
      .buttonStyle(PressScale(scale: 0.92))
      .disabled(full)
      .opacity(full ? 0.3 : 1)
      .accessibilityLabel(Text("Add layer"))
      .accessibilityIdentifier("layer-add")
      .help(full ? Text("At most \(engine.maxLayers) layers") : Text("Add a layer"))
    }
    .padding(.top, 6)
    .padding(.bottom, 8)
    .frame(width: 84)
    .background(SideGlass(shape: RoundedRectangle(cornerRadius: 26, style: .continuous)))
    // slide-in: from opacity 0, 24 pt to the right.
    .opacity(appeared ? 1 : 0)
    .offset(x: appeared ? 0 : 24)
    .onAppear {
      thumbs.start(engine)
      withAnimation(.timingCurve(0.22, 1, 0.36, 1, duration: Theme.tSlow)) { appeared = true }
    }
    .onDisappear { thumbs.stop() }
    .onEngineChange(engine) { tick &+= 1 }
    .accessibilityIdentifier("layers-tab")
  }
}

private struct LayerRow: View {
  let engine: Engine
  var layer: Layer
  var index: Int
  var active: Bool
  var image: CGImage?
  var ground: String
  var aspect: Double
  var onPick: () -> Void
  @State private var hover = false

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
    ZStack(alignment: .bottomTrailing) {
      Button(action: onPick) {
        ZStack(alignment: .topLeading) {
          Thumb(image: image, ground: ground, aspect: aspect)
          if layer.opacity < 1 {
            // Opacity below 100 % shows as a bar along the bottom edge.
            Rectangle()
              .fill(Color.white)
              .frame(width: 60 * layer.opacity, height: 3)
              .shadow(color: .black.opacity(0.35), radius: 0.5)
              .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
          }
          Text(verbatim: "\(index + 1)")
            .font(Theme.font(10, weight: .semibold))
            .monospacedDigit()
            .foregroundStyle(active ? Color.black : Color.white)
            .padding(.horizontal, 4)
            .frame(minWidth: 16, minHeight: 16, maxHeight: 16)
            .background(Capsule().fill(active ? Color.white : Color.black.opacity(0.55)))
            .padding(4)
        }
        .clipShape(shape)
        .overlay(shape.strokeBorder(Color.white.opacity(active ? 0 : 0.12), lineWidth: 1))
        .overlay { if active { OuterRing(shape: shape, gapColor: Theme.glassStrong) } }
        .opacity(layer.visible ? 1 : 0.35)
        .contentShape(shape)
      }
      .buttonStyle(PressScale(scale: 0.95))
      .animation(.timingCurve(0.22, 1, 0.36, 1, duration: Theme.tMed), value: layer.visible)
      .accessibilityLabel(Text("\(layer.name), \(Int((layer.opacity * 100).rounded()))%"))
      .accessibilityAddTraits(active ? [.isSelected] : [])
      .accessibilityIdentifier("layer-\(index)")
      .help(active ? Text("\(layer.name) · tap for options") : Text(layer.name))

      // .eye: always on touch; on hover (or when hidden) with a pointer.
      Button {
        engine.updateLayer(layer.id, visible: !layer.visible)
      } label: {
        Glyph(elements: layer.visible ? Ic.eye : Ic.eyeOff, size: 14, lineWidth: 1.8)
          .foregroundStyle(Theme.text)
          .frame(width: 24, height: 24)
          .background(
            Circle().fill(Color(white: 20 / 255, opacity: 0.92))
              .overlay(Circle().strokeBorder(Theme.hairline, lineWidth: 1)))
          .padding(8)  // a bigger hit area than the dot
          .contentShape(Circle())
      }
      .buttonStyle(.plain)
      .opacity(PANEL_TOUCH || hover || !layer.visible ? 1 : 0)
      .animation(.timingCurve(0.22, 1, 0.36, 1, duration: Theme.tMed), value: hover)
      // The dot sits 4 pt inside the card's corner (its hit area still reaches past it).
      .offset(x: 8 - 4, y: 8 - 4)
      .accessibilityLabel(
        layer.visible ? Text("Hide \(layer.name)") : Text("Show \(layer.name)"))
      .accessibilityIdentifier("layer-eye-\(index)")
    }
    .frame(width: 60)
    .onHover { hover = $0 }
  }
}
