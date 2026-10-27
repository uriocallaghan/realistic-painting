// App-icon proposals for Verbena Studio: Bauhaus and brutalist marks (circles, squares, triangles, half
// and quarter circles and bars set on a 6 × 6 grid, parted by a white gutter), each painted in one
// continuous colour field taken from the icons of Duna, Norah Studio and Kanban themselves:
//   Duna    — the orange and amber of its disc, read out of its own AppIcon.png
//   Norah   — the #009DFF to white ramp of its mark, with its inner shadow (from its mark.svg)
//   Kanban  — the orange plate with its rising blue light, read out of its AppIcon.icns with the
//             asterisk and its shadow taken out and the colour under them filled back in
// The original grain is smoothed away and laid back evenly at each icon's own measured strength,
// so it stays one size wherever the field is stretched.
//
//     swiftc -O make-proposals.swift -o /tmp/make-proposals && /tmp/make-proposals <out-dir>
import AppKit
import CoreImage

let out = URL(fileURLWithPath: CommandLine.arguments[1])
let home = FileManager.default.homeDirectoryForCurrentUser.path + "/Documents/Claude Code"
let dunaIcon = home + "/BSC Parakeet/SubtitolLive/iOS/SubtitolLiveiOS/Assets.xcassets/AppIcon.appiconset/AppIcon.png"
let kanbanIcon = home + "/Kanban App/Resources/AppIcon.icns"

let N = 1024
let side = CGFloat(N)
let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
let plate = CGColor(srgbRed: 0.984, green: 0.984, blue: 0.984, alpha: 1)
let ci = CIContext(options: [.workingColorSpace: NSNull(), .outputColorSpace: NSNull()])

var seed: UInt64 = 0x2545F4914F6CDD1D
func uniform() -> Double {
  seed = seed &* 6364136223846793005 &+ 1442695040888963407
  return (Double(seed >> 11) + 0.5) / Double(1 << 53)
}
func gauss() -> Double { sqrt(-2 * log(uniform())) * cos(2 * .pi * uniform()) }

// MARK: pixels

/** An RGB image as doubles, 0…255, top row first. */
struct Pixels {
  var w: Int, h: Int
  var v: [Double]

  init(w: Int, h: Int) { self.w = w; self.h = h; v = [Double](repeating: 0, count: w * h * 3) }

  init(_ image: CGImage) {
    w = image.width; h = image.height
    var bytes = [UInt8](repeating: 0, count: w * h * 4)
    let ctx = CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: sRGB,
                        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    v = [Double](repeating: 0, count: w * h * 3)
    for i in 0..<(w * h) { for k in 0..<3 { v[i * 3 + k] = Double(bytes[i * 4 + k]) } }
  }

  func image(grain: Double = 0) -> CGImage {
    var bytes = [UInt8](repeating: 255, count: w * h * 4)
    for i in 0..<(w * h) {
      let l = grain * gauss()
      for k in 0..<3 {
        bytes[i * 4 + k] = UInt8(max(0, min(255, (v[i * 3 + k] + l + grain * 0.2 * gauss()).rounded())))
      }
    }
    let ctx = CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: sRGB,
                        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    return ctx.makeImage()!
  }
}

func blurred(_ image: CGImage, _ sigma: Double) -> CGImage {
  let src = CIImage(cgImage: image)
  return ci.createCGImage(src.clampedToExtent().applyingGaussianBlur(sigma: sigma).cropped(to: src.extent),
                          from: src.extent, format: .RGBA8, colorSpace: sRGB)!
}

/**
 * Fills the pixels where `known` is false from the ones around them (push-pull: average down a
 * pyramid counting only known pixels, then interpolate back up wherever a pixel was unknown).
 */
func fill(_ p: Pixels, known: [Bool]) -> Pixels {
  var levels: [(Pixels, [Double])] = [(p, known.map { $0 ? 1 : 0 })]
  while levels.last!.0.w > 4 {
    let (a, wa) = levels.last!
    let w = a.w / 2, h = a.h / 2
    var b = Pixels(w: w, h: h), wb = [Double](repeating: 0, count: w * h)
    for y in 0..<h {
      for x in 0..<w {
        var s = [0.0, 0.0, 0.0], t = 0.0
        for dy in 0..<2 { for dx in 0..<2 {
          let j = (y * 2 + dy) * a.w + x * 2 + dx
          t += wa[j]
          for k in 0..<3 { s[k] += a.v[j * 3 + k] * wa[j] }
        } }
        let i = y * w + x
        if t > 0 { for k in 0..<3 { b.v[i * 3 + k] = s[k] / t } }
        wb[i] = min(1, t)
      }
    }
    levels.append((b, wb))
  }
  // The coarsest level may still hold holes: they take the mean of what it knows.
  var (top, wt) = levels.removeLast()
  var mean = [0.0, 0.0, 0.0], n = 0.0
  for i in 0..<(top.w * top.h) where wt[i] > 0 { for k in 0..<3 { mean[k] += top.v[i * 3 + k] * wt[i] }; n += wt[i] }
  for i in 0..<(top.w * top.h) {
    for k in 0..<3 { top.v[i * 3 + k] = top.v[i * 3 + k] * wt[i] + mean[k] / n * (1 - wt[i]) }
    wt[i] = 1
  }
  levels.append((top, wt))
  for l in stride(from: levels.count - 2, through: 0, by: -1) {
    var (a, wa) = levels[l]
    let c = levels[l + 1].0
    for y in 0..<a.h {
      for x in 0..<a.w {
        let i = y * a.w + x
        if wa[i] >= 1 { continue }
        // Bilinear from the coarser level.
        let fx = min(Double(c.w - 1), max(0, (Double(x) + 0.5) / 2 - 0.5))
        let fy = min(Double(c.h - 1), max(0, (Double(y) + 0.5) / 2 - 0.5))
        let x0 = Int(fx), y0 = Int(fy), x1 = min(c.w - 1, x0 + 1), y1 = min(c.h - 1, y0 + 1)
        let tx = fx - Double(x0), ty = fy - Double(y0)
        for k in 0..<3 {
          let up = (c.v[(y0 * c.w + x0) * 3 + k] * (1 - tx) + c.v[(y0 * c.w + x1) * 3 + k] * tx) * (1 - ty)
            + (c.v[(y1 * c.w + x0) * 3 + k] * (1 - tx) + c.v[(y1 * c.w + x1) * 3 + k] * tx) * ty
          a.v[i * 3 + k] = a.v[i * 3 + k] * wa[i] + up * (1 - wa[i])
        }
        wa[i] = 1
      }
    }
    levels[l] = (a, wa)
  }
  return levels[0].0
}

// MARK: the three fields, each laid on the 652 pt box the marks fill (186…838)

let box = CGRect(x: 186, y: 186, width: 652, height: 652)

/** Draws `image`'s region `from` (top-left pixel coordinates) over the mark box of a 1024 field. */
func placed(_ image: CGImage, from: CGRect, grain: Double) -> CGImage {
  let g = CGContext(data: nil, width: N, height: N, bitsPerComponent: 8, bytesPerRow: 0, space: sRGB,
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  g.interpolationQuality = .high
  // Scale so that `from` lands on `box`; flip, since CG draws images bottom-up.
  let s = box.width / from.width
  let dst = CGRect(x: box.minX - from.minX * s, y: side - (box.minY - from.minY * s) - CGFloat(image.height) * s,
                   width: CGFloat(image.width) * s, height: CGFloat(image.height) * s)
  g.setFillColor(CGColor(gray: 0.5, alpha: 1))
  g.fill(CGRect(x: 0, y: 0, width: side, height: side))
  g.draw(image, in: dst)
  return Pixels(g.makeImage()!).image(grain: grain)
}

func load(_ path: String) -> CGImage {
  let img = NSImage(contentsOfFile: path)!
  let rep = img.representations.compactMap { $0 as? NSBitmapImageRep }.max { $0.pixelsWide < $1.pixelsWide }
  return rep?.cgImage ?? img.cgImage(forProposedRect: nil, context: nil, hints: nil)!
}

/** Duna: the disc's own colour, its corners filled out from the disc, grain smoothed away. */
let duna: CGImage = {
  let src = Pixels(load(dunaIcon))
  var known = [Bool](repeating: false, count: src.w * src.h)
  let k = Double(src.w) / 1024
  for y in 0..<src.h { for x in 0..<src.w {
    let dx = Double(x) / k - 512, dy = Double(y) / k - 512
    known[y * src.w + x] = dx * dx + dy * dy < 296 * 296
  } }
  let smooth = blurred(fill(src, known: known).image(), 5 * k)
  return placed(smooth, from: CGRect(x: 186 * k, y: 186 * k, width: 652 * k, height: 652 * k), grain: 4.3)
}()

/** Kanban: the plate without its asterisk, its shadow, or the dark outside the plate. */
let kanban: CGImage = {
  let src = Pixels(load(kanbanIcon))
  let k = Double(src.w) / 1024
  // The asterisk, grown well past its soft shadow.
  var glyph = Pixels(w: src.w, h: src.h)
  for i in 0..<(src.w * src.h) {
    let m = min(src.v[i * 3], src.v[i * 3 + 1], src.v[i * 3 + 2])
    let on: Double = m > 200 ? 255 : 0
    for c in 0..<3 { glyph.v[i * 3 + c] = on }
  }
  let grown = Pixels(blurred(glyph.image(), 34 * k))
  var known = [Bool](repeating: false, count: src.w * src.h)
  for y in 0..<src.h { for x in 0..<src.w {
    let i = y * src.w + x
    let mx = max(src.v[i * 3], src.v[i * 3 + 1], src.v[i * 3 + 2])
    // Well inside the plate's rounded square (100…924, corners of 185), clear of its dark rim.
    let qx = max(0, abs(Double(x) / k - 512) - (412 - 240)), qy = max(0, abs(Double(y) / k - 512) - (412 - 240))
    let inside = qx * qx + qy * qy < 216 * 216
    known[i] = inside && mx > 60 && grown.v[i * 3] < 3
  } }
  let smooth = blurred(fill(src, known: known).image(), 6 * k)
  return placed(smooth, from: CGRect(x: 100 * k, y: 100 * k, width: 824 * k, height: 824 * k), grain: 3.4)
}()

/** Norah: the mark's linear ramp, laid over the box as it is over the mark in mark.svg. */
let norah: CGImage = {
  let g = CGContext(data: nil, width: N, height: N, bitsPerComponent: 8, bytesPerRow: 0, space: sRGB,
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  // In mark.svg the mark spans 102.8…410.2 and the ramp runs (106.152, 101) → (459.151, 350.45).
  func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
    CGPoint(x: box.minX + (x - 102.8) / 307.4 * box.width, y: side - (box.minY + (y - 101.9) / 307.4 * box.height))
  }
  let ramp = CGGradient(colorsSpace: sRGB, colors: [CGColor(srgbRed: 0, green: 0x9D / 255.0, blue: 1, alpha: 1),
                                                    CGColor(gray: 1, alpha: 1)] as CFArray, locations: [0, 1])!
  g.drawLinearGradient(ramp, start: at(106.152, 101), end: at(459.151, 350.45),
                       options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
  return Pixels(g.makeImage()!).image(grain: 2.2)
}()

enum Paint: CaseIterable { case duna, norah, kanban }
func field(_ p: Paint) -> CGImage { switch p { case .duna: duna; case .norah: norah; case .kanban: kanban } }

// MARK: the Bauhaus grid

// Every mark is built on a 6 × 6 grid inside the same 652 pt square the Subtítol disc fills:
// rectangles, circles, half and quarter circles and triangles, set edge to edge.
let O: CGFloat = 186, u: CGFloat = 652 / 6
func P(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: O + x * u, y: O + y * u) }

func R(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGPath {
  CGPath(rect: CGRect(x: O + x * u, y: O + y * u, width: w * u, height: h * u), transform: nil)
}
func C(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGPath {
  CGPath(ellipseIn: CGRect(x: O + (x - r) * u, y: O + (y - r) * u, width: 2 * r * u, height: 2 * r * u), transform: nil)
}
/** A sector from `a` degrees through `sweep` degrees (0 = right, 90 = down). Half circles are 180, quarters 90. */
func S(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ a: CGFloat, _ sweep: CGFloat) -> CGPath {
  let p = CGMutablePath(), o = P(x, y)
  p.move(to: o)
  p.addArc(center: o, radius: r * u, startAngle: a * .pi / 180, endAngle: (a + sweep) * .pi / 180, clockwise: false)
  p.closeSubpath()
  return p
}
func up(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGPath { S(x, y, r, 180, 180) }
func down(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGPath { S(x, y, r, 0, 180) }
func right(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGPath { S(x, y, r, 270, 180) }
func left(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGPath { S(x, y, r, 90, 180) }
func T(_ pts: CGPoint...) -> CGPath {
  let p = CGMutablePath(); p.addLines(between: pts); p.closeSubpath(); return p
}
func turned(_ p: CGPath, _ deg: CGFloat, about o: CGPoint = P(3, 3)) -> CGPath {
  var t = CGAffineTransform(translationX: o.x, y: o.y).rotated(by: deg * .pi / 180).translatedBy(x: -o.x, y: -o.y)
  return p.copy(using: &t)!
}

/** A bar with round ends from one grid point to another, `w` units thick. */
func K(_ x0: CGFloat, _ y0: CGFloat, _ x1: CGFloat, _ y1: CGFloat, _ w: CGFloat) -> CGPath {
  let p = CGMutablePath(); p.addLines(between: [P(x0, y0), P(x1, y1)])
  return p.copy(strokingWithWidth: w * u, lineCap: .round, lineJoin: .round, miterLimit: 1)
}
/** A band of a ring between radii r0 and r1, from `a` degrees through `sweep`. */
func A(_ x: CGFloat, _ y: CGFloat, _ r0: CGFloat, _ r1: CGFloat, _ a: CGFloat, _ sweep: CGFloat) -> CGPath {
  S(x, y, r1, a, sweep).subtracting(C(x, y, r0))
}
func RR(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) -> CGPath {
  CGPath(roundedRect: CGRect(x: O + x * u, y: O + y * u, width: w * u, height: h * u), cornerWidth: r * u,
         cornerHeight: r * u, transform: nil)
}
/** A petal (vesica) from one point to another, `bulge` units wide at its middle. */
func V(_ x0: CGFloat, _ y0: CGFloat, _ x1: CGFloat, _ y1: CGFloat, _ bulge: CGFloat) -> CGPath {
  let a = P(x0, y0), b = P(x1, y1)
  let half = hypot(b.x - a.x, b.y - a.y) / 2, h = bulge * u / 2
  let r = (half * half + h * h) / (2 * h)
  let m = CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2)
  let nx = -(b.y - a.y) / (2 * half), ny = (b.x - a.x) / (2 * half)
  let d = r - h
  let c1 = CGPath(ellipseIn: CGRect(x: m.x + nx * d - r, y: m.y + ny * d - r, width: 2 * r, height: 2 * r), transform: nil)
  let c2 = CGPath(ellipseIn: CGRect(x: m.x - nx * d - r, y: m.y - ny * d - r, width: 2 * r, height: 2 * r), transform: nil)
  return c1.intersection(c2)
}

// MARK: the forty

struct Proposal {
  var name: String
  var shapes: [CGPath]
}
func M(_ name: String, _ shapes: CGPath...) -> Proposal { Proposal(name: name, shapes: shapes) }
func M(_ name: String, _ shapes: [CGPath]) -> Proposal { Proposal(name: name, shapes: shapes) }

/** A petal from `r0` to `r1` units out from the centre along `deg`, `bulge` units wide, slid `skew` sideways. */
func petal(_ deg: CGFloat, _ r0: CGFloat, _ r1: CGFloat, _ bulge: CGFloat, skew: CGFloat = 0) -> CGPath {
  let a = deg * .pi / 180, nx = -sin(a), ny = cos(a)
  return V(3 + r0 * cos(a) + skew * nx, 3 + r0 * sin(a) + skew * ny, 3 + r1 * cos(a), 3 + r1 * sin(a), bulge)
}
/** `n` petals round the centre, the first along `start` degrees. */
func flower(_ n: Int, start: CGFloat = -45, r0: CGFloat = 0, r1: CGFloat = 3.68, bulge: CGFloat = 1.9, skew: CGFloat = 0)
  -> [CGPath] {
  (0..<n).map { petal(start + CGFloat($0) * 360 / CGFloat(n), r0, r1, bulge, skew: skew) }
}
func whole(_ ps: [CGPath]) -> CGPath { ps.dropFirst().reduce(ps[0]) { $0.union($1) } }
/** A variant drawn as one silhouette: its petals merge, no gutter between them. */
func F(_ name: String, _ ps: [CGPath], minus: [CGPath] = []) -> Proposal {
  Proposal(name: name, shapes: [minus.reduce(whole(ps)) { $0.subtracting($1) }])
}

/** Rounds every convex corner (the petal tips) by `r` units. */
func rounded(_ p: CGPath, _ r: CGFloat) -> CGPath {
  let ring = { (q: CGPath) in q.copy(strokingWithWidth: 2 * r * u, lineCap: .round, lineJoin: .round, miterLimit: 1) }
  let inner = p.subtracting(ring(p))
  return inner.union(ring(inner))
}
func R4(_ name: String, bulge: CGFloat, r1: CGFloat = 3.68, tip: CGFloat = 0, start: CGFloat = -45) -> Proposal {
  let f = whole(flower(4, start: start, r1: r1, bulge: bulge))
  return Proposal(name: name, shapes: [tip > 0 ? rounded(f, tip) : f])
}

// Between 39 Petals (bulge 1.9) and 39b Full (2.6): fuller petals, softer tips, shorter reach, turned upright.
let proposals: [Proposal] = [
  R4("1 · 2.0", bulge: 2.0),
  R4("2 · 2.15", bulge: 2.15),
  R4("3 · 2.3", bulge: 2.3),
  R4("4 · 2.45", bulge: 2.45),
  R4("5 · 2.0 soft", bulge: 2.0, tip: 0.14),
  R4("6 · 2.15 soft", bulge: 2.15, tip: 0.14),
  R4("7 · 2.3 soft", bulge: 2.3, tip: 0.14),
  R4("8 · 2.45 soft", bulge: 2.45, tip: 0.14),
  R4("9 · 2.2 round", bulge: 2.2, tip: 0.3),
  R4("10 · 2.4 round", bulge: 2.4, tip: 0.3),
  R4("11 · 2.2 short", bulge: 2.2, r1: 3.45),
  R4("12 · 2.4 short", bulge: 2.4, r1: 3.45, tip: 0.14),
  R4("13 · 2.2 upright", bulge: 2.2, r1: 3.0, start: -90),
  R4("14 · 2.4 upright", bulge: 2.4, r1: 3.0, tip: 0.14, start: -90),
  R4("15 · 2.3 turned", bulge: 2.3, r1: 3.4, tip: 0.14, start: -60),
  R4("16 · 2.25 turned", bulge: 2.25, r1: 3.4, start: -30),
]

// MARK: output

let gutter: CGFloat = 16

func icon(_ p: Proposal, _ paint: Paint) -> CGImage {
  let g = CGContext(data: nil, width: N, height: N, bitsPerComponent: 8, bytesPerRow: 0, space: sRGB,
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  g.setFillColor(plate)
  g.fill(CGRect(x: 0, y: 0, width: side, height: side))
  g.translateBy(x: 0, y: side)
  g.scaleBy(x: 1, y: -1)
  let colour = field(paint)
  for shape in p.shapes {
    // A white gutter parts each piece from the ones under it.
    g.addPath(shape.copy(strokingWithWidth: gutter * 2, lineCap: .round, lineJoin: .round, miterLimit: 1).union(shape))
    g.setFillColor(plate)
    g.fillPath()
    g.saveGState()
    g.addPath(shape)
    g.clip()
    g.saveGState()
    g.translateBy(x: 0, y: side)
    g.scaleBy(x: 1, y: -1)
    g.draw(colour, in: CGRect(x: 0, y: 0, width: side, height: side))
    g.restoreGState()
    if paint == .norah {
      // The Norah mark's inner shadow: black at 20 %, 7 pt in its 307 pt mark, so about 15 here.
      let frame = CGMutablePath()
      frame.addRect(CGRect(x: -300, y: -300, width: side + 600, height: side + 600))
      frame.addPath(shape)
      g.setShadow(offset: .zero, blur: 30, color: CGColor(gray: 0, alpha: 0.2))
      g.setFillColor(CGColor(gray: 0, alpha: 1))
      g.addPath(frame)
      g.fillPath(using: .evenOdd)
    }
    g.restoreGState()
  }
  return g.makeImage()!
}

func png(_ image: CGImage) -> Data { NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])! }
func slug(_ name: String) -> String { name.lowercased().replacingOccurrences(of: " ", with: "-") }

// Each mark is painted once in each of the three fields; one sheet per field.
for paint in [Paint.norah] {
  var icons: [CGImage] = []
  for p in proposals {
    let img = icon(p, paint)
    icons.append(img)
    try png(img).write(to: out.appendingPathComponent("\(paint)-\(slug(p.name)).png"))
  }
  let cell: CGFloat = 300, gap: CGFloat = 56, pad: CGFloat = 88, label: CGFloat = 54
  let cols = 8, rows = (icons.count + cols - 1) / cols
  let W = pad * 2 + CGFloat(cols) * cell + CGFloat(cols - 1) * gap
  let H = pad * 2 + CGFloat(rows) * (cell + label) + CGFloat(rows - 1) * gap
  let sheet = NSImage(size: NSSize(width: W, height: H), flipped: true) { _ in
    NSColor(srgbRed: 0.925, green: 0.925, blue: 0.918, alpha: 1).setFill()
    NSRect(x: 0, y: 0, width: W, height: H).fill()
    let g = NSGraphicsContext.current!.cgContext
    for (i, img) in icons.enumerated() {
      let x = pad + CGFloat(i % cols) * (cell + gap)
      let y = pad + CGFloat(i / cols) * (cell + label + gap)
      let r = CGRect(x: x, y: y, width: cell, height: cell)
      let shape = CGPath(roundedRect: r, cornerWidth: cell * 0.225, cornerHeight: cell * 0.225, transform: nil)
      g.saveGState()
      g.setShadow(offset: CGSize(width: 0, height: 8), blur: 28, color: CGColor(gray: 0, alpha: 0.12))
      g.addPath(shape)
      g.setFillColor(plate)
      g.fillPath()
      g.restoreGState()
      g.saveGState()
      g.addPath(shape)
      g.clip()
      g.translateBy(x: 0, y: y * 2 + cell)
      g.scaleBy(x: 1, y: -1)
      g.interpolationQuality = .high
      g.draw(img, in: r)
      g.restoreGState()
      let text = NSAttributedString(string: proposals[i].name, attributes: [
        .font: NSFont.systemFont(ofSize: 22, weight: .medium), .foregroundColor: NSColor(white: 0.33, alpha: 1),
      ])
      text.draw(at: NSPoint(x: x + (cell - text.size().width) / 2, y: y + cell + 16))
    }
    return true
  }
  let rep = NSBitmapImageRep(data: sheet.tiffRepresentation!)!
  try rep.representation(using: .png, properties: [:])!.write(to: out.appendingPathComponent("sheet-\(paint).png"))
}
print("wrote \(proposals.count) marks")

// The chosen mark, at full size and opaque (App Store Connect refuses an iOS icon with alpha);
// make-app-icon.swift sets it into the app's icon set.
if let chosen = proposals.first(where: { $0.name == "6 · 2.15 soft" }) {
  try png(icon(chosen, .norah)).write(to: out.appendingPathComponent("verbena-icon-1024.png"))
}
