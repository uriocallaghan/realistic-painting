import SwiftUI

enum InspectorKind: String, Equatable {
  case brush, paint, palettes, light
}

private let LONG_PRESS_MS = 380

/**
 * CSS `zoom`: lays its content out at 1/zoom of the room it is given and draws it scaled by `zoom`, so the box
 * on screen is the zoomed one (the dock is drawn at 0.9× on iPad and Mac).
 */
struct ZoomLayout: Layout {
  var zoom: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard let v = subviews.first else { return .zero }
    let s = v.sizeThatFits(scaled(proposal))
    return CGSize(width: s.width * zoom, height: s.height * zoom)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    guard let v = subviews.first else { return }
    let p = ProposedViewSize(width: bounds.width / zoom, height: bounds.height / zoom)
    v.place(at: CGPoint(x: bounds.midX, y: bounds.midY), anchor: .center, proposal: p)
  }

  private func scaled(_ p: ProposedViewSize) -> ProposedViewSize {
    ProposedViewSize(width: p.width.map { $0 / zoom }, height: p.height.map { $0 / zoom })
  }
}

/** `.sw` press feedback, and the start of a press (it re-arms the long press). */
private struct SwatchStyle: ButtonStyle {
  var onPressStart: () -> Void
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed ? 0.86 : 1)
      .animation(configuration.isPressed ? .easeOut(duration: 0.08) : Theme.springMed, value: configuration.isPressed)
      .onChange(of: configuration.isPressed) { _, down in if down { onPressStart() } }
  }
}

/** `@keyframes wiggle`: the colours waiting to be picked as the second one breathe. */
private struct Wiggle: ViewModifier {
  var active: Bool
  func body(content: Content) -> some View {
    if active {
      content.phaseAnimator([1.0, 0.9]) { v, s in
        v.scaleEffect(s)
      } animation: { _ in
        Theme.outCurve(0.9)
      }
    } else {
      content
    }
  }
}

/**
 * One colour of the active palette. Tap loads it; tapping it again (once it is
 * loaded) opens the colour picker. Long-press adds it as the second colour.
 */
struct Swatch: View {
  var id: String
  var hex: String
  var label: String
  var role: SwatchRole?
  /** A tone in the tones bar, drawn a little smaller than its colour. */
  var tone = false
  /** The colours that are not on the brush wiggle while + waits for a second colour. */
  var wiggle = false
  var onTap: () -> Void
  var onLongPress: () -> Void

  enum SwatchRole { case primary, secondary }

  @State private var longFired = false

  var body: some View {
    let d: CGFloat = tone ? 32 : 36
    Button {
      if !longFired { onTap() }
      longFired = false
    } label: {
      Circle()
        .fill(Color(hex: hex))
        .frame(width: d, height: d)
        .overlay {
          if role == nil { Circle().strokeBorder(.white.opacity(0.14), lineWidth: 1) }
        }
        // box-shadow: 0 0 0 3px #0f0f0f, 0 0 0 5px #fff (or white .55 for the second colour)
        .background {
          if role != nil {
            Circle().fill(Color(hex: "#0f0f0f")).padding(-3)
              .background(Circle().fill(.white.opacity(role == .primary ? 1 : 0.55)).padding(-5))
          }
        }
        .overlay(alignment: .topTrailing) {
          if role == .secondary {
            Text("2")
              .font(.system(size: 10, weight: .bold))
              .foregroundStyle(.black)
              .frame(width: 17, height: 17)
              .background(Circle().fill(.white))
              .background(Circle().fill(Color(hex: "#0f0f0f")).padding(-2))
              .offset(x: 5, y: -5)
              .cssAppear(.fade, .easeInOut(duration: Theme.tFast))
          }
        }
        .scaleEffect(role == .primary ? 1.06 : 1)
        .animation(Theme.springMed, value: role == .primary)
        .animation(Theme.outCurve(Theme.tMed), value: role)
        .modifier(Wiggle(active: wiggle && role == nil))
        // a 44 pt target around the 36 pt colour
        .contentShape(Circle().inset(by: -4))
    }
    .buttonStyle(SwatchStyle(onPressStart: { longFired = false }))
    .simultaneousGesture(
      LongPressGesture(minimumDuration: Double(LONG_PRESS_MS) / 1000).onEnded { _ in
        longFired = true
        onLongPress()
      })
    .accessibilityLabel(label)
    .accessibilityAddTraits(role != nil ? .isSelected : [])
    .accessibilityAction(named: "Add as second colour", onLongPress)
  }
}

/** `.tool`: a pill button with a 0.94 press scale, `--fill-3` when on, `--fill-2` on hover. */
private struct ToolStyle: ButtonStyle {
  var on: Bool
  var hoverFill = true
  func makeBody(configuration: Configuration) -> some View {
    ToolStyleBody(configuration: configuration, on: on, hoverFill: hoverFill)
  }
}

private struct ToolStyleBody: View {
  let configuration: ButtonStyleConfiguration
  let on: Bool
  let hoverFill: Bool
  @State private var hover = false
  var body: some View {
    configuration.label
      .background(Capsule().fill(on ? Theme.fill3 : hover && hoverFill ? Theme.fill2 : .clear))
      .contentShape(Capsule())
      .scaleEffect(configuration.isPressed ? 0.94 : 1)
      .animation(configuration.isPressed ? .easeOut(duration: 0.09) : Theme.springMed, value: configuration.isPressed)
      .animation(Theme.fastEase, value: on)
      .animation(Theme.fastEase, value: hover)
      .onHover { hover = $0 }
  }
}

/** `.mix`: the + of the second colour; white and turned 45° when on. */
private struct MixStyle: ButtonStyle {
  var on: Bool
  var size: CGFloat
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(on ? Color.black : Theme.text2)
      .frame(width: size, height: size)
      .background(Circle().fill(on ? Color.white : Theme.fill))
      .contentShape(Circle())
      .rotationEffect(.degrees(on && !configuration.isPressed ? 45 : 0))
      .scaleEffect(configuration.isPressed ? 0.88 : 1)
      .animation(Theme.springMed, value: configuration.isPressed)
      .animation(Theme.springMed, value: on)
      .animation(Theme.fastEase, value: on)
  }
}

struct Dock: View {
  var brush: BrushState
  var preset: BrushPreset
  var palette: Palette
  /** The colour on the brush, drawn on the tool in the button. */
  var loadedHex: String
  var active: InspectorKind?
  var mix: Bool
  var onPick: (InspectorKind) -> Void
  var onColour: (_ id: String, _ asSecond: Bool) -> Void
  /** Open the colour picker on a slot of the active palette. */
  var onEdit: (Int) -> Void
  var onMix: () -> Void
  /** Keep the tones bar out of the way of the layers drawer. */
  var hideTones = false
  /** The dock's box on screen, for the boxes that rise out of it (`useDockRect`). */
  var onRect: ((CGRect) -> Void)? = nil

  @Environment(\.studioLayout) private var L
  @Environment(\.dockRect) private var dockRect

  /**
   * The palette colour the tones bar shades. It stays while one of its own
   * tones is on the brush, so the bar does not drift tone by tone.
   */
  @State private var kept: (id: String, hex: String)? = nil
  /** Which ends of the swatch strip have colours scrolled out of sight (they fade there). */
  private var hasSecond: Bool { brush.load.secondary != nil }

  private func roleOf(_ id: String) -> Swatch.SwatchRole? {
    brush.load.primary == id ? .primary : brush.load.secondary == id ? .secondary : nil
  }

  private var base: (id: String, hex: String)? {
    if let inPalette = palette.pigments.first(where: { $0.id == brush.load.primary }) {
      return (inPalette.id, pigmentHex(inPalette))
    }
    if let kept, shadesOf(kept.hex).contains(where: { customPigmentId($0) == brush.load.primary }) {
      return kept
    }
    return nil
  }

  private func tapColour(_ i: Int, _ id: String) {
    let canEdit = !mix && preset.loadsPaint
    if brush.load.primary == id && canEdit { onEdit(i) } else { onColour(id, mix) }
  }

  var body: some View {
    ZStack {
      if let base, !hideTones, !L.phone {
        toneBar(base)
      }
      dock
    }
    .task(id: dockRect.map { CGSize(width: $0.width, height: $0.height) }) {
      if let dockRect { await prewarmTools(preset.id, dock: dockRect) }
    }
  }

  // MARK: tones bar

  private func toneBar(_ base: (id: String, hex: String)) -> some View {
    let shades = shadesOf(base.hex)
    return VStack(spacing: 10) {
      tone(shades[3], "Lightest", base: base)
      tone(shades[2], "Lighter", base: base)
      tone(base.hex, "Colour", id: base.id, base: base)
      tone(shades[1], "Darker", base: base)
      tone(shades[0], "Darkest", base: base)
    }
    .opacity(preset.loadsPaint ? 1 : 0.4)
    .padding(.vertical, 10)
    .padding(.horizontal, 6)
    .glassPill()
    .cssAppear(.fade)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Tones of the loaded colour")
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
    .padding(.trailing, L.sar + L.gap)
    .padding(.bottom, L.sab + L.gap + L.dockH + 12)
    .zIndex(18)
  }

  private func tone(_ h: String, _ label: String, id: String? = nil, base: (id: String, hex: String)) -> some View {
    let id = id ?? customPigmentId(h)
    return Swatch(
      id: "tone-\(label)", hex: h, label: label, role: roleOf(id), tone: true,
      onTap: {
        kept = base
        onColour(id, mix)
      },
      onLongPress: { onColour(id, true) })
  }

  // MARK: dock

  private var dock: some View {
    let phone = L.phone
    let content = HStack(spacing: 4) {
      brushButton
      if !phone { sep }
      colours
        .frame(maxWidth: phone ? .infinity : nil, alignment: .leading)
      if !phone { sep }
      paletteButton
    }
    .padding(6)
    .frame(maxWidth: phone ? .infinity : (L.vw - L.sal - L.sar - 2 * L.gap) / L.dockZoom)
    .glassPill()

    return ZoomLayout(zoom: L.dockZoom) {
      content.scaleEffect(L.dockZoom)
    }
    .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(STUDIO_SPACE)) } action: { onRect?($0) }
    .cssAppear(.rise)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
    .padding(.leading, L.sal + L.gap)
    .padding(.trailing, L.sar + L.gap)
    .padding(.bottom, L.sab + L.gap)
    .zIndex(19)
  }

  private var sep: some View {
    Rectangle().fill(Theme.hairline).frame(width: 1, height: 30).padding(.horizontal, 4)
  }

  private var brushButton: some View {
    let on = active == .brush
    return Button {
      onPick(.brush)
    } label: {
      ZStack(alignment: .topLeading) {
        Color(hex: "#141518")
        ToolIcon(id: preset.id, hex: loadedHex)
      }
      .frame(width: L.phone ? 68 : 92, height: 52)
      .clipShape(Capsule())
      .overlay(Capsule().strokeBorder(Theme.hairline, lineWidth: 1))
      // box-shadow: 0 0 0 2px #0f0f0f, 0 0 0 4px #fff
      .background {
        if on {
          Capsule().fill(Color(hex: "#0f0f0f")).padding(-2)
            .background(Capsule().fill(.white).padding(-4))
        }
      }
    }
    .buttonStyle(ToolStyle(on: false, hoverFill: false))
    .accessibilityLabel("Tool: \(preset.name)")
    .accessibilityAddTraits(on ? .isSelected : [])
    .help(preset.name)
  }

  private var colours: some View {
    let n = palette.pigments.count
    // max-content of the strip: the room the swatches want before they scroll
    let natural = CGFloat(n) * 36 + CGFloat(max(0, n - 1)) * 7 + 14
    return HStack(spacing: 6) {
      ScrollView(.horizontal) {
        HStack(spacing: 7) {
          ForEach(Array(palette.pigments.enumerated()), id: \.offset) { i, pig in
            Swatch(
              id: pig.id, hex: pigmentHex(pig), label: "\(palette.name), colour \(i + 1)",
              role: roleOf(pig.id), wiggle: mix,
              onTap: { tapColour(i, pig.id) },
              onLongPress: { onColour(pig.id, true) })
          }
        }
        // room for the selection rings, which the scroller would clip
        .padding(7)
      }
      .scrollIndicators(.hidden)
      .scrollBounceBehavior(.basedOnSize)
      // A soft edge where colours run on out of sight, instead of a hard cut through a swatch.
      .scrollEdgeFade()
      .padding(.vertical, -7)
      .frame(maxWidth: natural)
      .opacity(preset.loadsPaint ? 1 : 0.4)

      mixButton
    }
  }

  private var mixButton: some View {
    let on = mix || active == .paint
    return Button {
      // With two colours loaded, + opens their balance and wetness instead.
      if hasSecond && !mix { onPick(.paint) } else { onMix() }
    } label: {
      Icon(.plus, size: 20, lineWidth: 1.8)
    }
    .buttonStyle(MixStyle(on: on, size: L.phone ? 44 : 40))
    .accessibilityLabel(hasSecond ? "Two colours on the brush" : "Add a second colour")
    .accessibilityAddTraits(on ? .isSelected : [])
    .help(hasSecond ? "Two colours: balance, wetness, remove" : "Second colour: tap +, then a colour (or long-press a colour)")
  }

  private var paletteButton: some View {
    let on = active == .palettes
    return Button {
      onPick(.palettes)
    } label: {
      Icon(.palette, size: 22)
        .foregroundStyle(Theme.text)
        .frame(width: 40, height: 40)
        .background(Circle().fill(Theme.fill))
        .padding(.horizontal, L.phone ? 6 : 8)
        .frame(height: L.phone ? 52 : 56)
    }
    .buttonStyle(ToolStyle(on: on))
    .accessibilityLabel("Palettes (\(palette.name))")
    .accessibilityAddTraits(on ? .isSelected : [])
    .help(palette.name)
  }
}

struct StripEdges: Equatable {
  var leading = false
  var trailing = false
}

/** On a horizontal scroller: a soft edge where its content runs on out of sight, a clean one where it ends. */
struct ScrollEdgeFade: ViewModifier {
  @State private var hidden = StripEdges()

  func body(content: Content) -> some View {
    content
      .onScrollGeometryChange(for: StripEdges.self) { g in
        StripEdges(
          leading: g.contentOffset.x > 1,
          trailing: g.contentOffset.x + g.containerSize.width < g.contentSize.width - 1)
      } action: { _, edges in
        withAnimation(.easeOut(duration: Theme.tFast)) { hidden = edges }
      }
      .mask { StripFade(edges: hidden) }
  }
}

extension View {
  func scrollEdgeFade() -> some View { modifier(ScrollEdgeFade()) }
}

/** Opaque in the middle, fading to clear over 28 pt at an end that has more colours beyond it. */
private struct StripFade: View {
  var edges: StripEdges
  private let fade: CGFloat = 28

  var body: some View {
    HStack(spacing: 0) {
      LinearGradient(colors: [.black.opacity(edges.leading ? 0 : 1), .black], startPoint: .leading, endPoint: .trailing)
        .frame(width: fade)
      Color.black
      LinearGradient(colors: [.black, .black.opacity(edges.trailing ? 0 : 1)], startPoint: .leading, endPoint: .trailing)
        .frame(width: fade)
    }
  }
}
