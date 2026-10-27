import Foundation

/**
 * Pigment mixing — pure maths part (no shader sources). `PigmentModel.swift`
 * names the precompiled shader variant that matches each model.
 */
typealias RGB = SIMD3<Double>

/** The pigment models, by their TS ids. */
enum PigmentModelId: String, Codable, CaseIterable, Sendable {
  case kmLite = "km-lite"
  case rgbLite = "rgb-lite"
}

struct PigmentMath: Hashable, Sendable {
  let id: PigmentModelId
  let label: String
  /** Honest notes about what this model gets wrong. */
  let limitations: [String]

  /** Mass-weighted mix of two paints. */
  @inline(__always)
  func mix(_ a: RGB, _ wa: Double, _ b: RGB, _ wb: Double) -> RGB {
    switch id {
    case .kmLite: return kmLiteMix(a, wa, b, wb)
    case .rgbLite: return rgbLiteMix(a, wa, b, wb)
    }
  }

  /** Reflectance of a layer of `pig` with optical thickness `t` (thickness / scattering length) over backing `rb`. */
  @inline(__always)
  func layer(_ rb: RGB, _ pig: RGB, _ t: Double) -> RGB {
    switch id {
    case .kmLite: return kmLiteLayer(rb, pig, t)
    case .rgbLite: return rgbLiteLayer(rb, pig, t)
    }
  }
}

private let R_MIN = 0.004
private let R_MAX = 0.996
@inline(__always) private func clampR(_ r: Double) -> Double { min(R_MAX, max(R_MIN, r)) }

/** Kubelka–Munk ratio K/S from reflectance of an opaque layer. */
func ksFromReflectance(_ r: Double) -> Double {
  let rc = clampR(r)
  return ((1 - rc) * (1 - rc)) / (2 * rc)
}

/** Reflectance of an opaque layer from K/S. */
func reflectanceFromKs(_ ks: Double) -> Double {
  clampR(1 + ks - (ks * ks + 2 * ks).squareRoot())
}

/**
 * `km-lite`: single-constant Kubelka–Munk.
 *
 * [ESTABLISHED] K/S of a mixture is the concentration-weighted sum of the
 * components' K/S (Duncan's law) — the standard subtractive mixing model used
 * in paint formulation and in Curtis et al. 1997 / Baxter et al. 2004 (IMPaSTo).
 * [APPROXIMATION] we assume unit scattering for every pigment and work on
 * three RGB bands instead of a spectrum, so e.g. the greens from yellow+blue
 * are plausible but not spectrally accurate. Replace with a two-plane K & S
 * model (per pigment) when the palette gets measured data.
 */
let kmLiteMath = PigmentMath(
  id: .kmLite,
  label: "Kubelka–Munk (single constant)",
  limitations: [
    "Three RGB bands instead of a reflectance spectrum.",
    "Unit scattering assumed for all pigments (no per-pigment K and S).",
    "No layer thickness term: every mix is treated as an opaque film.",
  ])

private func kmLiteMix(_ a: RGB, _ wa: Double, _ b: RGB, _ wb: Double) -> RGB {
  let total = wa + wb
  if total <= 0 { return a }
  let fa = wa / total
  let fb = wb / total
  var out = RGB(0, 0, 0)
  for i in 0..<3 {
    let ks = fa * ksFromReflectance(a[i]) + fb * ksFromReflectance(b[i])
    out[i] = reflectanceFromKs(ks)
  }
  return out
}

private func kmLiteLayer(_ rb: RGB, _ pig: RGB, _ t: Double) -> RGB {
  var out = RGB(0, 0, 0)
  let x0 = max(t, 1e-4)
  for i in 0..<3 {
    let q = ksFromReflectance(pig[i])
    let a = 1 + q
    let b = max(a * a - 1, 1e-6).squareRoot()
    let x = min(20, max(1e-4, b * x0))
    let bc = b / tanh(x)
    let r = (1 - rb[i] * (a - bc)) / (a - rb[i] + bc)
    out[i] = clampR(r)
  }
  return out
}

/** `rgb-lite`: plain mass-weighted linear interpolation. Kept for A/B comparison only. */
let rgbLiteMath = PigmentMath(
  id: .rgbLite,
  label: "Linear RGB average",
  limitations: ["Additive averaging: yellow + blue gives grey, not green. Not physical."])

private func rgbLiteMix(_ a: RGB, _ wa: Double, _ b: RGB, _ wb: Double) -> RGB {
  let total = wa + wb
  if total <= 0 { return a }
  let fb = wb / total
  return RGB(a[0] + (b[0] - a[0]) * fb, a[1] + (b[1] - a[1]) * fb, a[2] + (b[2] - a[2]) * fb)
}

private func rgbLiteLayer(_ rb: RGB, _ pig: RGB, _ t: Double) -> RGB {
  let k = 1 - exp(-t)
  return RGB(
    rb[0] + (pig[0] - rb[0]) * k,
    rb[1] + (pig[1] - rb[1]) * k,
    rb[2] + (pig[2] - rb[2]) * k)
}
