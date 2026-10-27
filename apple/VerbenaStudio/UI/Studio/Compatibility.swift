import SwiftUI

/**
 * Why the studio cannot start: no GPU the engine can use, or an engine that failed to initialise. The web asks
 * for WebGPU; the native app runs on Metal, so the text speaks of the device instead of the browser.
 */
struct Compatibility: View {
  enum Reason { case unsupported, error }
  var reason: Reason
  var message: String? = nil

  @Environment(\.studioLayout) private var L

  private func p(_ s: Text) -> some View {
    s.font(Theme.font(14, weight: .regular))
      .foregroundStyle(Theme.text2)
      .lineSpacing(14 * 0.5)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.vertical, 7)
  }

  private func b(_ s: String) -> Text {
    Text(s).foregroundStyle(Theme.text).fontWeight(.medium)
  }

  var body: some View {
    GeometryReader { geo in
      ZStack {
        Theme.bg
        VStack(alignment: .leading, spacing: 0) {
          Text(reason == .unsupported ? "Verbena Studio needs Metal" : "The studio could not start")
            .font(Theme.font(26))
            .tracking(Theme.tracking(26, em: -0.025))
            .foregroundStyle(Theme.text)
            .padding(.bottom, 12 - 7)
          if reason == .unsupported {
            p(Text("Verbena Studio simulates oil paint on the GPU. This device does not offer the Metal features the physical engine needs, so it cannot run here — and we would rather tell you than fake it."))
            VStack(alignment: .leading, spacing: 0) {
              p(Text("• \(b("iPhone / iPad:")) iOS 26 or iPadOS 26 (or later)."))
              p(Text("• \(b("Mac:")) macOS 26 on Apple silicon."))
            }
            .padding(.leading, 18)
          } else {
            p(Text("Metal is available but the engine failed to initialise."))
            if let message {
              Text(message)
                .font(Theme.mono(12))
                .foregroundStyle(Theme.text)
                .textSelection(.enabled)
                .padding(.vertical, 7)
            }
            p(Text("Quit and reopen the app. If it persists, the device may be low on GPU memory."))
          }
        }
        .padding(32)
        .frame(width: min(520, geo.size.width - 32), alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Theme.rCard, style: .continuous).fill(Theme.fill))
      }
    }
    .ignoresSafeArea()
  }
}
