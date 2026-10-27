import Foundation

/** Port of `packages/app/src/input/gestureMath.ts`. Pure view maths, unit-testable. */

struct Pt {
  var x: Double
  var y: Double
}

/**
 * Compose a two-finger gesture onto a view: the pair (p1,p2) at gesture start
 * moved to (q1,q2). The canvas point under the start midpoint ends under the
 * current midpoint, scaled by the finger distance ratio and rotated by the
 * finger angle delta. Pure, so it can be unit tested.
 */
func composeGesture(
  _ view: ViewTransform,
  _ p1: Pt,
  _ p2: Pt,
  _ q1: Pt,
  _ q2: Pt,
  scaleRange: (Double, Double) = (0.05, 32)
) -> ViewTransform {
  let d0 = orOne(hypot(p2.x - p1.x, p2.y - p1.y))
  let d1 = orOne(hypot(q2.x - q1.x, q2.y - q1.y))
  let ds = d1 / d0
  let a0 = atan2(p2.y - p1.y, p2.x - p1.x)
  let a1 = atan2(q2.y - q1.y, q2.x - q1.x)
  // Brought back into −π…π: when the line between the fingers crosses ±π, a1 − a0 jumps by 2π and a plain
  // pinch would latch a rotation (the web's gestureMath.ts has the same gap).
  let dth = atan2(sin(a1 - a0), cos(a1 - a0))
  let mp = Pt(x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2)
  let mq = Pt(x: (q1.x + q2.x) / 2, y: (q1.y + q2.y) / 2)
  let scale = min(scaleRange.1, max(scaleRange.0, view.scale * ds))
  let k = scale / view.scale
  let vx = view.tx - mp.x
  let vy = view.ty - mp.y
  let c = cos(dth)
  let s = sin(dth)
  var out = view
  out.scale = scale
  out.rotation = view.rotation + dth
  out.tx = mq.x + k * (c * vx - s * vy)
  out.ty = mq.y + k * (s * vx + c * vy)
  return out
}

/** JS `x || 1`: 0 and NaN fall back to 1. */
@inline(__always) private func orOne(_ x: Double) -> Double {
  x == 0 || x.isNaN ? 1 : x
}

/** Zoom about a screen point. */
func zoomAbout(
  _ view: ViewTransform,
  _ sx: Double,
  _ sy: Double,
  _ factor: Double,
  scaleRange: (Double, Double) = (0.05, 32)
) -> ViewTransform {
  let scale = min(scaleRange.1, max(scaleRange.0, view.scale * factor))
  let k = scale / view.scale
  var out = view
  out.scale = scale
  out.tx = sx + k * (view.tx - sx)
  out.ty = sy + k * (view.ty - sy)
  return out
}

/** Rotate about a screen point. */
func rotateAbout(
  _ view: ViewTransform,
  _ sx: Double,
  _ sy: Double,
  _ dth: Double
) -> ViewTransform {
  let c = cos(dth)
  let s = sin(dth)
  let vx = view.tx - sx
  let vy = view.ty - sy
  var out = view
  out.rotation = view.rotation + dth
  out.tx = sx + c * vx - s * vy
  out.ty = sy + s * vx + c * vy
  return out
}

private let QUARTER_TURN = Double.pi / 2

/**
 * Stick the rotation to a quarter turn when it is within `tol` radians of one,
 * pivoting about a screen point. Because a two-finger gesture is composed from
 * its start every frame, the snap is stateless: an upright canvas stays upright
 * through the wobble of a pinch, and rotating through 0° / 90° "catches".
 */
func snapRotation(
  _ view: ViewTransform,
  _ sx: Double,
  _ sy: Double,
  tol: Double = (4 * Double.pi) / 180
) -> ViewTransform {
  // JS Math.round: halves round up.
  let nearest = (view.rotation / QUARTER_TURN + 0.5).rounded(.down) * QUARTER_TURN
  let off = nearest - view.rotation
  if off == 0 || abs(off) > tol { return view }
  return rotateAbout(view, sx, sy, off)
}

struct ViewBounds {
  /** canvas size in canvas pixels */
  var cw: Double
  var ch: Double
  /** drawing surface size in device pixels */
  var sw: Double
  var sh: Double
}

/**
 * Keep the canvas reachable: a strip of it (a fifth of the screen, or all of
 * it when it is smaller) always stays on screen. Inside that, the view is
 * free, so zooming about the cursor never fights the clamp. Returns the view
 * unchanged when no change is needed (`changed` reports which).
 */
func clampToCanvas(_ view: ViewTransform, _ b: ViewBounds) -> ViewTransform {
  clampToCanvasReporting(view, b).view
}

/** `clampToCanvas` plus whether it moved the view (the TS compares object identity). */
func clampToCanvasReporting(_ view: ViewTransform, _ b: ViewBounds) -> (view: ViewTransform, changed: Bool) {
  let c = cos(view.rotation)
  let s = sin(view.rotation)
  // Screen bounding box of the canvas.
  var x0 = Double.infinity
  var x1 = -Double.infinity
  var y0 = Double.infinity
  var y1 = -Double.infinity
  for (px, py) in [(0.0, 0.0), (b.cw, 0.0), (0.0, b.ch), (b.cw, b.ch)] {
    let x = view.scale * (c * px - s * py) + view.tx
    let y = view.scale * (s * px + c * py) + view.ty
    x0 = min(x0, x)
    x1 = max(x1, x)
    y0 = min(y0, y)
    y1 = max(y1, y)
  }
  let m = 0.2 * min(b.sw, b.sh)
  let mx = min(m, x1 - x0)
  let my = min(m, y1 - y0)
  let dx = max(0, mx - x1) - max(0, x0 - (b.sw - mx))
  let dy = max(0, my - y1) - max(0, y0 - (b.sh - my))
  if dx == 0 && dy == 0 { return (view, false) }
  var out = view
  out.tx = view.tx + dx
  out.ty = view.ty + dy
  return (out, true)
}

private let TAU = Double.pi * 2

/** Blend two views: scale geometrically, rotation along the short way round. */
func lerpView(_ a: ViewTransform, _ b: ViewTransform, _ k: Double) -> ViewTransform {
  var dr = (b.rotation - a.rotation).truncatingRemainder(dividingBy: TAU)
  if dr > Double.pi { dr -= TAU } else if dr < -Double.pi { dr += TAU }
  var out = a
  out.scale = a.scale * pow(b.scale / a.scale, k)
  out.rotation = a.rotation + dr * k
  out.tx = a.tx + (b.tx - a.tx) * k
  out.ty = a.ty + (b.ty - a.ty) * k
  return out
}
