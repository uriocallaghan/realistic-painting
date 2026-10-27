import Foundation

/**
 * Named colour palettes. Each palette is a set of paints the painter loads
 * from; only the palette has a name, its colours do not.
 *
 * The reference swatches are design colours (sRGB hex), not measured
 * pigments. Every colour is moved by 1 % per channel (a deterministic,
 * per-colour pattern) so the palettes are inspired by the references
 * rather than copies of them. Physical properties (hiding power, tinting
 * strength, gloss) are derived from the colour itself.
 */
struct Palette: Identifiable, Hashable, Sendable {
  var id: String
  var name: String
  /** One line describing the mood of the palette. */
  var mood: String
  var pigments: [Pigment]
}

/** One reference palette before the 1 % variation. */
struct PaletteSource: Hashable, Sendable {
  var id: String
  var name: String
  var mood: String
  var hex: [String]
}

/** Reference colours before the 1 % variation, exported for tests. */
let PALETTE_SOURCES: [PaletteSource] = [
  PaletteSource(
    id: "riso", name: "Riso",
    mood: "Loud print inks: vermilion, magenta, chartreuse, deep navy.",
    hex: ["#FF340C", "#E0070F", "#F03172", "#E990A2", "#FFAE00", "#CAC307", "#0F4A42", "#9AB3EB", "#F9F3DB", "#181A4D", "#273287", "#441B07"]),
  PaletteSource(
    id: "quiet-room", name: "Quiet Room",
    mood: "Soft charcoal, seashell, lavender and teal with warm accents.",
    hex: ["#1D1D1B", "#EAE4DA", "#808BC5", "#245E55", "#EAC119", "#EAA7C7", "#ED773C", "#9ED6DF", "#C63F3E"]),
  PaletteSource(
    id: "riviera", name: "Riviera",
    mood: "Ochre, sage, cobalt and blush, sun-faded.",
    hex: ["#D7B569", "#7F9B7D", "#2F52A0", "#F9C6C0", "#EB5B29", "#333332", "#F3E8D3", "#BFE1DB", "#CCBFA1"]),
  PaletteSource(
    id: "signal", name: "Signal",
    mood: "Neutral greys cut with safety orange and electric blue.",
    hex: ["#C8C8C8", "#86986C", "#ACC4F9", "#FF5900", "#0D0D0D", "#B06944", "#FAB42A", "#0C76FF", "#FFB0D6", "#E7E7E7"]),
  PaletteSource(
    id: "sapphire-flame", name: "Sapphire Flame",
    mood: "Four saturated notes: flame, gold, sky and sapphire.",
    hex: ["#FE6237", "#FFB62E", "#7CC3FF", "#4164FF"]),
  PaletteSource(
    id: "deep-energy", name: "Deep Energy",
    mood: "Night blues against hot orange and a cold sea white.",
    hex: ["#031273", "#0504AA", "#4F6BFF", "#F59E0B", "#FF4800", "#D7F2FA"]),
  PaletteSource(
    id: "majorelle", name: "Majorelle",
    mood: "Royal and cobalt blues, burnt orange, obsidian, ivory.",
    hex: ["#091A68", "#152DA9", "#1D46DE", "#F4560E", "#FF7836", "#302622", "#EDE5DB"]),
  PaletteSource(
    id: "orchard", name: "Orchard",
    mood: "Sunshine, cream, carrot, tomato, forest and kiwi.",
    hex: ["#FFC926", "#F3E8CC", "#F96015", "#D52518", "#18542A", "#9ABC05"]),
  // Illustration and design palettes.
  PaletteSource(
    id: "bauhaus", name: "Bauhaus",
    mood: "Primary red, yellow and blue on black and paper.",
    hex: ["#E63A2E", "#F2C230", "#1F4E9E", "#1A1A1A", "#F2EDE3", "#8C8C88", "#D9792B"]),
  PaletteSource(
    id: "mid-century", name: "Mid-Century",
    mood: "Rust, mustard, teal and olive on cream.",
    hex: ["#D9622B", "#E8B23A", "#2E6B6A", "#7A9A4F", "#3B3A36", "#F1E6D0", "#C9432C", "#8FB8B3"]),
  PaletteSource(
    id: "swiss", name: "Swiss Poster",
    mood: "Signal red, black, a clean blue and yellow.",
    hex: ["#E30613", "#111111", "#F5F3EE", "#0A5EB0", "#F7C600", "#9A9A9A"]),
  PaletteSource(
    id: "woodblock", name: "Woodblock",
    mood: "Prussian blues, vermilion, ochre and paper.",
    hex: ["#1F3A5F", "#3E6E8E", "#A9C4C9", "#E9DFC8", "#C8553D", "#D9A441", "#2B2B28", "#6B7F4E"]),
  PaletteSource(
    id: "gouache-garden", name: "Gouache Garden",
    mood: "Flat, chalky florals: coral, butter, leaf.",
    hex: ["#F2A7A0", "#E86A4F", "#F6CF6B", "#8DBF8B", "#3F7F6B", "#2D4A6B", "#F7EFE2", "#B78FC4"]),
  PaletteSource(
    id: "memphis", name: "Memphis",
    mood: "Hot pink, lemon, aqua and violet, outlined in black.",
    hex: ["#FF5C8A", "#FFD23F", "#2EC4B6", "#3A86FF", "#111111", "#FAF7F0", "#FF8C42", "#8338EC"]),
  PaletteSource(
    id: "nordic", name: "Nordic",
    mood: "Slate, sage, oat and clay.",
    hex: ["#2F3E46", "#52796F", "#84A98C", "#CAD2C5", "#F4F1EA", "#D4A373", "#B5654A", "#1B1B1B"]),
  PaletteSource(
    id: "storybook", name: "Storybook",
    mood: "Picture-book sunshine, tangerine and navy.",
    hex: ["#F4D35E", "#EE964B", "#F95738", "#0D3B66", "#6A994E", "#FAF0CA", "#A7C4D9", "#5B3A29"]),
  PaletteSource(
    id: "editorial", name: "Editorial",
    mood: "Ink, newsprint, one red, one blue, one yellow.",
    hex: ["#0F0F0F", "#F3F0E8", "#D6362F", "#1E40AF", "#E7B10A", "#6E7B85", "#C9C2B3"]),
  PaletteSource(
    id: "terracotta", name: "Terracotta",
    mood: "Fired clay, sand and olive.",
    hex: ["#C2633C", "#E3A27F", "#8E3B2A", "#E9D5B9", "#5C6B4B", "#A7B08A", "#3A2E2A", "#D9B44A"]),
  PaletteSource(
    id: "pastel-shop", name: "Pastel Shop",
    mood: "Sugared pinks, lemon, mint and lilac.",
    hex: ["#F7C6D9", "#FBE3A7", "#BFE3D0", "#B9D2F2", "#D7C4F0", "#FFD8B5", "#F8F5F0", "#6B6E8A"]),
  PaletteSource(
    id: "neon-night", name: "Neon Night",
    mood: "Pink, cyan and lime on midnight.",
    hex: ["#0B0B1A", "#FF2E88", "#00E5FF", "#B6FF00", "#7B2FF7", "#FF8A00", "#F2F2F2", "#1F2A6B"]),
  PaletteSource(
    id: "desert-modern", name: "Desert Modern",
    mood: "Sunbaked coral, sand, sage and dusk.",
    hex: ["#E07A5F", "#F2CC8F", "#81B29A", "#3D405B", "#F4F1DE", "#B56576", "#6D597A"]),
  PaletteSource(
    id: "botanical", name: "Botanical",
    mood: "Plate greens with a flush of persimmon.",
    hex: ["#1B4332", "#2D6A4F", "#52B788", "#B7E4C7", "#F1E9DA", "#E76F51", "#F4A261", "#6D4C3D"]),
  PaletteSource(
    id: "ink-wash", name: "Ink & Wash",
    mood: "Greys of one ink, a seal red and a slate.",
    hex: ["#111214", "#3A3D42", "#6E737A", "#A9AEB4", "#E7E5DF", "#8C2F2B", "#2E4A62"]),
  PaletteSource(
    id: "tropicana", name: "Tropicana",
    mood: "Mango, papaya and lagoon blues.",
    hex: ["#FF6B35", "#F7C59F", "#EFEFD0", "#004E89", "#1A659E", "#2A9D8F", "#E9C46A", "#E63946"]),
  PaletteSource(
    id: "seventies", name: "Seventies",
    mood: "Brown, harvest gold, avocado.",
    hex: ["#8C4A2F", "#D98E04", "#E8B04A", "#6B7F3A", "#3E5641", "#C65D3B", "#F2E3C6", "#4A2C2A"]),
  PaletteSource(
    id: "lino", name: "Lino Print",
    mood: "Black, paper and four bold block inks.",
    hex: ["#1C1C1C", "#F2EBDD", "#D9412B", "#E6A400", "#2C5F8A", "#4E7D4A"]),
  PaletteSource(
    id: "candy-pop", name: "Candy Pop",
    mood: "Bubblegum, lemon drop and blue raspberry.",
    hex: ["#FF4F79", "#FFB3C6", "#FFE45E", "#7AE7C7", "#4CC9F0", "#4361EE", "#F72585", "#FBF8F3"]),
  PaletteSource(
    id: "moss-stone", name: "Moss & Stone",
    mood: "Lichen, pebble and a rusty accent.",
    hex: ["#4A5D3A", "#7D8F5C", "#B9B99A", "#E6E1D3", "#8A8178", "#4B4642", "#C47F4A", "#2F3A40"]),
  PaletteSource(
    id: "comic", name: "Comic",
    mood: "Halftone process colours, black key line.",
    hex: ["#ED1C24", "#FFF200", "#00AEEF", "#231F20", "#F7F4EA", "#F58220", "#8DC63F", "#EC008C"]),
  PaletteSource(
    id: "cut-outs", name: "Cut-outs",
    mood: "Cut paper: ultramarine, red, yellow, leaf.",
    hex: ["#1D4E9E", "#E8452C", "#F4C430", "#2E8B57", "#F2A0B6", "#111111", "#F5EFE2"]),
  PaletteSource(
    id: "dusk", name: "Dusk",
    mood: "Indigo, mauve, rose and a last orange.",
    hex: ["#2B2D42", "#5C4D7D", "#A26769", "#D5B9B2", "#ECE2D0", "#F2A65A", "#6D9DC5"]),
  PaletteSource(
    id: "coastal", name: "Coastal",
    mood: "Harbour blues, sail white, buoy red.",
    hex: ["#0B3954", "#087E8B", "#BFD7EA", "#F5F1E3", "#FF5A5F", "#C81D25", "#E0C097"]),
  PaletteSource(
    id: "kraft", name: "Kraft",
    mood: "Brown paper, ink and stamp colours.",
    hex: ["#B08A5B", "#D9C2A0", "#3B3024", "#F4EEE2", "#C2452D", "#2E5E4E", "#E2B33C"]),
  PaletteSource(
    id: "blueprint", name: "Blueprint",
    mood: "Drafting blues with marker accents.",
    hex: ["#0B2545", "#13315C", "#134074", "#8DA9C4", "#EEF4ED", "#F2B134", "#E4572E"]),
  PaletteSource(
    id: "sorbet", name: "Sorbet",
    mood: "Melting fruit pastels.",
    hex: ["#FF8FA3", "#FFC09F", "#FFEE93", "#ADF7B6", "#A0CED9", "#CDB4DB", "#FCF5EE", "#5E548E"]),
  PaletteSource(
    id: "autumn-press", name: "Autumn Press",
    mood: "Oxblood, rust, wheat and pine.",
    hex: ["#7F2E1E", "#B5542C", "#D99A3D", "#E9D8A6", "#5F6F3A", "#2F3E3A", "#A3A07C", "#1E1A17"]),
  PaletteSource(
    id: "brutalist", name: "Brutalist",
    mood: "Concrete greys, one orange, one blue.",
    hex: ["#EDEDED", "#BDBDBD", "#6B6B6B", "#1A1A1A", "#FF3B00", "#0047FF"]),
  PaletteSource(
    id: "sakura", name: "Sakura",
    mood: "Blossom pinks, moss and night.",
    hex: ["#F6C1C9", "#E88EA0", "#B2465E", "#F5EEE6", "#6E8B6A", "#2F3B4C", "#D9B26F"]),
  PaletteSource(
    id: "arctic", name: "Arctic",
    mood: "Ice blues with a warm signal.",
    hex: ["#E8F1F2", "#B3D6E0", "#6FA8C2", "#2C6E91", "#183A52", "#F2C14E", "#E07A5F"]),
  PaletteSource(
    id: "folk", name: "Folk Art",
    mood: "Painted-chest red, saffron, blue and green.",
    hex: ["#C1272D", "#F2B705", "#1D5C96", "#2E7D32", "#111111", "#F6EFDF", "#E8822A", "#7B3F61"]),
  PaletteSource(
    id: "vapor", name: "Vapor",
    mood: "Synth pink, cyan, mint and grape.",
    hex: ["#FF71CE", "#01CDFE", "#05FFA1", "#B967FF", "#FFFB96", "#1A1033"]),
  PaletteSource(
    id: "gallery", name: "Gallery",
    mood: "Wall whites to charcoal, one red dot.",
    hex: ["#F7F6F2", "#DAD7CF", "#A8A49B", "#6F6B63", "#3B3935", "#161514", "#B84A3A"]),
  PaletteSource(
    id: "lagoon", name: "Lagoon",
    mood: "Deep teal to foam, with coral.",
    hex: ["#03363D", "#0E6B74", "#4FB0A5", "#A8E0D1", "#F4F0E6", "#F2A541", "#E2604D"]),
  PaletteSource(
    id: "jazz", name: "Jazz",
    mood: "Record-sleeve mustard, tangerine, plum and green.",
    hex: ["#F2C14E", "#F78154", "#4D9078", "#B4436C", "#5FAD56", "#2E2E3A", "#F4EEDC"]),
  PaletteSource(
    id: "sumi", name: "Sumi",
    mood: "Pine-soot and oil-soot ink with the old Chinese colours: indigo, ochre, rouge, cinnabar, gamboge, azurite, malachite, shell white.",
    hex: ["#1B1C19", "#1D1B18", "#2E3F57", "#9C5B34", "#9E2B3A", "#C63A24", "#E2B33A", "#2A5F9E", "#3E8C6A", "#F2EDE2"]),
]

private func srgbToLinear(_ c: Double) -> Double {
  c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
}

/** Deterministic ±1 % per channel. The sign pattern changes from colour to colour. */
func vary1(_ hex: String, _ index: Int) -> String {
  let n = parseHexInt(hex)
  let ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  let pattern = [
    [1, -1, 1],
    [-1, 1, 1],
    [1, 1, -1],
    [-1, -1, 1],
    [1, -1, -1],
    [-1, 1, -1],
  ][index % 6]
  var s = "#"
  for k in 0..<3 {
    let c = ch[k]
    var d = pattern[k] * max(1, Int(jsRound(Double(c) * 0.01)))
    // A channel already at the limit moves the other way, so it still varies.
    if c + d > 255 || c + d < 0 { d = -d }
    s += hexByte(min(255, max(0, c + d)))
  }
  return s
}

/** Reflectance, strength, dryRoughness and hiding of a colour. */
private struct Physical {
  var reflectance: RGB
  var strength: Double
  var dryRoughness: Double
  var hiding: Double
}

private func physical(_ hex: String) -> Physical {
  let n = parseHexInt(hex)
  let reflectance = RGB(
    srgbToLinear(Double((n >> 16) & 255) / 255),
    srgbToLinear(Double((n >> 8) & 255) / 255),
    srgbToLinear(Double(n & 255) / 255))
  let lum = 0.2126 * reflectance[0] + 0.7152 * reflectance[1] + 0.0722 * reflectance[2]
  // Whites and very dark paints are strong and opaque (titanium, mars black);
  // mid-value saturated colours are moderately opaque, like modern pigments.
  let strength =
    1.0 + (0.45 * max(0, lum - 0.6)) / 0.4 + (0.45 * max(0, 0.05 - lum)) / 0.05
  let hiding = 1.15 + 1.2 * pow(lum, 1.3) + 0.45 * pow(1 - lum, 6)
  return Physical(reflectance: reflectance, strength: strength, dryRoughness: 0.4, hiding: hiding)
}

private func makePigment(id: String, name: String, ci: String, _ ph: Physical) -> Pigment {
  Pigment(
    id: id, name: name, ci: ci, reflectance: ph.reflectance, strength: ph.strength,
    dryRoughness: ph.dryRoughness, hiding: ph.hiding)
}

private let STUDIO_OILS = Palette(
  id: "studio-oils",
  name: "Studio Oils",
  mood: "The classic oil palette: earths, cadmiums, ultramarine, white.",
  pigments: PALETTE)

let PALETTES: [Palette] =
  [STUDIO_OILS]
  + PALETTE_SOURCES.map { src in
    Palette(
      id: src.id,
      name: src.name,
      mood: src.mood,
      pigments: src.hex.enumerated().map { i, h in
        makePigment(id: "\(src.id)-\(i + 1)", name: "\(src.name) \(i + 1)", ci: "—", physical(vary1(h, i)))
      })
  }

let DEFAULT_PALETTE_ID = STUDIO_OILS.id

/** Every pigment of every palette, by id (strokes store pigment ids). */
let ALL_PIGMENTS: [Pigment] = PALETTES.flatMap { $0.pigments }

/** First pigment per id, for `pigmentById` (same result as a linear `find`, without the scan). */
private let PIGMENT_INDEX: [String: Pigment] = {
  var m: [String: Pigment] = [:]
  for p in ALL_PIGMENTS where m[p.id] == nil { m[p.id] = p }
  return m
}()

func paletteById(_ id: String) -> Palette {
  PALETTES.first { $0.id == id } ?? STUDIO_OILS
}

/** Id of a colour the painter mixed by hand: the colour itself, so replays never depend on saved state. */
func customPigmentId(_ hex: String) -> String {
  "c-\(hex.replacingOccurrences(of: "#", with: "").lowercased())"
}

private var customCache: [String: Pigment] = [:]

/** `/^c-([0-9a-f]{6})$/`: the six hex digits of a hand-mixed colour id. */
private func customHex(_ id: String) -> String? {
  let u = Array(id.utf8)
  guard u.count == 8, u[0] == UInt8(ascii: "c"), u[1] == UInt8(ascii: "-") else { return nil }
  for c in u[2...] {
    let digit = (c >= UInt8(ascii: "0") && c <= UInt8(ascii: "9"))
    let lower = (c >= UInt8(ascii: "a") && c <= UInt8(ascii: "f"))
    if !(digit || lower) { return nil }
  }
  return String(id.dropFirst(2))
}

private func customPigment(_ id: String) -> Pigment? {
  guard let m = customHex(id) else { return nil }
  if let pig = customCache[id] { return pig }
  let pig = makePigment(id: id, name: "#\(m)", ci: "—", physical("#\(m)"))
  customCache[id] = pig
  return pig
}

/**
 * Look a pigment up in any palette, or decode a hand-mixed colour. Unknown ids
 * (a future palette opened in an older build) fall back to the first studio
 * colour rather than failing a replay.
 */
func pigmentById(_ id: String) -> Pigment {
  PIGMENT_INDEX[id] ?? customPigment(id) ?? PALETTE[0]
}

/** The palette a pigment belongs to. */
func paletteOfPigment(_ pigmentId: String) -> Palette? {
  PALETTES.first { p in p.pigments.contains { $0.id == pigmentId } }
}

/** Slot index → sRGB hex: the colours a painter changed in one palette. */
typealias PaletteEdits = [Int: String]

/** A palette with some of its slots repainted by hand. */
func withEdits(_ pal: Palette, _ edits: PaletteEdits?) -> Palette {
  guard let edits, !edits.isEmpty else { return pal }
  var out = pal
  out.pigments = pal.pigments.enumerated().map { i, pig in
    if let e = edits[i], !e.isEmpty { return pigmentById(customPigmentId(e)) }
    return pig
  }
  return out
}
