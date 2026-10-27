import Foundation

/**
 * The classic studio palette of oil colours ("Studio Oils" in the palette
 * picker; see palettes.swift for the other palettes).
 *
 * Values are approximate *linear* reflectances of the masstone, derived from
 * typical sRGB swatches of the named pigments. They are tuning data, not
 * measurements — see docs/RESEARCH-JOURNAL.md.
 */
struct Pigment: Identifiable, Hashable, Sendable {
  var id: String
  var name: String
  /** Colour Index name, for reference. */
  var ci: String
  /** Linear reflectance of the undiluted paint. */
  var reflectance: RGB
  /** Relative tinting strength, 0.3..2 — how much it dominates a mix. */
  var strength: Double
  /** Typical gloss of the dry film: roughness 0 (glossy) .. 1 (matte). */
  var dryRoughness: Double
  /** Hiding power relative to the model's unit scattering: 2.6 titanium white … 0.35 alizarin (a glazing pigment). */
  var hiding: Double
}

private func srgbToLinear(_ c: Double) -> Double {
  c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
}

/** `parseInt(h.replace('#', ''), 16)`. */
func parseHexInt(_ h: String) -> Int {
  Int(h.replacingOccurrences(of: "#", with: ""), radix: 16) ?? 0
}

private func hex(_ h: String) -> RGB {
  let n = parseHexInt(h)
  return RGB(
    srgbToLinear(Double((n >> 16) & 255) / 255),
    srgbToLinear(Double((n >> 8) & 255) / 255),
    srgbToLinear(Double(n & 255) / 255))
}

let PALETTE: [Pigment] = [
  Pigment(
    id: "titanium-white", name: "Titanium White", ci: "PW6", reflectance: hex("#f4f1ea"),
    strength: 1.4, dryRoughness: 0.35, hiding: 2.6),
  Pigment(
    id: "lemon-yellow", name: "Lemon Yellow", ci: "PY3", reflectance: hex("#f3e23a"),
    strength: 0.9, dryRoughness: 0.4, hiding: 1.0),
  Pigment(
    id: "cadmium-yellow", name: "Cadmium Yellow", ci: "PY35", reflectance: hex("#f2c419"),
    strength: 1.1, dryRoughness: 0.4, hiding: 1.6),
  Pigment(
    id: "yellow-ochre", name: "Yellow Ochre", ci: "PY43", reflectance: hex("#c9962a"),
    strength: 0.8, dryRoughness: 0.55, hiding: 1.4),
  Pigment(
    id: "cadmium-orange", name: "Cadmium Orange", ci: "PO20", reflectance: hex("#ec7a1c"),
    strength: 1.1, dryRoughness: 0.4, hiding: 1.6),
  Pigment(
    id: "cadmium-red", name: "Cadmium Red", ci: "PR108", reflectance: hex("#c8281e"),
    strength: 1.2, dryRoughness: 0.4, hiding: 1.7),
  Pigment(
    id: "alizarin-crimson", name: "Alizarin Crimson", ci: "PR83", reflectance: hex("#7a1328"),
    strength: 1.6, dryRoughness: 0.25, hiding: 0.35),
  Pigment(
    id: "quinacridone-magenta", name: "Quinacridone Magenta", ci: "PR122", reflectance: hex("#9c1f5c"),
    strength: 1.3, dryRoughness: 0.3, hiding: 0.45),
  Pigment(
    id: "ultramarine-blue", name: "Ultramarine Blue", ci: "PB29", reflectance: hex("#1f2f8a"),
    strength: 1.0, dryRoughness: 0.5, hiding: 0.7),
  Pigment(
    id: "cerulean-blue", name: "Cerulean Blue", ci: "PB35", reflectance: hex("#2f7fb8"),
    strength: 0.8, dryRoughness: 0.5, hiding: 1.3),
  Pigment(
    id: "phthalo-blue", name: "Phthalo Blue", ci: "PB15:3", reflectance: hex("#0b2a5a"),
    strength: 2.0, dryRoughness: 0.3, hiding: 0.6),
  Pigment(
    id: "viridian", name: "Viridian", ci: "PG18", reflectance: hex("#176b4f"),
    strength: 0.9, dryRoughness: 0.3, hiding: 0.5),
  Pigment(
    id: "sap-green", name: "Sap Green", ci: "PG7+PY150", reflectance: hex("#3f5a1f"),
    strength: 1.0, dryRoughness: 0.35, hiding: 0.6),
  Pigment(
    id: "burnt-sienna", name: "Burnt Sienna", ci: "PBr7", reflectance: hex("#8a4522"),
    strength: 0.9, dryRoughness: 0.5, hiding: 0.9),
  Pigment(
    id: "burnt-umber", name: "Burnt Umber", ci: "PBr7", reflectance: hex("#4a3221"),
    strength: 1.0, dryRoughness: 0.55, hiding: 1.1),
  Pigment(
    id: "paynes-grey", name: "Payne’s Grey", ci: "PB29+PBk9", reflectance: hex("#2c3440"),
    strength: 1.2, dryRoughness: 0.45, hiding: 1.2),
  Pigment(
    id: "ivory-black", name: "Ivory Black", ci: "PBk9", reflectance: hex("#17161a"),
    strength: 1.5, dryRoughness: 0.45, hiding: 1.6),
]

/** Two lowercase hex digits, as `n.toString(16).padStart(2, '0')`. */
func hexByte(_ n: Int) -> String {
  let s = String(n, radix: 16)
  return s.count < 2 ? "0" + s : s
}

/** Display colour (sRGB hex) for UI swatches. */
func pigmentHex(_ p: Pigment) -> String {
  func toS(_ c: Double) -> Double { c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1 / 2.4) - 0.055 }
  var s = "#"
  for k in 0..<3 {
    s += hexByte(Int(jsRound(min(1, max(0, toS(p.reflectance[k]))) * 255)))
  }
  return s
}
