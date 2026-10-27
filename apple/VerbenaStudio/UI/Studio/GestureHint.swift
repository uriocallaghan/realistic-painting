import SwiftUI

/** `@keyframes tap` (1.6 s) and `@keyframes nudge` (1.8 s), each step on --out. */
private struct FingerDot: View {
  var tap: Bool
  private static let out = UnitCurve.bezier(startControlPoint: UnitPoint(x: 0.22, y: 1), endControlPoint: UnitPoint(x: 0.36, y: 1))

  private struct Pose {
    var scale: Double = 1
    var opacity: Double = 1
    var x: Double = -4
  }

  var body: some View {
    Circle()
      .fill(.white)
      .frame(width: 12, height: 12)
      .keyframeAnimator(initialValue: Pose(x: tap ? 0 : -4), repeating: true) { v, p in
        v.scaleEffect(p.scale).opacity(p.opacity).offset(x: p.x)
      } keyframes: { _ in
        // tap: 0 → 40% → 100% of 1.6 s; nudge: 0 → 50% → 100% of 1.8 s
        let d1 = tap ? 0.64 : 0.9
        let d2 = tap ? 0.96 : 0.9
        KeyframeTrack(\.scale) {
          LinearKeyframe(tap ? 0.62 : 1, duration: d1, timingCurve: Self.out)
          LinearKeyframe(1, duration: d2, timingCurve: Self.out)
        }
        KeyframeTrack(\.opacity) {
          LinearKeyframe(tap ? 0.5 : 1, duration: d1, timingCurve: Self.out)
          LinearKeyframe(1, duration: d2, timingCurve: Self.out)
        }
        KeyframeTrack(\.x) {
          LinearKeyframe(tap ? 0 : 4, duration: d1, timingCurve: Self.out)
          LinearKeyframe(tap ? 0 : -4, duration: d2, timingCurve: Self.out)
        }
      }
  }
}

/** One row of the cheat sheet: how many fingers, tap or drag, and what it does. */
private struct Row: View {
  var fingers: Int
  var tap = false
  var title: String
  var sub: String

  var body: some View {
    HStack(spacing: 14) {
      HStack(spacing: 6) {
        ForEach(0..<fingers, id: \.self) { _ in FingerDot(tap: tap) }
      }
      .frame(width: 64, height: 36)
      .background(Capsule().fill(Theme.fill))
      .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 0) {
        Text(title).font(Theme.font(15)).foregroundStyle(Theme.text)
        Text(sub).font(Theme.font(13, weight: .regular)).foregroundStyle(Theme.text2)
      }
      .lineSpacing(0)
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: .combine)
  }
}

/**
 * The touch gestures, once, the first time the studio opens on a touch device
 * (and again from the menu). Dismissed by the button, by the first
 * two-finger gesture or by painting.
 */
struct GestureHint: View {
  var fingerPaints: Bool
  var onDismiss: () -> Void

  @Environment(\.studioLayout) private var L

  var body: some View {
    VStack(spacing: 0) {
      VStack(spacing: 10) {
        if fingerPaints {
          Row(fingers: 1, title: "Paint", sub: "Drag with one finger")
        } else {
          Row(fingers: 1, title: "Move the canvas", sub: "Drag with one finger")
        }
        Row(fingers: 2, title: "Move, zoom, rotate", sub: "Two fingers")
        Row(fingers: 2, tap: true, title: "Undo", sub: "Tap with two fingers")
        Row(fingers: 3, tap: true, title: "Redo", sub: "Tap with three fingers")
      }
      .padding(.bottom, 12)
      Button(action: onDismiss) {
        Text("Got it")
          .font(Theme.font(14))
          .padding(.horizontal, 20)
          .frame(maxWidth: .infinity, minHeight: 46, maxHeight: 46)
      }
      .buttonStyle(ChromeButtonStyle(primary: true))
    }
    .padding(EdgeInsets(top: 16, leading: 16, bottom: 14, trailing: 16))
    .frame(width: min(330, L.vw - 2 * L.gap - L.sal - L.sar))
    .glassCard(strong: true)
    .cssAppear(.drop)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Gestures")
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .padding(.top, L.sat + L.gap + L.control + 22)
    .zIndex(25)
  }
}
