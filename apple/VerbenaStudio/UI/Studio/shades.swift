/**
 * Tones of one colour: the same hue, darker and lighter. Steps are taken in
 * OKLab lightness so they look evenly spaced, and spread over the room the
 * colour has left (a near-white still gets two distinct lighter tones).
 */
import Foundation

private func toLin(_ c: Double) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
private func toSrgb(_ c: Double) -> Double { c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1 / 2.4) - 0.055 }

/** `parseInt(hex.replace('#', ''), 16)` */
func studioParseHex(_ hex: String) -> Int {
  Int(hex.replacingOccurrences(of: "#", with: ""), radix: 16) ?? 0
}

/** Two lowercase hex digits, `n.toString(16).padStart(2, '0')`. */
func studioHexByte(_ n: Int) -> String {
  let s = String(n, radix: 16)
  return s.count < 2 ? "0" + s : s
}

private func hexToOklab(_ hex: String) -> (Double, Double, Double) {
  let n = studioParseHex(hex)
  let r = toLin(Double((n >> 16) & 255) / 255)
  let g = toLin(Double((n >> 8) & 255) / 255)
  let b = toLin(Double(n & 255) / 255)
  let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return (
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  )
}

private func oklabToHex(_ L: Double, _ a: Double, _ b: Double) -> String {
  let l = pow(L + 0.3963377774 * a + 0.2158037573 * b, 3)
  let m = pow(L - 0.1055613458 * a - 0.0638541728 * b, 3)
  let s = pow(L - 0.0894841775 * a - 1.291485548 * b, 3)
  let rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  return "#" + rgb.map { c in
    studioHexByte(Int((min(1, max(0, toSrgb(max(0, c)))) * 255).rounded(.toNearestOrAwayFromZero)))
  }.joined()
}

private let DARKEST = 0.14
private let LIGHTEST = 0.97

/** Two darker and two lighter tones: [darkest, darker, lighter, lightest]. */
func shadesOf(_ hex: String) -> [String] {
  let (L, a, b) = hexToOklab(hex)
  func tone(_ t: Double) -> String {
    // t < 0 darker, t > 0 lighter, as a share of the room left on that side
    let L2 = t < 0 ? L + (L - DARKEST) * t : L + (LIGHTEST - L) * t
    // chroma thins towards black and white, as it does when mixing paint
    let c = t < 0 ? 1 + 0.35 * t : 1 - 0.55 * t
    return oklabToHex(L2, a * c, b * c)
  }
  return [tone(-0.66), tone(-0.33), tone(0.33), tone(0.66)]
}
