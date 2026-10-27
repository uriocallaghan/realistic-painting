import Foundation

/*
 * Exact twins of the JavaScript Math builtins whose results differ from the C
 * library's (not part of the TS sources: the TS gets them from the runtime).
 * Using these keeps every seeded and rounded value bit-identical to the web.
 */

/** `Math.round`: nearest integer, ties toward +∞ (not away from zero). */
@inline(__always)
func jsRound(_ x: Double) -> Double {
  let f = floor(x)
  return x - f >= 0.5 ? f + 1 : f
}

/** `Math.sign`: −1, 0 or 1 (NaN stays NaN, ±0 stays ±0). */
@inline(__always)
func jsSign(_ x: Double) -> Double {
  if x > 0 { return 1 }
  if x < 0 { return -1 }
  return x
}

/**
 * `Math.hypot` as V8 computes it: normalise by the largest magnitude, then a
 * Kahan-compensated sum of squares. Not the libm `hypot`, which can differ by an ulp.
 */
@inline(__always)
func jsHypot(_ a: Double, _ b: Double) -> Double {
  if a.isInfinite || b.isInfinite { return .infinity }
  if a.isNaN || b.isNaN { return .nan }
  let x = abs(a)
  let y = abs(b)
  var mx = 0.0
  if x > mx { mx = x }
  if y > mx { mx = y }
  if mx == 0 { return 0 }
  var sum = 0.0
  var compensation = 0.0
  var n = x / mx
  var summand = n * n - compensation
  var preliminary = sum + summand
  compensation = (preliminary - sum) - summand
  sum = preliminary
  n = y / mx
  summand = n * n - compensation
  preliminary = sum + summand
  sum = preliminary
  return sqrt(sum) * mx
}

/** `Math.hypot` of three values, as V8 computes it. */
func jsHypot(_ a: Double, _ b: Double, _ c: Double) -> Double {
  let vals = [a, b, c]
  var oneArgIsNaN = false
  var mx = 0.0
  var absValues = [0.0, 0.0, 0.0]
  for i in 0..<3 {
    let v = vals[i]
    if v.isNaN {
      oneArgIsNaN = true
    } else {
      let av = abs(v)
      absValues[i] = av
      if av > mx { mx = av }
    }
  }
  if mx == .infinity { return .infinity }
  if oneArgIsNaN { return .nan }
  if mx == 0 { return 0 }
  var sum = 0.0
  var compensation = 0.0
  for i in 0..<3 {
    let n = absValues[i] / mx
    let summand = n * n - compensation
    let preliminary = sum + summand
    compensation = (preliminary - sum) - summand
    sum = preliminary
  }
  return sqrt(sum) * mx
}

/** JS `ToInt32` of an integer-valued number (`x | 0`), wrapping modulo 2³². */
@inline(__always)
func jsToInt32(_ x: Double) -> Int32 {
  guard x.isFinite else { return 0 }
  let m = x.truncatingRemainder(dividingBy: 4294967296)
  return Int32(truncatingIfNeeded: Int64(m))
}

/** `Math.max` of two values: NaN if either is NaN. */
@inline(__always)
func jsMax(_ a: Double, _ b: Double) -> Double {
  if a.isNaN || b.isNaN { return .nan }
  return a > b ? a : b
}

/** `Math.max` of three values. */
@inline(__always)
func jsMax(_ a: Double, _ b: Double, _ c: Double) -> Double { jsMax(jsMax(a, b), c) }

/** `Math.min` of two values: NaN if either is NaN. */
@inline(__always)
func jsMin(_ a: Double, _ b: Double) -> Double {
  if a.isNaN || b.isNaN { return .nan }
  return a < b ? a : b
}

/** `Math.min` of three values. */
@inline(__always)
func jsMin(_ a: Double, _ b: Double, _ c: Double) -> Double { jsMin(jsMin(a, b), c) }
