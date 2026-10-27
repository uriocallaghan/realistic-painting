/**
 * The tool drawings are vector radiographs with blur filters: lovely, but slow to draw, and they would be drawn
 * again whenever the box opens, rises or a tool moves. So each drawing is turned into a bitmap once, at the
 * exact device size it is shown at, in idle time, and the picker only ever shows bitmaps. Nothing here knows the
 * tools: a new image set in `Assets.xcassets/Tools` is picked up as it is.
 */
import CoreGraphics
import SwiftUI

/** The vector drawing of a tool, from the asset catalog (`packages/app/public/tools/<id>.svg`). */
func toolSrc(_ id: String) -> Image { Image("Tools/\(id)") }

/** Every drawing is 60 × 300 mm. */
private let ART_W: Double = 60
private let ART_H: Double = 300

/**
 * Where a tool holds its colour: `from` to `to` mm down its frame. A brush is loaded at the tips, the paint
 * thinning out towards the ferrule; a stick (`solid`) is the colour all through, up to its wrapper.
 */
struct Load: Equatable {
  var from: Double
  var to: Double
  var solid: Bool = false
}

/**
 * A drawing as shown: `src` is the tool, `mask` where the colour lies on it. The colour itself is laid on top
 * (see `ArtImg`), so a new colour is drawn at once, with no bitmap to make. `src` nil: no bitmap yet, the vector
 * drawing stands in.
 */
struct Art {
  var id: String
  var crop: Double
  var src: CGImage?
  var mask: CGImage?
}

/**
 * The latest bitmap of each drawing and crop, whatever its size. The dock's button and the box crop the same
 * drawing differently, so each keeps its own.
 */
@Observable
@MainActor
final class ToolArtStore {
  static let shared = ToolArtStore()

  /** Bumped whenever a bitmap is ready: views that read it re-render (`useToolArt`). */
  private(set) var version = 0
  /** min(3, devicePixelRatio): set by the studio from the display scale. */
  @ObservationIgnored var dpr: Double = 2

  private struct Raster { var key: String; var img: CGImage; var mask: CGImage? }
  private struct Job { var id: String; var family: String; var key: String; var w: Int; var h: Int; var crop: Double; var load: Load? }

  @ObservationIgnored private var rasters: [String: Raster] = [:]
  /** Bitmaps still to make, most wanted first. */
  @ObservationIgnored private var queue: [Job] = []
  @ObservationIgnored private var pending = Set<String>()
  @ObservationIgnored private var failed = Set<String>()
  @ObservationIgnored private var running = false

  /**
   * A drawing shown `cssW` pt wide, of which only the top `cropMm` mm can be seen, with the mask of its `load`
   * if given. Returns its bitmap; until that is made, a bitmap of it at another size, and failing that the
   * vector drawing itself.
   */
  func art(_ id: String, _ cssW: Double, _ cropMm: Double, urgent: Bool = false, load: Load? = nil) -> Art {
    _ = version
    let crop = cropOf(cropMm)
    let w = max(1, Int((cssW * dpr).rounded()))
    let h = max(1, Int((Double(w) * crop / ART_W).rounded()))
    let family = "\(id)#\(crop)"
    // A new size makes a new bitmap, but the old one stands in until it is ready.
    let key = "\(family)@\(w)"
    let have = rasters[family]
    if have?.key != key && !failed.contains(id) {
      if !pending.contains(key) {
        // A bitmap of this drawing at a size since changed is no longer wanted.
        for i in stride(from: queue.count - 1, through: 0, by: -1) where queue[i].family == family {
          pending.remove(queue.remove(at: i).key)
        }
        pending.insert(key)
        let job = Job(id: id, family: family, key: key, w: w, h: h, crop: crop, load: load)
        if urgent { queue.insert(job, at: 0) } else { queue.append(job) }
        pump()
      } else if urgent, let i = queue.firstIndex(where: { $0.key == key }), i > 0 {
        queue.insert(queue.remove(at: i), at: 0)
      }
    }
    return Art(id: id, crop: crop, src: have?.img, mask: have?.mask)
  }

  private func pump() {
    if running { return }
    guard !queue.isEmpty else { return }
    let job = queue.removeFirst()
    running = true
    // In idle time: after the current frame.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.016) { [weak self] in
      guard let self else { return }
      Task { @MainActor in
        if let r = await self.make(job) {
          self.rasters[job.family] = r
        } else {
          self.failed.insert(job.id)
        }
        self.pending.remove(job.key)
        self.running = false
        self.version += 1
        self.pump()
      }
    }
  }

  private func make(_ job: Job) async -> Raster? {
    // Only the part of the drawing that can be seen: the rest of the handle is behind the dock.
    let fullH = Double(job.h) * ART_H / job.crop
    let content = toolSrc(job.id)
      .resizable()
      .frame(width: CGFloat(job.w), height: CGFloat(fullH))
      .frame(width: CGFloat(job.w), height: CGFloat(job.h), alignment: .top)
      .clipped()
    let renderer = ImageRenderer(content: content)
    renderer.scale = 1
    guard let drawn = renderer.cgImage else { return nil }
    let w = job.w, h = job.h, load = job.load, crop = job.crop
    return await Task.detached(priority: .utility) { () -> Raster? in
      guard let ctx = rgbaContext(w, h) else { return nil }
      ctx.draw(drawn, in: CGRect(x: 0, y: 0, width: w, height: h))
      var mask: CGImage? = nil
      if let load {
        mask = splitLoad(ctx, w, h, Double(h) / crop, load)
      }
      guard let img = ctx.makeImage() else { return nil }
      return Raster(key: job.key, img: img, mask: mask)
    }.value
  }
}

private func rgbaContext(_ w: Int, _ h: Int) -> CGContext? {
  CGContext(
    data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
    space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
}

/**
 * Splits the loaded part of the drawing into what stays whatever the colour, left in `g`, and a mask of how much
 * of the colour shows, returned. The film's density (its alpha) stays the drawing's, denser where the paint sits;
 * the brightest parts keep a glint, so a dark colour still reads on the film.
 *
 * With paint colour C, the loaded pixel is, premultiplied, at·(B(1−k) + k·g) + at·k(1−g)·C: a part without C and
 * a part that is C times a mask M. So the base keeps alpha at − M, the mask is M, and the two added together
 * (`plusLighter`) give the loaded tool exactly, in any colour.
 */
private func splitLoad(_ g: CGContext, _ w: Int, _ hPx: Int, _ pxPerMm: Double, _ t: Load) -> CGImage? {
  guard let mg = rgbaContext(w, hPx), let d = g.data, let m = mg.data else { return nil }
  let d8 = d.bindMemory(to: UInt8.self, capacity: w * hPx * 4)
  let m8 = m.bindMemory(to: UInt8.self, capacity: w * hPx * 4)
  // Rows run top-down in the bitmap memory of a CGContext.
  let y0 = max(0, Int(floor(t.from * pxPerMm)))
  let y1 = min(hPx, Int(ceil(t.to * pxPerMm)))
  if y1 <= y0 { return mg.makeImage() }
  // A brush is full for its first 60%, then thins to nothing at the ferrule; a stick fades only over its last mm.
  let full = t.solid ? Double(y1) - 1.5 * pxPerMm : Double(y0) + 0.6 * Double(y1 - y0)
  for y in y0..<y1 {
    let yd = Double(y)
    let k = yd < full ? 1 : 1 - (yd - full) / (Double(y1) - full)
    var i = y * w * 4
    for _ in 0..<w {
      let A = d8[i + 3]
      if A != 0 {
        let a = Double(A) / 255
        let glint = 0.18 * a * a
        // Paint fills the gaps between the hairs: the denser the film already was, the more it closes up.
        let at = 1 - pow(1 - a, 1 + 2.5 * k)
        let cover = at * k * (1 - glint)
        let rest = at - cover
        for c in 0..<3 {
          // un-premultiply, as getImageData would give it
          let src = min(1, Double(d8[i + c]) / Double(A))
          let u = rest > 0 ? min(1, at * (src * (1 - k) + k * glint) / rest) : 0
          d8[i + c] = UInt8((u * rest * 255).rounded())
        }
        d8[i + 3] = UInt8((255 * rest).rounded())
        let mv = UInt8((255 * cover).rounded())
        m8[i] = mv; m8[i + 1] = mv; m8[i + 2] = mv; m8[i + 3] = mv
      }
      i += 4
    }
  }
  return mg.makeImage()
}

/** Crops come in 10 mm steps, so a slightly different dock reuses the bitmap it has while a sharper one is made. */
func cropOf(_ mm: Double) -> Double { min(ART_H, max(10, ceil(mm / 10) * 10)) }

/** How tall, in pt, the cropped drawing of `toolArt` is. */
func artHeight(_ cssW: Double, _ cropMm: Double) -> Double { cssW * cropOf(cropMm) / ART_W }

/** `toolArt(id, cssW, cropMm, urgent, load)` of toolArt.ts. */
@MainActor
func toolArt(_ id: String, _ cssW: Double, _ cropMm: Double, _ urgent: Bool = false, _ load: Load? = nil) -> Art {
  ToolArtStore.shared.art(id, cssW, cropMm, urgent: urgent, load: load)
}

/**
 * A tool's bitmap, with the colour laid over its mask (`.toolart`): a new colour costs nothing. Sized by its
 * frame.
 */
struct ArtImg: View {
  var art: Art
  var hex: String? = nil

  var body: some View {
    ZStack(alignment: .top) {
      if let src = art.src {
        Image(decorative: src, scale: 1).resizable().interpolation(.high)
      } else {
        // No bitmap yet: the vector drawing, cropped to the same top part of its frame.
        GeometryReader { geo in
          toolSrc(art.id)
            .resizable()
            .frame(width: geo.size.width, height: geo.size.width * ART_H / ART_W)
            .frame(width: geo.size.width, height: geo.size.height, alignment: .top)
            .clipped()
        }
      }
      if let mask = art.mask, let hex {
        Color(hex: hex)
          .mask(Image(decorative: mask, scale: 1).resizable())
          .blendMode(.plusLighter)
      }
    }
    .compositingGroup()
    .allowsHitTesting(false)
  }
}
