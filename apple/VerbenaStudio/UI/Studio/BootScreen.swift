import SwiftUI

/** A white dot that breathes while the engine starts (`.boot .mark`, `@keyframes breathe`). */
struct BootScreen: View {
  var body: some View {
    ZStack {
      Theme.bg
      Circle()
        .fill(.white)
        .frame(width: 22, height: 22)
        .phaseAnimator([false, true]) { v, on in
          v.scaleEffect(on ? 0.6 : 1).opacity(on ? 0.5 : 1)
        } animation: { _ in
          Theme.outCurve(1.4)
        }
        .accessibilityLabel("Loading Verbena Studio")
    }
    .ignoresSafeArea()
    .accessibilityAddTraits(.updatesFrequently)
  }
}
