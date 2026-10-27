import Foundation

/**
 * Rects are in canvas pixels. Fields are `Double` because JS numbers are: a
 * contact bbox can be fractional until `clampRect` floors/ceils it.
 */
struct Rect: Equatable {
  var x: Double
  var y: Double
  var w: Double
  var h: Double

  init(x: Double, y: Double, w: Double, h: Double) {
    self.x = x
    self.y = y
    self.w = w
    self.h = h
  }

  init(x: Int, y: Int, w: Int, h: Int) {
    self.x = Double(x)
    self.y = Double(y)
    self.w = Double(w)
    self.h = Double(h)
  }

  /** Integer views for GPU copies and dispatches (the rect has been clamped, so these are exact). */
  var ix: Int { Int(x) }
  var iy: Int { Int(y) }
  var iw: Int { Int(w) }
  var ih: Int { Int(h) }
}

func clampRect(_ r: Rect, _ width: Double, _ height: Double) -> Rect {
  let x0 = max(0, (r.x).rounded(.down))
  let y0 = max(0, (r.y).rounded(.down))
  let x1 = min(width, (r.x + r.w).rounded(.up))
  let y1 = min(height, (r.y + r.h).rounded(.up))
  return Rect(x: x0, y: y0, w: max(0, x1 - x0), h: max(0, y1 - y0))
}

func clampRect(_ r: Rect, _ width: Int, _ height: Int) -> Rect {
  clampRect(r, Double(width), Double(height))
}

func expandRect(_ r: Rect, _ by: Double) -> Rect {
  Rect(x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2)
}

func unionRect(_ a: Rect?, _ b: Rect) -> Rect {
  guard let a else { return b }
  let x0 = min(a.x, b.x)
  let y0 = min(a.y, b.y)
  let x1 = max(a.x + a.w, b.x + b.w)
  let y1 = max(a.y + a.h, b.y + b.h)
  return Rect(x: x0, y: y0, w: x1 - x0, h: y1 - y0)
}

/** The overlap of two rects, or nil when they do not meet. */
func intersectRect(_ a: Rect, _ b: Rect) -> Rect? {
  let x0 = max(a.x, b.x)
  let y0 = max(a.y, b.y)
  let x1 = min(a.x + a.w, b.x + b.w)
  let y1 = min(a.y + a.h, b.y + b.h)
  return x1 > x0 && y1 > y0 ? Rect(x: x0, y: y0, w: x1 - x0, h: y1 - y0) : nil
}

func rectIsEmpty(_ r: Rect) -> Bool {
  r.w <= 0 || r.h <= 0
}

/** Tile indices (row-major, `tileSize` px) covered by a rect. */
func tilesInRect(_ r: Rect, _ tileSize: Int, _ tilesPerRow: Int, _ tileRows: Int) -> [Int] {
  var out: [Int] = []
  if rectIsEmpty(r) { return out }
  let ts = Double(tileSize)
  let tx0 = max(0, Int((r.x / ts).rounded(.down)))
  let ty0 = max(0, Int((r.y / ts).rounded(.down)))
  let tx1 = min(tilesPerRow - 1, Int(((r.x + r.w - 1) / ts).rounded(.down)))
  let ty1 = min(tileRows - 1, Int(((r.y + r.h - 1) / ts).rounded(.down)))
  if tx1 < tx0 || ty1 < ty0 { return out }
  out.reserveCapacity((tx1 - tx0 + 1) * (ty1 - ty0 + 1))
  for ty in ty0...ty1 {
    for tx in tx0...tx1 { out.append(ty * tilesPerRow + tx) }
  }
  return out
}
