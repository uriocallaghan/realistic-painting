import SwiftUI

/**
 * Where the brush cursor is: positioned from PointerCapture's hover callback. A store of its own, so a pointer
 * move redraws the ring alone, never the chrome.
 */
@Observable
@MainActor
final class BrushCursorState {
  var visible = false
  /** Top-left of the ring and its diameter, in pt. */
  var x: CGFloat = 0
  var y: CGFloat = 0
  var d: CGFloat = 4
}

/**
 * A thin ring showing the brush footprint under a mouse or a hovering pencil.
 */
struct BrushCursor: View {
  var state: BrushCursorState

  var body: some View {
    Circle()
      .fill(.clear)
      // box-shadow: 0 0 0 1px rgba(255,255,255,.85), 0 0 0 2px rgba(0,0,0,.35)
      .background(Circle().strokeBorder(.white.opacity(0.85), lineWidth: 1).padding(-1))
      .background(Circle().strokeBorder(.black.opacity(0.35), lineWidth: 1).padding(-2))
      .frame(width: state.d, height: state.d)
      .offset(x: state.x, y: state.y)
      .opacity(state.visible ? 1 : 0)
      .animation(.easeInOut(duration: 0.12), value: state.visible)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .allowsHitTesting(false)
      .accessibilityHidden(true)
  }
}
