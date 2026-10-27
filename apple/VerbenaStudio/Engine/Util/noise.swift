import Foundation

/** common.wgsl hash21 and vnoise, for the CPU twins. */

@inline(__always) private func fract(_ x: Double) -> Double { x - floor(x) }
@inline(__always) private func mix(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }

func hash21(_ x: Double, _ y: Double) -> Double {
  var qx = fract(x * 123.34)
  var qy = fract(y * 456.21)
  let d = qx * (qx + 45.32) + qy * (qy + 45.32)
  qx += d
  qy += d
  return fract(qx * qy)
}

func vnoise(_ x: Double, _ y: Double) -> Double {
  let ix = floor(x)
  let iy = floor(y)
  let fx = x - ix
  let fy = y - iy
  let ux = fx * fx * (3 - 2 * fx)
  let uy = fy * fy * (3 - 2 * fy)
  let a = hash21(ix, iy)
  let b = hash21(ix + 1, iy)
  let c = hash21(ix, iy + 1)
  let d = hash21(ix + 1, iy + 1)
  return mix(mix(a, b, ux), mix(c, d, ux), uy)
}
