/**
 * Sheets (styles.css "Sheets": popover on iPad / Mac, bottom sheet on iPhone)
 * and the bottom-sheet gestures of useSheetGestures.ts:
 *  - drag the handle or header down to dismiss (a fast flick is enough);
 *  - hold a slider, the lamp or a colour pad and the sheet turns see-through,
 *    so the change is judged on the painting, not behind a panel.
 *
 * `SheetGestures` is the `.sheet` box itself: it places the panel the way the
 * CSS does (`.sheet`, `.sheet.top-left`, `.sheet.side`, `.sheet.diagsheet`,
 * and the Phones media block), draws the strong glass, the grabber, the entry
 * animation (`rise` / `drop`), and on phones the drag-to-dismiss and the peek.
 * Put it in the full-screen chrome layer (the one that carries `studioLayout`);
 * it pads itself by the safe area and leaves everything outside the panel
 * hit-transparent.
 *
 *     SheetGestures(placement: .diag, onClose: { diagOpen = false }) {
 *       Diagnostics(engine: engine, onClose: { diagOpen = false })
 *     }
 *
 * Inside, mark the header with `.sheetDragHandle()` and wrap the scrolling part
 * in `SheetScrollBody`. Controls that peek call the environment's
 * `sheetPeek?(true / false)` and stay opaque; everything else that should fade
 * uses `.peekFade()`. (The Studio's own `StudioSheet` offers the same
 * environment, so the panels peek inside either.)
 */
import SwiftUI

/** Which `.sheet` variant. */
enum SheetGesturesPlacement {
  /** `.sheet`: centred above the dock. */
  case bottom
  /** `.sheet.top-left`: under the menu button (the Menu). */
  case topLeft
  /** `.sheet.side`: under the top bar on the right (Canvas & light). */
  case side
  /** `.sheet.diagsheet`: centred, under the top bar (Diagnostics). */
  case diag
}

/* ------------------------------------------------------------ peek */

/*
 * The peek uses the Studio's environment (StudioChrome.swift):
 * `sheetPeek: ((Bool) -> Void)?` is called with true while a slider, the lamp
 * or a colour pad is held inside a phone sheet, and `sheetPeeking` tells
 * everything else to fade to 0.1. The held control stays opaque.
 */

/** Fades to 0.1 while the sheet peeks, unless this is the held control. */
struct PeekFade: ViewModifier {
  var held = false
  @Environment(\.sheetPeeking) private var peeking
  func body(content: Content) -> some View {
    let faded = peeking && !held
    content
      .opacity(faded ? 0.1 : 1)
      .animation(Theme.outCurve(Theme.tMed), value: faded)
  }
}

extension View {
  func peekFade(held: Bool = false) -> some View { modifier(PeekFade(held: held)) }
}

/* ------------------------------------------------------------ drag */

/** The dismiss drag, shared with the header through the environment. */
@MainActor
final class SheetDrag {
  var changed: (DragGesture.Value) -> Void = { _ in }
  var ended: (DragGesture.Value) -> Void = { _ in }
}

private struct SheetDragKey: EnvironmentKey {
  static let defaultValue: SheetDrag? = nil
}

extension EnvironmentValues {
  var sheetDrag: SheetDrag? {
    get { self[SheetDragKey.self] }
    set { self[SheetDragKey.self] = newValue }
  }
}

/** Makes a view (the header) drag the sheet down on phones. */
struct SheetDragHandle: ViewModifier {
  @Environment(\.sheetDrag) private var drag
  @Environment(\.studioLayout) private var L
  func body(content: Content) -> some View {
    if let drag, L.phone {
      content
        .contentShape(Rectangle())
        .simultaneousGesture(
          DragGesture(minimumDistance: 6, coordinateSpace: .global)
            .onChanged { drag.changed($0) }
            .onEnded { drag.ended($0) })
    } else {
      content
    }
  }
}

extension View {
  func sheetDragHandle() -> some View { modifier(SheetDragHandle()) }
}

/* ------------------------------------------------------------ the sheet */

private let HANDLE_ZONE: CGFloat = 28
private let DISMISS_MS = 220.0

struct SheetGestures<Content: View>: View {
  var placement: SheetGesturesPlacement = .bottom
  /** Called once the sheet has been dragged away (the panel's own Close). */
  var onClose: () -> Void
  @ViewBuilder var content: () -> Content

  init(
    placement: SheetGesturesPlacement = .bottom, onClose: @escaping () -> Void,
    @ViewBuilder content: @escaping () -> Content
  ) {
    self.placement = placement
    self.onClose = onClose
    self.content = content
  }

  @Environment(\.studioLayout) private var L
  @State private var drag = SheetDrag()
  @State private var dragY: CGFloat = 0
  @State private var sheetH: CGFloat = 0
  @State private var dismissing = false
  @State private var peeking = false

  var body: some View {
    let phone = L.phone
    let s = shape
    // Phones: the diagnostics sheet is stretched from under the top bar to the bottom edge.
    let fixedH: CGFloat? = (phone && placement == .diag) ? maxHeight : nil
    VStack(spacing: 0) {
      if phone {
        // .sheet::before — the grabber.
        Capsule()
          .fill(Theme.fill3)
          .frame(width: 38, height: 5)
          .padding(.top, 8)
          .peekFade()
      }
      content()
    }
    .frame(maxWidth: .infinity, alignment: .top)
    .padding(.bottom, phone ? L.sab : 0)
    .frame(width: width)
    .modifier(CapHeight(max: maxHeight))
    .frame(height: fixedH, alignment: .top)
    .clipShape(s)
    .background {
      // The glass of `.sheet`; see-through while peeking.
      Color.clear.glass(s, strong: true)
        .opacity(peeking ? 0 : 1)
        .animation(Theme.outCurve(Theme.tMed), value: peeking)
    }
    .overlay(alignment: .top) {
      if phone {
        // The grab zone: the top 28 pt of the sheet.
        Color.clear
          .frame(height: HANDLE_ZONE)
          .contentShape(Rectangle())
          .gesture(
            DragGesture(minimumDistance: 6, coordinateSpace: .global)
              .onChanged { drag.changed($0) }
              .onEnded { drag.ended($0) })
      }
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { sheetH = $0 }
    .environment(\.sheetPeeking, peeking)
    .environment(
      \.sheetPeek, phone ? { on in withAnimation(Theme.outCurve(Theme.tMed)) { peeking = on } } : nil
    )
    .environment(\.sheetDrag, drag)
    .environment(\.colorScheme, .dark)
    .offset(y: dragY)
    .cssAppear(keyframes)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment)
    .padding(edgeInsets)
    .zIndex(20)
    .onAppear { wireDrag() }
    .onChange(of: L) { _, _ in wireDrag() }
  }

  private var shape: UnevenRoundedRectangle {
    let phone = L.phone
    return UnevenRoundedRectangle(
      topLeadingRadius: phone ? 30 : Theme.rCard,
      bottomLeadingRadius: phone ? 0 : Theme.rCard,
      bottomTrailingRadius: phone ? 0 : Theme.rCard,
      topTrailingRadius: phone ? 30 : Theme.rCard,
      style: .continuous)
  }

  /** `rise` (from below) or `drop` (from above); phones always rise. */
  private var keyframes: CSSKeyframes {
    if L.phone { return .rise }
    switch placement {
    case .bottom, .diag: return .rise
    case .topLeft, .side: return .drop
    }
  }

  /** `width: min(…)` of each variant; phones span the screen. */
  private var width: CGFloat? {
    if L.phone { return nil }
    switch placement {
    case .bottom, .diag: return min(560, L.vw - 2 * L.gap - L.sal - L.sar)
    case .topLeft: return min(400, L.vw - 2 * L.gap)
    case .side: return min(300, L.vw - 2 * L.gap)
    }
  }

  private var maxHeight: CGFloat {
    if L.phone {
      switch placement {
      case .bottom: return 0.78 * L.vh
      case .side: return 0.62 * L.vh
      case .topLeft: return 0.86 * L.vh
      case .diag: return min(0.78 * L.vh, L.vh - (L.sat + L.gap + 62))
      }
    }
    switch placement {
    case .bottom, .diag: return min(0.68 * L.vh, L.vh - L.sat - L.sab - L.dockH - 96)
    case .topLeft, .side: return L.vh - L.sat - L.sab - 62 - L.dockH - 4 * L.gap
    }
  }

  private var alignment: Alignment {
    if L.phone { return placement == .diag ? .top : .bottom }
    switch placement {
    case .bottom: return .bottom
    case .topLeft: return .topLeading
    case .side: return .topTrailing
    case .diag: return .top
    }
  }

  /** `top`, `bottom`, `left`, `right` of the variant. */
  private var edgeInsets: EdgeInsets {
    if L.phone {
      return EdgeInsets(top: placement == .diag ? L.sat + L.gap + 62 : 0, leading: 0, bottom: 0, trailing: 0)
    }
    switch placement {
    case .bottom:
      return EdgeInsets(top: 0, leading: 0, bottom: L.sab + L.gap + L.dockH + 12, trailing: 0)
    case .topLeft:
      return EdgeInsets(top: L.sat + L.gap + 62, leading: L.sal + L.gap, bottom: 0, trailing: 0)
    case .side:
      return EdgeInsets(top: L.sat + L.gap + 62, leading: 0, bottom: 0, trailing: L.sar + L.gap)
    case .diag:
      return EdgeInsets(top: L.sat + L.gap + 62, leading: 0, bottom: 0, trailing: 0)
    }
  }

  private func wireDrag() {
    let phone = L.phone
    drag.changed = { v in
      guard phone, !dismissing else { return }
      let dy = v.translation.height
      // Follow the finger down; resist going up.
      var t = Transaction()
      t.disablesAnimations = true
      withTransaction(t) { dragY = dy > 0 ? dy : dy * 0.12 }
    }
    drag.ended = { v in
      guard phone, !dismissing else { return }
      let dy = v.translation.height
      let vel = v.velocity.height / 1000  // px per ms, as the hook measures it
      let h = sheetH
      if vel > 0.5 || (dy > 0 && dy > h * 0.3) {
        dismissing = true
        withAnimation(Theme.outCurve(DISMISS_MS / 1000)) { dragY = h }
        DispatchQueue.main.asyncAfter(deadline: .now() + (DISMISS_MS - 40) / 1000) { onClose() }
      } else {
        withAnimation(Theme.springCurve(0.34)) { dragY = 0 }
      }
    }
  }
}

/**
 * CSS `max-height` with `height: auto`: as tall as the content, never taller than `max`. (`.frame(maxHeight:)`
 * would grow to whatever the parent offers, stretching every sheet to its limit.)
 */
struct CapHeight: ViewModifier {
  var max: CGFloat
  func body(content: Content) -> some View { CapHeightLayout(max: max) { content } }
}

private struct CapHeightLayout: Layout {
  var max: CGFloat

  private func childProposal(_ p: ProposedViewSize) -> ProposedViewSize {
    ProposedViewSize(width: p.width, height: Swift.min(p.height ?? max, max))
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard let child = subviews.first else { return .zero }
    let s = child.sizeThatFits(childProposal(proposal))
    return CGSize(width: s.width, height: Swift.min(s.height, max))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(
      at: bounds.origin, anchor: .topLeading, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
  }
}

/* ------------------------------------------------------------ body */

/**
 * `.sheet .body`: the part of a sheet that scrolls when the sheet reaches its
 * max-height; otherwise as tall as its content.
 */
struct SheetScrollBody<Content: View>: View {
  var padding: EdgeInsets
  @ViewBuilder var content: () -> Content
  @State private var contentH: CGFloat = 0

  init(padding: EdgeInsets = EdgeInsets(top: 6, leading: 22, bottom: 22, trailing: 22),
       @ViewBuilder content: @escaping () -> Content) {
    self.padding = padding
    self.content = content
  }

  var body: some View {
    ScrollView(.vertical) {
      content()
        .padding(padding)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentH = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(maxHeight: contentH)
  }
}

/* ------------------------------------------------------------ shared bits */

/** `.sheet h4` / `.lookpanel .head`: a small grey heading. */
struct SheetHeading: View {
  var text: String
  var body: some View {
    Text(text)
      .font(Theme.font(12))
      .tracking(Theme.tracking(12, em: -0.006))
      .foregroundStyle(Theme.text2)
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/** `.btn.label`: a pill with a fill, 44 pt high. */
struct LabelButton: View {
  var title: String
  var primary = false
  var height: CGFloat = Theme.control
  var action: () -> Void
  @State private var hover = false

  var body: some View {
    Button(action: action) {
      Text(title)
        .font(Theme.font(14))
        .tracking(Theme.tracking(14, em: -0.006))
        .foregroundStyle(primary ? Color.black : Theme.text)
        .padding(.horizontal, primary ? 20 : 12)
        .frame(minWidth: height, minHeight: height, maxHeight: height)
        .background(
          Capsule().fill(
            primary
              ? (hover ? Color(hex: "#e8e8e8") : Color.white)
              : (hover ? Theme.fill2 : Theme.fill)))
        .contentShape(Capsule())
    }
    .buttonStyle(PressScale())
    .onHover { hover = $0 }
    .animation(.linear(duration: Theme.tFast), value: hover)
  }
}

/** `.btn.icon.label`: a round button with a fill and a 21 pt icon. */
struct RoundIconButton: View {
  var icon: IconName
  var label: String
  var size: CGFloat = Theme.control
  var action: () -> Void
  @State private var hover = false

  var body: some View {
    Button(action: action) {
      Icon(icon)
        .foregroundStyle(Theme.text)
        .frame(width: size, height: size)
        .background(Circle().fill(hover ? Theme.fill2 : Theme.fill))
        .contentShape(Circle())
    }
    .buttonStyle(PressScale())
    .onHover { hover = $0 }
    .animation(.linear(duration: Theme.tFast), value: hover)
    .accessibilityLabel(Text(label))
  }
}
