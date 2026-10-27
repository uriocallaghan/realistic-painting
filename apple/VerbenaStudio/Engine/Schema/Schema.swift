/**
 * The versioned painting document (the Swift twin of @linseed/schema).
 *
 * Pure data. No UI, no GPU. Everything the engine needs to reconstruct a
 * painting (input history + physical surface metadata) lives here, and the
 * JSON keys are the web's, so a document exported from the web decodes
 * unchanged. Decoding applies zod's `.default(...)` values for missing keys
 * and rejects what the zod schema rejects (ranges, integers, enums).
 */
import Foundation

let SCHEMA_VERSION = 1

/** A value the zod schema would reject. */
struct SchemaError: Error, CustomStringConvertible {
  let message: String
  init(_ message: String) { self.message = message }
  var description: String { message }
}

/* ------------------------------------------------------------------ */
/* Decoding helpers (zod checks)                                       */
/* ------------------------------------------------------------------ */

private extension KeyedDecodingContainer {
  /** `z.number()`, optionally with `.min(lo)` / `.max(hi)` / `.positive()`. */
  func number(_ key: Key, min lo: Double? = nil, max hi: Double? = nil, positive: Bool = false) throws -> Double {
    let v = try decode(Double.self, forKey: key)
    try Self.check(v, key, min: lo, max: hi, positive: positive)
    return v
  }

  /** The same, with a default for a missing (or undefined) key. */
  func number(_ key: Key, default d: Double, min lo: Double? = nil, max hi: Double? = nil) throws -> Double {
    guard let v = try decodeIfPresent(Double.self, forKey: key) else { return d }
    try Self.check(v, key, min: lo, max: hi, positive: false)
    return v
  }

  /** An optional number (`.optional()`), range-checked when present. */
  func optionalNumber(_ key: Key, min lo: Double? = nil, max hi: Double? = nil) throws -> Double? {
    guard let v = try decodeIfPresent(Double.self, forKey: key) else { return nil }
    try Self.check(v, key, min: lo, max: hi, positive: false)
    return v
  }

  /** `z.number().int()`, optionally `.positive()` / `.min(0)`. */
  func integer(_ key: Key, min lo: Double? = nil, positive: Bool = false) throws -> Int {
    let v = try decode(Double.self, forKey: key)
    guard v.isFinite, v.rounded(.towardZero) == v, abs(v) <= 9_007_199_254_740_991 else {
      throw SchemaError("\(key.stringValue): expected an integer, got \(v)")
    }
    try Self.check(v, key, min: lo, max: nil, positive: positive)
    return Int(v)
  }

  static func check(_ v: Double, _ key: Key, min lo: Double?, max hi: Double?, positive: Bool) throws {
    if !v.isFinite { throw SchemaError("\(key.stringValue): expected a finite number") }
    if let lo, v < lo { throw SchemaError("\(key.stringValue): \(v) is below \(lo)") }
    if let hi, v > hi { throw SchemaError("\(key.stringValue): \(v) is above \(hi)") }
    if positive && !(v > 0) { throw SchemaError("\(key.stringValue): \(v) is not positive") }
  }
}

/* ------------------------------------------------------------------ */
/* Strokes                                                             */
/* ------------------------------------------------------------------ */

/** One raw input sample as delivered by the pointer (not a simulation substep). */
struct StrokeSample: Codable, Sendable {
  /** Milliseconds since stroke start. */
  var t: Double
  /** Canvas-space position in pixels. */
  var x: Double
  var y: Double
  /** Normalised pressure 0..1. */
  var p: Double
  /** Tilt in degrees, -90..90, per the Pointer Events spec. */
  var tiltX: Double
  var tiltY: Double
  /** Azimuth of the barrel in radians (0 = +x), or NaN when the stylus does not report it (JSON null). */
  var azimuth: Double

  init(t: Double, x: Double, y: Double, p: Double, tiltX: Double, tiltY: Double, azimuth: Double) {
    self.t = t
    self.x = x
    self.y = y
    self.p = p
    self.tiltX = tiltX
    self.tiltY = tiltY
    self.azimuth = azimuth
  }

  private enum CodingKeys: String, CodingKey { case t, x, y, p, tiltX, tiltY, azimuth }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    t = try c.number(.t)
    x = try c.number(.x)
    y = try c.number(.y)
    p = try c.number(.p, min: 0, max: 1)
    tiltX = try c.number(.tiltX)
    tiltY = try c.number(.tiltY)
    // NaN is written as null (JSON has no NaN).
    if try c.decodeNil(forKey: .azimuth) {
      azimuth = .nan
    } else {
      azimuth = try c.decode(Double.self, forKey: .azimuth)
    }
  }

  func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(t, forKey: .t)
    try c.encode(x, forKey: .x)
    try c.encode(y, forKey: .y)
    try c.encode(p, forKey: .p)
    try c.encode(tiltX, forKey: .tiltX)
    try c.encode(tiltY, forKey: .tiltY)
    if azimuth.isNaN { try c.encodeNil(forKey: .azimuth) } else { try c.encode(azimuth, forKey: .azimuth) }
  }
}

/** The brush loading state at the start of a stroke. */
struct BrushLoad: Codable, Hashable, Sendable {
  /** Primary pigment id from the palette. */
  var primary: String
  /** Optional secondary pigment id (two pigments on the same brush). */
  var secondary: String?
  /** 0 = only primary, 1 = only secondary. */
  var ratio: Double
  /** How much paint the brush carries, 0..1 of its capacity. */
  var amount: Double
  /** Wetness of the carried paint, 0..1 (1 = fresh from the tube with medium). */
  var wetness: Double
  /** Ink brushes: how far the ink is let down with water, 0 (straight from the stone) .. 1 (clean water). */
  var water: Double?

  init(primary: String, secondary: String?, ratio: Double, amount: Double, wetness: Double, water: Double? = nil) {
    self.primary = primary
    self.secondary = secondary
    self.ratio = ratio
    self.amount = amount
    self.wetness = wetness
    self.water = water
  }

  private enum CodingKeys: String, CodingKey { case primary, secondary, ratio, amount, wetness, water }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    primary = try c.decode(String.self, forKey: .primary)
    // `.nullable()`: the key must be there, null or a string.
    if try c.decodeNil(forKey: .secondary) {
      secondary = nil
    } else {
      secondary = try c.decode(String.self, forKey: .secondary)
    }
    ratio = try c.number(.ratio, min: 0, max: 1)
    amount = try c.number(.amount, min: 0, max: 1)
    wetness = try c.number(.wetness, min: 0, max: 1)
    water = try c.optionalNumber(.water, min: 0, max: 1)
  }

  func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(primary, forKey: .primary)
    try c.encode(secondary, forKey: .secondary)  // null when absent
    try c.encode(ratio, forKey: .ratio)
    try c.encode(amount, forKey: .amount)
    try c.encode(wetness, forKey: .wetness)
    try c.encodeIfPresent(water, forKey: .water)
  }
}

struct Stroke: Codable, Sendable {
  var id: String
  var brushId: String
  /** Brush size in canvas pixels (width of the ferrule for flat brushes). */
  var size: Double
  /** Seed for per-stroke bristle jitter. Makes the stroke reproducible. */
  var seed: Int
  var load: BrushLoad
  /** Document time (ms) at which the stroke started. Drives drying between strokes. */
  var startTime: Double
  var samples: [StrokeSample]
  /** Version of the simulation that produced this stroke. */
  var engineVersion: Int
  /** Paint layer the stroke was made on (absent: the base layer of older paintings). */
  var layer: String?

  init(
    id: String, brushId: String, size: Double, seed: Int, load: BrushLoad, startTime: Double,
    samples: [StrokeSample], engineVersion: Int, layer: String? = nil
  ) {
    self.id = id
    self.brushId = brushId
    self.size = size
    self.seed = seed
    self.load = load
    self.startTime = startTime
    self.samples = samples
    self.engineVersion = engineVersion
    self.layer = layer
  }

  private enum CodingKeys: String, CodingKey {
    case id, brushId, size, seed, load, startTime, samples, engineVersion, layer
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    brushId = try c.decode(String.self, forKey: .brushId)
    size = try c.number(.size, positive: true)
    seed = try c.integer(.seed)
    load = try c.decode(BrushLoad.self, forKey: .load)
    startTime = try c.number(.startTime)
    samples = try c.decode([StrokeSample].self, forKey: .samples)
    engineVersion = try c.integer(.engineVersion)
    layer = try c.decodeIfPresent(String.self, forKey: .layer)
  }

  func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(id, forKey: .id)
    try c.encode(brushId, forKey: .brushId)
    try c.encode(size, forKey: .size)
    try c.encode(seed, forKey: .seed)
    try c.encode(load, forKey: .load)
    try c.encode(startTime, forKey: .startTime)
    try c.encode(samples, forKey: .samples)
    try c.encode(engineVersion, forKey: .engineVersion)
    try c.encodeIfPresent(layer, forKey: .layer)
  }
}

/* ------------------------------------------------------------------ */
/* Canvas and light                                                    */
/* ------------------------------------------------------------------ */

/** sRGB of the white-primed linen ground (linear 0.82, 0.78, 0.70). */
let DEFAULT_GROUND = "#eae5da"

enum SubstratePreset: String, Codable, CaseIterable, Sendable {
  case linenFine = "linen-fine"
  case linenMedium = "linen-medium"
  case cottonCoarse = "cotton-coarse"
  case juteCoarse = "jute-coarse"
  case oilPaper = "oil-paper"
  case panelSmooth = "panel-smooth"
  // Photogrammetry scans of real fabrics and paper (CC0), sampled from height maps.
  case scanLinenRaw = "scan-linen-raw"
  case scanLinenFine = "scan-linen-fine"
  case scanCanvasHeavy = "scan-canvas-heavy"
  case scanBurlap = "scan-burlap"
  case scanPaper = "scan-paper"
  // Handmade xuan paper for ink: raw (absorbent, the ink spreads) and sized with alum (it stays put).
  case xuanRaw = "xuan-raw"
  case xuanSized = "xuan-sized"
}

/** `/^#[0-9a-fA-F]{6}$/` */
private func isHexColour(_ s: String) -> Bool {
  let u = Array(s.utf8)
  guard u.count == 7, u[0] == UInt8(ascii: "#") else { return false }
  for c in u[1...] {
    let ok =
      (c >= UInt8(ascii: "0") && c <= UInt8(ascii: "9")) || (c >= UInt8(ascii: "a") && c <= UInt8(ascii: "f"))
      || (c >= UInt8(ascii: "A") && c <= UInt8(ascii: "F"))
    if !ok { return false }
  }
  return true
}

struct CanvasSpec: Codable, Hashable, Sendable {
  var width: Int
  var height: Int
  /** Physical pitch of one pixel in micrometres (2048 px ≈ 30 cm → ~150 µm). */
  var pxPitchUm: Double
  var substratePreset: SubstratePreset
  var substrateSeed: Int
  /** Colour of the primed ground, sRGB hex. Default: white-primed linen. */
  var ground: String = DEFAULT_GROUND
  /** How hand-made the ground looks: gesso brush marks, slubs, stains. 0 = clean, 1 = rough. */
  var imperfections: Double = 0

  init(
    width: Int, height: Int, pxPitchUm: Double, substratePreset: SubstratePreset, substrateSeed: Int,
    ground: String = DEFAULT_GROUND, imperfections: Double = 0
  ) {
    self.width = width
    self.height = height
    self.pxPitchUm = pxPitchUm
    self.substratePreset = substratePreset
    self.substrateSeed = substrateSeed
    self.ground = ground
    self.imperfections = imperfections
  }

  private enum CodingKeys: String, CodingKey {
    case width, height, pxPitchUm, substratePreset, substrateSeed, ground, imperfections
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    width = try c.integer(.width, positive: true)
    height = try c.integer(.height, positive: true)
    pxPitchUm = try c.number(.pxPitchUm, positive: true)
    substratePreset = try c.decode(SubstratePreset.self, forKey: .substratePreset)
    substrateSeed = try c.integer(.substrateSeed)
    ground = try c.decodeIfPresent(String.self, forKey: .ground) ?? DEFAULT_GROUND
    if !isHexColour(ground) { throw SchemaError("ground: \(ground) is not #rrggbb") }
    imperfections = try c.number(.imperfections, default: 0, min: 0, max: 1)
  }
}

/** A `Partial<CanvasSpec>` for `createEmptyDocument`: nil fields keep the defaults. */
struct CanvasSpecPatch: Sendable {
  var width: Int? = nil
  var height: Int? = nil
  var pxPitchUm: Double? = nil
  var substratePreset: SubstratePreset? = nil
  var substrateSeed: Int? = nil
  var ground: String? = nil
  var imperfections: Double? = nil
}

struct StudioLight: Codable, Hashable, Sendable {
  /** Direction the light comes from, radians, 0 = from the right, π/2 = from the top. */
  var azimuth: Double
  /** Elevation above the canvas plane, radians (0 = raking, π/2 = frontal). */
  var elevation: Double
  var intensity: Double
  /** How deep the paint relief reads: 0 = flat colour, 1 = default, 3 = heavy impasto. Visual only. */
  var depth: Double = 1
  /** Sheen of the oil film: 0 = matte, 1 = satin oil, 2 = varnished. */
  var gloss: Double = 1
  /** Strength of the ambient occlusion in grooves and between ridges. */
  var ao: Double = 1
  /** Strength of the shadows ridges cast under the key light. */
  var shadow: Double = 1
  /** Visibility of the canvas weave under thin paint. */
  var weave: Double = 1

  /** Look settings left out default to 1 (`StudioLightInput`). */
  init(
    azimuth: Double, elevation: Double, intensity: Double, depth: Double = 1, gloss: Double = 1, ao: Double = 1,
    shadow: Double = 1, weave: Double = 1
  ) {
    self.azimuth = azimuth
    self.elevation = elevation
    self.intensity = intensity
    self.depth = depth
    self.gloss = gloss
    self.ao = ao
    self.shadow = shadow
    self.weave = weave
  }

  private enum CodingKeys: String, CodingKey {
    case azimuth, elevation, intensity, depth, gloss, ao, shadow, weave
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    azimuth = try c.number(.azimuth)
    elevation = try c.number(.elevation)
    intensity = try c.number(.intensity, min: 0)
    depth = try c.number(.depth, default: 1, min: 0)
    gloss = try c.number(.gloss, default: 1, min: 0)
    ao = try c.number(.ao, default: 1, min: 0)
    shadow = try c.number(.shadow, default: 1, min: 0)
    weave = try c.number(.weave, default: 1, min: 0)
  }
}

/** The studio lamp of a new painting: upper left, ~41° above the canvas (a slightly raking light reveals relief). */
let DEFAULT_LIGHT = StudioLight(
  azimuth: Double.pi * 0.75,
  elevation: Double.pi * 0.23,
  intensity: 1,
  depth: 1,
  gloss: 1,
  ao: 1,
  shadow: 1,
  weave: 1)

/* ------------------------------------------------------------------ */
/* Layers and the document                                             */
/* ------------------------------------------------------------------ */

/** One paint layer. Paint on a layer mixes only with wet paint on the same layer. */
struct Layer: Codable, Hashable, Identifiable, Sendable {
  var id: String
  var name: String
  var visible: Bool = true
  /** 0..1 */
  var opacity: Double = 1

  init(id: String, name: String, visible: Bool = true, opacity: Double = 1) {
    self.id = id
    self.name = name
    self.visible = visible
    self.opacity = opacity
  }

  private enum CodingKeys: String, CodingKey { case id, name, visible, opacity }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    name = try c.decode(String.self, forKey: .name)
    visible = try c.decodeIfPresent(Bool.self, forKey: .visible) ?? true
    opacity = try c.number(.opacity, default: 1, min: 0, max: 1)
  }
}

/** Paintings made before layers existed have exactly this one. */
let BASE_LAYER_ID = "base"

struct PaintingDocument: Codable, Sendable {
  var schemaVersion: Int
  var id: String
  var title: String
  var createdAt: Double
  var modifiedAt: Double
  var canvas: CanvasSpec
  var light: StudioLight
  /** Paint layers, bottom to top. */
  var layers: [Layer] = [Layer(id: BASE_LAYER_ID, name: "Layer 1", visible: true, opacity: 1)]
  /** The layer new strokes go to. */
  var activeLayer: String = BASE_LAYER_ID
  /** Complete input history. Strokes past `undoCursor` are redo-able. */
  var strokes: [Stroke]
  var undoCursor: Int
  /** Accumulated document time in ms (painting + idle), used for drying. */
  var documentTime: Double

  init(
    schemaVersion: Int, id: String, title: String, createdAt: Double, modifiedAt: Double, canvas: CanvasSpec,
    light: StudioLight, layers: [Layer] = [Layer(id: BASE_LAYER_ID, name: "Layer 1", visible: true, opacity: 1)],
    activeLayer: String = BASE_LAYER_ID, strokes: [Stroke], undoCursor: Int, documentTime: Double
  ) {
    self.schemaVersion = schemaVersion
    self.id = id
    self.title = title
    self.createdAt = createdAt
    self.modifiedAt = modifiedAt
    self.canvas = canvas
    self.light = light
    self.layers = layers
    self.activeLayer = activeLayer
    self.strokes = strokes
    self.undoCursor = undoCursor
    self.documentTime = documentTime
  }

  private enum CodingKeys: String, CodingKey {
    case schemaVersion, id, title, createdAt, modifiedAt, canvas, light, layers, activeLayer, strokes, undoCursor,
      documentTime
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    let v = try c.decode(Double.self, forKey: .schemaVersion)
    // z.literal(SCHEMA_VERSION)
    guard v == Double(SCHEMA_VERSION) else { throw SchemaError("schemaVersion: expected \(SCHEMA_VERSION), got \(v)") }
    schemaVersion = SCHEMA_VERSION
    id = try c.decode(String.self, forKey: .id)
    title = try c.decode(String.self, forKey: .title)
    createdAt = try c.number(.createdAt)
    modifiedAt = try c.number(.modifiedAt)
    canvas = try c.decode(CanvasSpec.self, forKey: .canvas)
    light = try c.decode(StudioLight.self, forKey: .light)
    if let l = try c.decodeIfPresent([Layer].self, forKey: .layers) {
      if l.isEmpty { throw SchemaError("layers: at least one layer") }
      layers = l
    } else {
      layers = [Layer(id: BASE_LAYER_ID, name: "Layer 1", visible: true, opacity: 1)]
    }
    activeLayer = try c.decodeIfPresent(String.self, forKey: .activeLayer) ?? BASE_LAYER_ID
    strokes = try c.decode([Stroke].self, forKey: .strokes)
    undoCursor = try c.integer(.undoCursor, min: 0)
    documentTime = try c.number(.documentTime)
  }
}

/** A persisted snapshot of one 64×64 tile of the physical surface. */
struct TileSnapshotMeta: Codable, Hashable, Sendable {
  struct Bytes: Codable, Hashable, Sendable {
    var paint: Int
    var height: Int
    var phys: Int
  }
  var docId: String
  var tile: Int
  /** Monotonic revision; the highest revision per tile is the current state. */
  var rev: Int
  /** Byte lengths of the three planes inside the (deflated) blob. */
  var bytes: Bytes
}

let TILE_SIZE = 64

/** `Date.now()`: milliseconds since 1970, whole, as a double. */
func dateNowMs() -> Double {
  (Date().timeIntervalSince1970 * 1000).rounded(.down)
}

func createEmptyDocument(id: String? = nil, title: String? = nil, canvas: CanvasSpecPatch? = nil) -> PaintingDocument {
  let now = dateNowMs()
  let p = canvas ?? CanvasSpecPatch()
  return PaintingDocument(
    schemaVersion: SCHEMA_VERSION,
    id: id ?? cryptoId(),
    title: title ?? "Untitled Painting",
    createdAt: now,
    modifiedAt: now,
    canvas: CanvasSpec(
      width: p.width ?? 2048,
      height: p.height ?? 2048,
      pxPitchUm: p.pxPitchUm ?? 150,
      substratePreset: p.substratePreset ?? .linenMedium,
      substrateSeed: p.substrateSeed ?? Int(jsToInt32(now.truncatingRemainder(dividingBy: 2147483647))),
      ground: p.ground ?? DEFAULT_GROUND,
      imperfections: p.imperfections ?? 0.25),
    light: DEFAULT_LIGHT,
    layers: [Layer(id: BASE_LAYER_ID, name: "Layer 1", visible: true, opacity: 1)],
    activeLayer: BASE_LAYER_ID,
    strokes: [],
    undoCursor: 0,
    documentTime: 0)
}

/** `crypto.randomUUID()`: a lowercase v4 UUID. */
func cryptoId() -> String {
  UUID().uuidString.lowercased()
}

/* ------------------------------------------------------------------ */
/* Migrations                                                          */
/* ------------------------------------------------------------------ */

typealias Migration = ([String: Any]) -> [String: Any]

/** `x ?? fallback` on a JSON value: absent or null takes the fallback. */
private func orDefault(_ v: Any?, _ fallback: Any) -> Any {
  if v == nil || v is NSNull { return fallback }
  return v!
}

/** Chain of pure v(n) → v(n+1) migrations, indexed by source version. */
private let migrations: [Double: Migration] = [
  // 0 → 1: pre-release documents had no `documentTime` and no `title`.
  0: { d in
    var o = d
    o["schemaVersion"] = 1
    o["title"] = orDefault(d["title"], "Untitled Painting")
    o["documentTime"] = orDefault(d["documentTime"], 0)
    return o
  }
]

/** `typeof x === 'number'` for a JSONSerialization value (booleans are NSNumber too). */
private func jsonNumber(_ v: Any?) -> Double? {
  guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
  return n.doubleValue
}

/** Migrate raw JSON (any older schema version) and validate it. */
func migrateDocument(_ data: Data) throws -> PaintingDocument {
  let raw = try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
  guard var doc = raw as? [String: Any] else { throw SchemaError("Not a document") }
  var v = jsonNumber(doc["schemaVersion"]) ?? 0
  // Already current: decode the original bytes (no re-serialisation of every number).
  if v >= Double(SCHEMA_VERSION) { return try validateDocument(data) }
  while v < Double(SCHEMA_VERSION) {
    guard let m = migrations[v] else { throw SchemaError("No migration from schema v\(v)") }
    doc = m(doc)
    guard let nv = jsonNumber(doc["schemaVersion"]) else { throw SchemaError("Migration lost schemaVersion") }
    v = nv
  }
  let migrated = try JSONSerialization.data(withJSONObject: doc)
  return try validateDocument(migrated)
}

/** Validate a document of the current schema (no migration). */
func validateDocument(_ data: Data) throws -> PaintingDocument {
  try JSONDecoder().decode(PaintingDocument.self, from: data)
}
