/**
 * Shared pieces of the studio chrome: the CSS variables that change with the
 * viewport (`--gap`, `--dock-zoom`, `--dock-h`, `--control`, the safe-area
 * insets), the `rise` / `drop` / `fade` keyframes, the `.btn` family and the
 * `.sheet` container (popover on iPad and Mac, bottom sheet on iPhone) of
 * styles.css.
 */
import SwiftUI

#if os(iOS)
  import UIKit
#endif

// MARK: - Layout (the media queries)

/**
 * The viewport as styles.css sees it. `phone` is the Phones media block: a short side under 700 pt, as
 * PORTING.md and `SheetMetrics.isPhone` decide (never on the Mac, which keeps the iPad layout at any window
 * size); `short` is `(max-height: 500px)` (landscape phones).
 */
struct StudioLayout: Equatable {
  /** 100vw × 100vh, including the safe areas. */
  var size: CGSize = CGSize(width: 1024, height: 768)
  /** env(safe-area-inset-*) */
  var safe: EdgeInsets = EdgeInsets()
  /** Height of the software keyboard over the bottom edge (0 when hidden). */
  var keyboard: CGFloat = 0
  var phone = false
  var short = false

  init(size: CGSize = CGSize(width: 1024, height: 768), safe: EdgeInsets = EdgeInsets(), keyboard: CGFloat = 0) {
    self.size = size
    self.safe = safe
    self.keyboard = keyboard
    #if os(macOS)
      phone = false
    #else
      phone = min(size.width, size.height) < 700
    #endif
    short = size.height <= 500
  }

  var vw: CGFloat { size.width }
  var vh: CGFloat { size.height }
  var sat: CGFloat { safe.top }
  var sab: CGFloat { safe.bottom }
  var sal: CGFloat { safe.leading }
  var sar: CGFloat { safe.trailing }

  /** --gap */
  var gap: CGFloat { phone ? 10 : 12 }
  /** --dock-zoom: the dock is drawn at 0.9× except on phones. */
  var dockZoom: CGFloat { phone ? 1 : 0.9 }
  /** --dock-h: the dock's on-screen height. */
  var dockH: CGFloat { phone ? 64 : 61 }
  /** --control */
  var control: CGFloat { short ? 40 : 44 }
}

private struct StudioLayoutKey: EnvironmentKey {
  static let defaultValue = StudioLayout()
}

extension EnvironmentValues {
  var studioLayout: StudioLayout {
    get { self[StudioLayoutKey.self] }
    set { self[StudioLayoutKey.self] = newValue }
  }
}

/** The coordinate space of the whole chrome (`position: fixed` boxes are measured in it). */
let STUDIO_SPACE = "studio"

// MARK: - Motion

extension Theme {
  /** --out as a timing curve of a given length. */
  static func outCurve(_ duration: Double) -> Animation {
    .timingCurve(0.22, 1, 0.36, 1, duration: duration)
  }
  /** --spring as a timing curve (it overshoots), for the CSS transitions that use it. */
  static func springCurve(_ duration: Double) -> Animation {
    .timingCurve(0.24, 1.34, 0.38, 1, duration: duration)
  }
  /** `transform var(--t-med) var(--spring)` */
  static let springMed = springCurve(0.26)
  /** `transform var(--t-slow) var(--spring)` */
  static let springSlow = springCurve(0.42)
  static let fastEase = Animation.easeInOut(duration: 0.16)
}

/** The keyframes of styles.css that boxes play once as they mount. */
enum CSSKeyframes {
  /** from { opacity: 0; transform: translateY(14px) scale(0.98) } */
  case rise
  /** from { opacity: 0; transform: translateY(-10px) scale(0.98) } */
  case drop
  /** from { opacity: 0 } */
  case fade
}

/** `animation: <keyframes> <duration> <curve> both`, played on appear. */
struct CSSAppear: ViewModifier {
  var keyframes: CSSKeyframes
  var animation: Animation
  @State private var shown = false
  @Environment(\.accessibilityReduceMotion) private var reduce

  func body(content: Content) -> some View {
    let dy: CGFloat = keyframes == .rise ? 14 : keyframes == .drop ? -10 : 0
    let s: CGFloat = keyframes == .fade ? 1 : 0.98
    content
      .opacity(shown ? 1 : 0)
      .scaleEffect(shown ? 1 : s)
      .offset(y: shown ? 0 : dy)
      .onAppear {
        if reduce {
          shown = true
        } else {
          withAnimation(animation) { shown = true }
        }
      }
  }
}

extension View {
  /** Plays a CSS keyframe animation on mount (`var(--t-slow) var(--out)` unless given). */
  func cssAppear(_ k: CSSKeyframes, _ animation: Animation = Theme.outCurve(Theme.tSlow)) -> some View {
    modifier(CSSAppear(keyframes: k, animation: animation))
  }
}

// MARK: - Haptics

enum Haptics {
  /** A light tap when a tool or a colour is taken up (iPhone and iPad). */
  @MainActor static func select() {
    #if os(iOS)
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
    #endif
  }
}

// MARK: - Buttons (.btn)

/**
 * `.btn`: a pill with a 0.9 press scale, `--fill-3` when pressed on
 * (`aria-pressed`), `--fill-2` on hover, `--text-3` when disabled. `label`
 * gives it the `--fill` ground of `.btn.label`, `primary` the white of
 * `.btn.primary`.
 */
struct ChromeButtonStyle: ButtonStyle {
  var on = false
  var label = false
  var primary = false

  func makeBody(configuration: Configuration) -> some View {
    ChromeButtonBody(configuration: configuration, on: on, label: label, primary: primary)
  }
}

private struct ChromeButtonBody: View {
  let configuration: ButtonStyleConfiguration
  let on: Bool
  let label: Bool
  let primary: Bool
  @Environment(\.isEnabled) private var enabled
  @State private var hover = false

  var body: some View {
    let pressed = configuration.isPressed && enabled
    configuration.label
      .foregroundStyle(primary ? Color.black : enabled ? Theme.text : Theme.text3)
      .background(Capsule().fill(background))
      .contentShape(Capsule())
      .scaleEffect(pressed ? 0.9 : 1)
      .animation(pressed ? .easeOut(duration: 0.09) : Theme.springMed, value: pressed)
      .animation(Theme.fastEase, value: on)
      .animation(Theme.fastEase, value: hover)
      .animation(Theme.fastEase, value: enabled)
      .onHover { hover = $0 }
  }

  private var background: Color {
    if primary { return hover ? Color(hex: "#e8e8e8") : .white }
    if on { return Theme.fill3 }
    if hover && enabled { return Theme.fill2 }
    if label { return Theme.fill }
    return .clear
  }
}

/** `.btn.icon`: a round icon button, `control` wide and tall. */
struct ChromeIconButton: View {
  let icon: IconName
  var label: String
  var on: Bool? = nil
  /** `.btn.label`: on a `--fill` ground (the Close buttons of the sheets). */
  var filled = false
  var size: CGFloat? = nil
  var iconSize: CGFloat = 21
  let action: () -> Void
  @Environment(\.studioLayout) private var layout

  var body: some View {
    let d = size ?? layout.control
    Button(action: action) {
      Icon(icon, size: iconSize)
        .frame(width: d, height: d)
    }
    .buttonStyle(ChromeButtonStyle(on: on ?? false, label: filled))
    .accessibilityLabel(label)
    .accessibilityAddTraits(on == true ? .isSelected : [])
  }
}

// MARK: - Scrolling to fit

/**
 * A vertical scroller as tall as its content, up to what its parent offers:
 * the `.body` of a sheet (`overflow-y: auto` inside a `max-height` box).
 */
struct FitScroll<Content: View>: View {
  var axes: Axis.Set = .vertical
  @ViewBuilder var content: Content
  @State private var height: CGFloat = 0

  var body: some View {
    ScrollView(axes) {
      content
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
    .scrollIndicators(.hidden)
    .scrollBounceBehavior(.basedOnSize)
    .frame(maxHeight: max(1, height))
  }
}

// MARK: - Sheets (.sheet)

/** Which `.sheet` variant: the plain one over the dock, `.side`, `.picker` or the diagnostics sheet. */
enum SheetPlacement {
  /** `.sheet`: centred over the dock, 560 wide. */
  case dock
  /** `.sheet.side`: under the top bar on the right, 300 wide. */
  case side
  /** `.sheet.picker`: over the dock, 300 wide. */
  case picker
  /** `.sheet.diagsheet`: centred, under the top bar. */
  case diag
}

/** Hold a control and the sheet steps aside (useSheetGestures' peek): the held control reports it. */
private struct SheetPeekKey: EnvironmentKey {
  static let defaultValue: ((Bool) -> Void)? = nil
}
private struct SheetPeekingKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /** Call with true while a slider, the lamp or a colour pad is held inside a phone sheet. */
  var sheetPeek: ((Bool) -> Void)? {
    get { self[SheetPeekKey.self] }
    set { self[SheetPeekKey.self] = newValue }
  }
  /** The sheet is see-through: everything but the held control fades to 0.1. */
  var sheetPeeking: Bool {
    get { self[SheetPeekingKey.self] }
    set { self[SheetPeekingKey.self] = newValue }
  }
}

/**
 * The `.sheet` box: glass-strong card over the dock on iPad and Mac (or on the
 * right for `.side`), a bottom sheet with a grab handle on phones that is
 * dragged down by its handle or header to dismiss (useSheetGestures). Place it
 * in a full-screen ZStack; it positions itself.
 */
struct StudioSheet<Header: View, Content: View>: View {
  var placement: SheetPlacement = .dock
  /** Closing by a drag on phones presses the sheet's Close (or Escape). */
  var onClose: () -> Void
  @ViewBuilder var header: Header
  @ViewBuilder var content: Content

  @Environment(\.studioLayout) private var L
  @State private var dragY: CGFloat = 0
  @State private var dragging = false
  @State private var dismissing = false
  @State private var sheetH: CGFloat = 0
  @State private var peeking = false

  private static var dismissMs: Double { 0.22 }

  var body: some View {
    let phone = L.phone
    let shape = UnevenRoundedRectangle(
      topLeadingRadius: phone ? 30 : Theme.rCard,
      bottomLeadingRadius: phone ? 0 : Theme.rCard,
      bottomTrailingRadius: phone ? 0 : Theme.rCard,
      topTrailingRadius: phone ? 30 : Theme.rCard,
      style: .continuous)

    VStack(spacing: 0) {
      if phone {
        Capsule()
          .fill(Theme.fill3)
          .frame(width: 38, height: 5)
          .padding(.top, 8)
          .opacity(peeking ? 0.1 : 1)
      }
      header
        .opacity(peeking ? 0.1 : 1)
        .contentShape(Rectangle())
        .gesture(phone ? dismissDrag : nil)
      content
        .environment(\.sheetPeeking, peeking)
        .environment(\.sheetPeek, phone ? { on in withAnimation(Theme.outCurve(Theme.tMed)) { peeking = on } } : nil)
    }
    .padding(.bottom, phone && L.keyboard == 0 ? L.sab : 0)
    .frame(width: width)
    .modifier(CapHeight(max: maxHeight))
    .clipShape(shape)
    .background {
      if !peeking {
        Color.clear.glass(shape, strong: true)
      }
    }
    .overlay(alignment: .top) {
      // The handle zone: the top 28 pt of a phone sheet drag it too.
      if phone {
        Color.clear.frame(height: 28).contentShape(Rectangle()).gesture(dismissDrag)
      }
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { sheetH = $0 }
    .offset(y: dragY)
    .cssAppear(keyframes)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment)
    .padding(edgeInsets)
    .zIndex(20)
  }

  private var keyframes: CSSKeyframes {
    if L.phone { return .rise }
    switch placement {
    case .side, .diag: return .drop
    default: return .rise
    }
  }

  private var width: CGFloat? {
    if L.phone { return nil }
    let room = L.vw - 2 * L.gap - L.sal - L.sar
    switch placement {
    case .dock, .diag: return min(560, room)
    // 272 on the web cuts the hex code to "#F2C…" in SF Mono; 300 shows all six digits.
    case .picker: return min(300, room)
    case .side: return min(300, L.vw - 2 * L.gap)
    }
  }

  private var maxHeight: CGFloat {
    if L.phone {
      switch placement {
      case .side: return 0.62 * L.vh
      case .diag: return min(0.78 * L.vh, L.vh - (L.sat + L.gap + 62))
      default: return 0.78 * L.vh
      }
    }
    switch placement {
    case .dock, .picker:
      return min(0.68 * L.vh, L.vh - L.sat - L.sab - L.dockH - 96)
    case .side:
      return L.vh - L.sat - L.sab - 62 - L.dockH - 4 * L.gap
    case .diag:
      return min(0.68 * L.vh, L.vh - L.sat - L.sab - L.dockH - 96)
    }
  }

  private var alignment: Alignment {
    if L.phone { return placement == .diag ? .top : .bottom }
    switch placement {
    case .dock, .picker: return .bottom
    case .side: return .topTrailing
    case .diag: return .top
    }
  }

  private var edgeInsets: EdgeInsets {
    if L.phone {
      // Above the software keyboard, as Safari scrolls a focused field into view.
      return placement == .diag
        ? EdgeInsets(top: L.sat + L.gap + 62, leading: 0, bottom: 0, trailing: 0)
        : EdgeInsets(top: 0, leading: 0, bottom: L.keyboard, trailing: 0)
    }
    switch placement {
    case .dock, .picker:
      return EdgeInsets(top: 0, leading: 0, bottom: L.sab + L.gap + L.dockH + 12, trailing: 0)
    case .side:
      return EdgeInsets(top: L.sat + L.gap + 62, leading: 0, bottom: 0, trailing: L.sar + L.gap)
    case .diag:
      return EdgeInsets(top: L.sat + L.gap + 62, leading: 0, bottom: 0, trailing: 0)
    }
  }

  /** Drag the handle or header down to dismiss: a fast flick is enough. */
  private var dismissDrag: some Gesture {
    DragGesture(minimumDistance: 6, coordinateSpace: .global)
      .onChanged { v in
        if dismissing { return }
        dragging = true
        let dy = v.translation.height
        // Follow the finger down; resist going up.
        var t = Transaction()
        t.disablesAnimations = true
        withTransaction(t) { dragY = dy > 0 ? dy : dy * 0.12 }
      }
      .onEnded { v in
        if dismissing { return }
        dragging = false
        let dy = v.translation.height
        // px per ms, as the web measures it
        let speed = v.velocity.height / 1000
        let h = sheetH
        if speed > 0.5 || (dy > 0 && dy > h * 0.3) {
          dismissing = true
          withAnimation(Theme.outCurve(Self.dismissMs)) { dragY = h }
          DispatchQueue.main.asyncAfter(deadline: .now() + Self.dismissMs - 0.04) { onClose() }
        } else {
          withAnimation(Theme.springCurve(0.34)) { dragY = 0 }
        }
      }
  }
}

/** A sheet's `header`: title, optional hint, and the round Close button. */
struct SheetHeader: View {
  var title: String
  var hint: String = ""
  var side = false
  var onClose: () -> Void

  var body: some View {
    HStack(alignment: .center, spacing: 12) {
      VStack(alignment: .leading, spacing: 0) {
        Text(title)
          .font(Theme.font(side ? 16 : 19))
          .tracking(Theme.tracking(side ? 16 : 19, em: -0.02))
          .foregroundStyle(Theme.text)
        if !hint.isEmpty {
          Text(hint)
            .font(Theme.font(13, weight: .regular))
            .lineSpacing(13 * 0.35 - 3)
            .foregroundStyle(Theme.text2)
            .padding(.top, 3)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      ChromeIconButton(icon: .close, label: "Close", filled: true, action: onClose)
    }
    .padding(side ? EdgeInsets(top: 14, leading: 18, bottom: 6, trailing: 10)
                  : EdgeInsets(top: 18, leading: 22, bottom: 10, trailing: 14))
  }
}

/** `font-variant-numeric: tabular-nums` */
extension Text {
  func tabular() -> Text { self.monospacedDigit() }
}
