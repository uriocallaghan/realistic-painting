/**
 * Diagnostics.tsx: a plain-text report of the device, the GPU and the engine,
 * to copy into a bug report. Studio puts it in a `.sheet.diagsheet`:
 *
 *     SheetGestures(placement: .diag, onClose: close) { Diagnostics(engine: engine, onClose: close) }
 */
import Metal
import SwiftUI

#if os(iOS)
  import UIKit
#else
  import AppKit
#endif

/** The web's `DiagnosticEvent.kind` strings. */
private func kindName(_ k: DiagnosticEvent.Kind) -> String {
  switch k {
  case .info: return "info"
  case .shaderWarning: return "shader-warning"
  case .shaderError: return "shader-error"
  case .error: return "error"
  case .lost: return "lost"
  }
}

private func jsonish(_ v: Any) -> String {
  if let s = v as? String { return s }
  if JSONSerialization.isValidJSONObject(v),
    let d = try? JSONSerialization.data(withJSONObject: v, options: [.sortedKeys]),
    let s = String(data: d, encoding: .utf8)
  {
    return s
  }
  return String(describing: v)
}

@MainActor
func collectDiagnostics(_ engine: Engine?, _ extra: [String: Any] = [:]) -> String {
  let info = Bundle.main.infoDictionary ?? [:]
  let version = info["CFBundleShortVersionString"] as? String ?? ""
  let build = info["CFBundleVersion"] as? String ?? ""
  let os = ProcessInfo.processInfo.operatingSystemVersionString
  var lines: [String] = ["Verbena Studio \(version) (\(build))"]
  #if os(iOS)
    let dev = UIDevice.current
    let screen = UIScreen.main
    lines.append("device: \(dev.model) · \(dev.systemName) \(dev.systemVersion) · \(os)")
    lines.append(
      "metal: \(MTLCreateSystemDefaultDevice() != nil ? "present" : "absent") · idiom: \(dev.userInterfaceIdiom == .pad ? "pad" : dev.userInterfaceIdiom == .phone ? "phone" : "other")"
    )
    lines.append(
      "screen: \(Int(screen.bounds.width))×\(Int(screen.bounds.height)) @\(screen.scale) · touch"
    )
  #else
    lines.append("device: Mac · macOS \(os)")
    lines.append("metal: \(MTLCreateSystemDefaultDevice() != nil ? "present" : "absent")")
    if let s = NSScreen.main {
      lines.append("screen: \(Int(s.frame.width))×\(Int(s.frame.height)) @\(s.backingScaleFactor)")
    }
  #endif
  for k in extra.keys.sorted() { lines.append("\(k): \(jsonish(extra[k]!))") }
  if let engine {
    let a = engine.caps.adapter
    lines.append("adapter: \(a.vendor) \(a.architecture) \(a.description)\(a.isFallback ? " (fallback)" : "")")
    lines.append(
      "features: timestamp-query \(engine.caps.timestampQuery), shader-f16 \(engine.caps.shaderF16)")
    lines.append("limits: \(String(describing: engine.caps.limits))")
    lines.append(
      "document: \(engine.doc.canvas.width)×\(engine.doc.canvas.height) · \(engine.doc.strokes.count) strokes · lost: \(engine.deviceLost ?? "no")"
    )
    lines.append(
      "stats: fps \(engine.stats.fps), frame \(String(format: "%.2f", engine.stats.frameMs)) ms, gpu mem \(String(format: "%.0f", Double(engine.stats.gpuMemoryBytes) / 1048576)) MB"
    )
    let d = engine.diagnostics
    lines.append("gpu events (\(d.events.count), errors \(d.errorCount)):")
    // Event times are CACurrentMediaTime(); shown as UTC clock time like toISOString().slice(11, 19).
    let now = CACurrentMediaTime()
    let fmt = DateFormatter()
    fmt.dateFormat = "HH:mm:ss"
    fmt.timeZone = TimeZone(identifier: "UTC")
    for e in d.events {
      let t = Date().addingTimeInterval(e.time - now)
      lines.append("  [\(kindName(e.kind))] \(fmt.string(from: t)) \(e.message)")
    }
  }
  return lines.joined(separator: "\n")
}

struct Diagnostics: View {
  let engine: Engine?
  var extra: [String: Any]? = nil
  var onClose: (() -> Void)? = nil

  @State private var copied = false

  var body: some View {
    let text = collectDiagnostics(engine, extra ?? [:])
    VStack(alignment: .leading, spacing: 0) {
      // .diag header
      HStack(spacing: 8) {
        Text("Diagnostics")
          .font(Theme.font(19))
          .tracking(Theme.tracking(19, em: -0.02))
          .foregroundStyle(Theme.text)
        Spacer(minLength: 0)
        HStack(spacing: 6) {
          LabelButton(title: copied ? String(localized: "Copied") : String(localized: "Copy")) {
            copy(text)
          }
          if let onClose {
            LabelButton(title: String(localized: "Close"), action: onClose)
              .accessibilityLabel(Text("Close"))
          }
        }
      }
      .padding(EdgeInsets(top: 18, leading: 22, bottom: 8, trailing: 14))
      .sheetDragHandle()

      // .diag pre
      SheetScrollBody(padding: EdgeInsets(top: 8, leading: 22, bottom: 22, trailing: 22)) {
        Text(verbatim: text)
          .font(Theme.mono(11))
          .lineSpacing(11 * 0.5)
          .foregroundStyle(Theme.text2)
          .textSelection(.enabled)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .accessibilityIdentifier("diagnostics")
  }

  private func copy(_ text: String) {
    #if os(iOS)
      UIPasteboard.general.string = text
    #else
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(text, forType: .string)
    #endif
    copied = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { copied = false }
  }
}
