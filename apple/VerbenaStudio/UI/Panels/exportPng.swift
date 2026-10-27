/**
 * exportPng.ts: encode RGBA pixels to PNG and hand them to the OS — the share
 * sheet on iPhone and iPad, a save panel on the Mac (the web's download).
 * Returns when the sheet or panel is dismissed: true when the image went somewhere, false when cancelled.
 *
 *     let px = await engine.exportPixels()
 *     try await exportPng(px, "\(title).png")
 */
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

#if os(iOS)
  import UIKit
#else
  import AppKit
#endif

struct ExportPngError: Error, CustomStringConvertible {
  var description: String
}

/** PNG bytes of straight-alpha sRGB RGBA pixels. */
func encodePng(width: Int, height: Int, data: [UInt8]) throws -> Data {
  guard let img = panelCGImage(width: width, height: height, data: data) else {
    throw ExportPngError(description: "2D context unavailable")
  }
  let out = NSMutableData()
  guard let dest = CGImageDestinationCreateWithData(out as CFMutableData, UTType.png.identifier as CFString, 1, nil)
  else { throw ExportPngError(description: "PNG encoding failed") }
  CGImageDestinationAddImage(dest, img, nil)
  guard CGImageDestinationFinalize(dest) else { throw ExportPngError(description: "PNG encoding failed") }
  return out as Data
}

@MainActor
@discardableResult
func exportPng(_ px: ImagePixels, _ filename: String) async throws -> Bool {
  let png = try encodePng(width: px.width, height: px.height, data: px.data)
  #if os(iOS)
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("export", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let url = dir.appendingPathComponent(filename)
    try png.write(to: url, options: .atomic)
    return await presentShareSheet(url)
  #else
    let panel = NSSavePanel()
    panel.nameFieldStringValue = filename
    panel.allowedContentTypes = [.png]
    panel.canCreateDirectories = true
    let response: NSApplication.ModalResponse
    if let window = NSApp.keyWindow ?? NSApp.mainWindow {
      response = await withCheckedContinuation { cont in
        panel.beginSheetModal(for: window) { cont.resume(returning: $0) }
      }
    } else {
      response = panel.runModal()
    }
    guard response == .OK, let url = panel.url else { return false }
    try png.write(to: url, options: .atomic)
    return true
  #endif
}

#if os(iOS)
  /** UIActivityViewController over the frontmost controller; on iPad it points at the top bar's export button. */
  @MainActor
  private func presentShareSheet(_ url: URL) async -> Bool {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    guard let window = scene?.windows.first(where: \.isKeyWindow) ?? scene?.windows.first,
      var top = window.rootViewController
    else { return false }
    while let next = top.presentedViewController { top = next }
    return await withCheckedContinuation { (cont: CheckedContinuation<Bool, Never>) in
      let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
      vc.completionWithItemsHandler = { _, completed, _, _ in cont.resume(returning: completed) }
      if let pop = vc.popoverPresentationController {
        let b = window.bounds
        let inset = window.safeAreaInsets
        pop.sourceView = window
        pop.sourceRect = CGRect(x: b.maxX - inset.right - 12 - 44, y: inset.top + 12, width: 44, height: 44)
        pop.permittedArrowDirections = [.up]
      }
      top.present(vc, animated: true)
    }
  }
#endif
