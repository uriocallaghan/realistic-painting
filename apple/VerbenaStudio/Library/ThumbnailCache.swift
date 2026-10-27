/**
 * Gallery thumbnails: decoded off the main thread, downsampled to the size
 * the card draws, kept in an NSCache keyed by file and version.
 */
import CoreGraphics
import Foundation
import ImageIO
import SwiftUI

final class ThumbnailCache: @unchecked Sendable {
  static let shared = ThumbnailCache()

  private final class Box {
    let image: CGImage
    init(_ image: CGImage) { self.image = image }
  }

  private let cache: NSCache<NSString, Box> = {
    let c = NSCache<NSString, Box>()
    c.countLimit = 300
    c.totalCostLimit = 192 * 1024 * 1024
    return c
  }()

  private static func key(_ url: URL, _ version: Double, _ maxPixel: Int) -> NSString {
    "\(url.path)#\(version)#\(maxPixel)" as NSString
  }

  func cached(_ url: URL, version: Double, maxPixel: Int) -> CGImage? {
    cache.object(forKey: Self.key(url, version, maxPixel))?.image
  }

  func load(_ url: URL, version: Double, maxPixel: Int) async -> CGImage? {
    if let hit = cached(url, version: version, maxPixel: maxPixel) { return hit }
    let image = await Task.detached(priority: .utility) { () -> CGImage? in
      // The file may be in iCloud Drive: read it coordinated.
      var data: Data?
      var err: NSError?
      NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: url, options: [], error: &err) { u in
        data = try? Data(contentsOf: u)
      }
      guard let data, let src = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
      let opts: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: maxPixel,
      ]
      return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary)
    }.value
    if let image {
      cache.setObject(Box(image), forKey: Self.key(url, version, maxPixel), cost: image.bytesPerRow * image.height)
    }
    return image
  }
}

/** A painting's thumbnail at its real aspect ratio; a quiet blank canvas until it loads. */
struct ThumbnailImage: View {
  let url: URL?
  let version: Double
  let aspect: Double
  var maxPixel: Int = 640

  @State private var image: CGImage?

  var body: some View {
    ZStack {
      if let image {
        Image(decorative: image, scale: 1)
          .resizable()
          .interpolation(.high)
          .aspectRatio(contentMode: .fill)
          .transition(.opacity)
      } else {
        Rectangle().fill(Theme.fill)
      }
    }
    .aspectRatio(aspect, contentMode: .fit)
    .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
    .animation(.easeOut(duration: Theme.tMed), value: image != nil)
    .task(id: "\(url?.path ?? "")#\(version)") {
      guard let url else { image = nil; return }
      if let hit = ThumbnailCache.shared.cached(url, version: version, maxPixel: maxPixel) {
        image = hit
        return
      }
      let loaded = await ThumbnailCache.shared.load(url, version: version, maxPixel: maxPixel)
      if !Task.isCancelled, let loaded { image = loaded }
    }
  }
}
