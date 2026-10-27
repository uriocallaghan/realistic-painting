import Foundation

/**
 * Brush presets. All brushes derive from the same material system: a set of
 * bristles (or a blade) that contact, deposit, pick up and displace paint.
 * The differences are geometry (shape, count, length, stiffness, splay) and
 * paint transport (capacity, deposit, pickup, groove). Nothing is a stamp.
 */

enum BrushShape: String, Codable, CaseIterable, Sendable {
  case flat, bright, filbert, round, fan, knife
}

/** The case a tool lives in: what kind of mark it makes, not what it is made of in the simulation. */
enum BrushCollection: String, Codable, CaseIterable, Sendable {
  case oil, pencil, pastel, ink
}

enum BrushStatus: String, Codable, CaseIterable, Sendable {
  case available, planned
}

/** What the tool lays when it is not a film: 'ink'. */
enum BrushMedium: String, Codable, CaseIterable, Sendable {
  case ink
}

struct BrushCollectionInfo: Identifiable, Hashable, Sendable {
  var id: BrushCollection
  var name: String
}

let COLLECTIONS: [BrushCollectionInfo] = [
  BrushCollectionInfo(id: .oil, name: "Oil"),
  BrushCollectionInfo(id: .pencil, name: "Pencils"),
  BrushCollectionInfo(id: .pastel, name: "Oil pastel"),
  BrushCollectionInfo(id: .ink, name: "Ink"),
]

/**
 * A tool. The defaults below only seed `HOG_BASE` (the TS builds every preset
 * by spreading a base object); every shipped preset sets all its fields.
 */
struct BrushPreset: Identifiable, Hashable, Sendable {
  var id: String = ""
  var name: String = ""
  /** One line for the picker. */
  var blurb: String = ""
  var status: BrushStatus = .available
  var collection: BrushCollection = .oil
  var shape: BrushShape = .flat
  /** Number of simulated bristles. */
  var bristleCount: Int = 0
  /** Ferrule thickness as a fraction of its width (ignored for round). */
  var aspect: Double = 0
  /** Bristle length in px at size 1 (scaled by brush size). */
  var lengthFactor: Double = 0
  /** Length variation per bristle, fraction of length. */
  var lengthJitter: Double = 0
  /** Spring stiffness (1/s²) and damping (1/s) of the bristle tip. */
  var stiffness: Double = 0
  var damping: Double = 0
  /** Extra damping while in contact (bristles drag on the canvas). */
  var friction: Double = 0
  /** How far the tips fan out under pressure, fraction of width. */
  var splay: Double = 0
  /** Contact footprint radius per bristle, px: base and growth with force. */
  var tipRadius: Double = 0
  var tipRadiusGain: Double = 0
  /** Maximum penetration of the ferrule towards the canvas, fraction of size. */
  var penetration: Double = 0
  /** Tip-film paint mass per bristle, per px of brush size, divided by TIP_FRACTION (µm·px² / px). Sets how thick a stroke is. */
  var capacity: Double = 0
  /**
   * Paint held up the hair at full load, as a multiple of `capacity`. Sets how far a loaded brush paints before
   * it runs dry, independently of how thick the stroke is. A loaded hog brush paints 20–30 cm.
   */
  var reservoir: Double = 0
  /** Fraction of the TIP film deposited per px of travel at unit force. */
  var depositRate: Double = 0
  /** Mass picked up into the tip from wet paint per px at unit force (µm·px² per µm of wet height). */
  var pickupRate: Double = 0
  /** Depth of the groove each bristle carves into wet paint (fraction of local height, per splat). */
  var groove: Double = 0
  /**
   * How strongly wet hairs stick together into tufts, 0..1. Tufts leave the striations and small gaps of a
   * real bristle mark; a sable stays smooth, a worn hog brush clumps a lot.
   */
  var clump: Double = 0
  /**
   * Surface roughness of the film this tool leaves (0 mirror .. 1 matte). A knife
   * presses paint into glossy plateaus; hog hair leaves a satin, striated film;
   * a dry brush a lean, matte scumble. Uniform gloss is what makes paint look plastic.
   */
  var finish: Double = 0
  /**
   * How hard the tool presses wet paste into one surface across the stroke, 0..1 (paste.wgsl). A knife blade
   * leaves a plane; the belly of a hog brush leaves the combing of its tufts; a dry brush barely touches it.
   * Absent (0) for dry media.
   */
  var press: Double? = nil
  /**
   * How much a dry, waxy stick (oil pastel, crayon) breaks into small crumbs as it is dragged, 0..1. Absent for
   * oil paint: paint is a plastic paste and does not crumble (paste.wgsl shapes it).
   */
  var crumble: Double? = nil
  /**
   * How much of the surface's tooth a dry medium skips, 0..1. Paint flows into the valleys of the weave; a pencil
   * or a pastel stick only rubs off on the peaks, and pressing harder pushes it further down. 0 for oil paint
   * and ink; below 0 for a fluid that floods the valleys even from a nearly empty tool.
   */
  var tooth: Double = 0
  /**
   * Wetness of what the tool lays, overriding the loaded paint's: 0 for graphite (it never smears or mixes), a
   * little for wax. Absent for oil paint, whose wetness is the load's (and for ink, whose water is its own).
   */
  var wetness: Double? = nil
  /**
   * How much more a film of this medium covers and hides than oil paint of the same thickness. Ink is pigment
   * ground far finer and denser in very little binder and wets the whole surface: a film a few µm thick is
   * already solid colour. Default 1.
   */
  var hidingGain: Double? = nil
  /**
   * What the tool lays: absent for a film (oil paint, graphite, wax), 'ink' for ink and water that soak into
   * the ground and spread through it before they fix (stroke/wash.swift).
   */
  var medium: BrushMedium? = nil
  /**
   * What binds the film the tool lays, −1..1 (the film's `phys.y`, mixed by mass where media meet):
   * −1 loose dust (graphite, charcoal: no binder, smudges and lifts into wet paint), 0 drying oil (paint),
   * +1 wax (oil pastel, crayon: never hardens, sheds water, softens under oil). Default 0. Ignored by tools
   * that never carry their own material (blender, rag, colour shaper): they move what they find.
   */
  var binder: Double? = nil
  /**
   * How hard the point is against a soft film, 0..1: a hard lead or a crayon point carves through wet oil or a
   * waxy layer (sgraffito) instead of riding over it; a soft pastel only smears. Default 0 (hair, rag).
   */
  var hardness: Double? = nil
  /** An ink brush loaded with clean water only, whatever colour is picked. */
  var waterOnly: Bool? = nil
  /**
   * A solid stick (pencil, pastel): it is never dipped, so it always lays its full body and never runs dry.
   */
  var solid: Bool? = nil
  /** Lateral wander of each hair as it drags over the canvas tooth, as a fraction of the brush size. */
  var wander: Double = 0
  /**
   * False for tools that never carry paint from the palette (blender, rag): they start clean and only pick
   * up, move and lay down the wet paint they meet on the canvas.
   */
  var loadsPaint: Bool = false
  /** Minimum size / maximum size in px. */
  var sizeRange: [Double] = [0, 0]
  /**
   * Largest size whose hairs, at their natural footprint, still close the gaps
   * between them. Bigger brushes keep the same hair count with thicker hairs
   * (see `hairScale`), like a house-painting brush next to an artist's flat.
   */
  var hairSize: Double = 0
  var defaultSize: Double = 0

  /** `{ ...this, ...changes }`: a copy with some fields changed. */
  func with(_ changes: (inout BrushPreset) -> Void) -> BrushPreset {
    var p = self
    changes(&p)
    return p
  }
}

private let HOG_BASE = BrushPreset().with {
  $0.collection = .oil
  $0.tooth = 0
  $0.finish = 0.42
  $0.press = 0.3
  $0.status = .available
  $0.lengthJitter = 0.03
  $0.stiffness = 9000
  $0.damping = 150
  $0.friction = 110
  $0.tipRadius = 1.0
  $0.tipRadiusGain = 1.3
  $0.penetration = 0.12
  $0.capacity = 460
  $0.reservoir = 13
  $0.depositRate = 0.1
  $0.pickupRate = 0.25
  $0.clump = 0.45
  $0.wander = 0.025
  $0.loadsPaint = true
}

let HOG_FLAT = HOG_BASE.with {
  $0.id = "hog-flat"
  $0.name = "Hog Bristle Flat"
  $0.blurb = "Stiff hog hair, long and flat. The workhorse: ridged, loaded strokes."
  $0.shape = .flat
  $0.bristleCount = 144
  $0.aspect = 0.22
  $0.lengthFactor = 1.6
  $0.splay = 0.22
  $0.groove = 0.14
  $0.sizeRange = [8, 320]
  $0.hairSize = 48
  $0.defaultSize = 64
}

let HOG_BRIGHT = HOG_BASE.with {
  $0.finish = 0.45
  $0.press = 0.35
  $0.id = "hog-bright"
  $0.name = "Hog Bristle Bright"
  $0.blurb = "Short, square and very stiff. Thick impasto dabs with a clean edge."
  $0.shape = .bright
  $0.bristleCount = 128
  $0.aspect = 0.28
  $0.lengthFactor = 1.0
  $0.stiffness = 14000
  $0.damping = 190
  $0.friction = 90
  $0.splay = 0.1
  $0.penetration = 0.1
  $0.capacity = 520
  $0.reservoir = 12
  $0.depositRate = 0.12
  $0.groove = 0.18
  $0.clump = 0.35
  $0.wander = 0.015
  $0.sizeRange = [8, 280]
  $0.hairSize = 48
  $0.defaultSize = 56
}

let FILBERT = HOG_BASE.with {
  $0.finish = 0.38
  $0.press = 0.35
  $0.id = "filbert"
  $0.name = "Filbert"
  $0.blurb = "Rounded corners, softer hair. Tapered, blended edges."
  $0.shape = .filbert
  $0.bristleCount = 120
  $0.aspect = 0.3
  $0.lengthFactor = 1.7
  $0.stiffness = 6000
  $0.damping = 130
  $0.splay = 0.18
  $0.tipRadiusGain = 1.2
  $0.depositRate = 0.09
  $0.groove = 0.1
  $0.clump = 0.35
  $0.sizeRange = [8, 300]
  $0.hairSize = 48
  $0.defaultSize = 64
}

let ROUND = HOG_BASE.with {
  $0.finish = 0.36
  $0.press = 0.3
  $0.id = "round"
  $0.name = "Round"
  $0.blurb = "A pointed tip. Light pressure draws a line; press to open it up."
  $0.shape = .round
  $0.bristleCount = 110
  $0.aspect = 1
  $0.lengthFactor = 2.0
  $0.stiffness = 5000
  $0.damping = 120
  $0.friction = 100
  $0.splay = 0.5
  $0.tipRadius = 0.9
  $0.tipRadiusGain = 1.2
  $0.penetration = 0.22
  $0.capacity = 340
  $0.reservoir = 16
  $0.groove = 0.1
  $0.clump = 0.25
  $0.wander = 0.03
  $0.sizeRange = [4, 200]
  $0.hairSize = 36
  $0.defaultSize = 40
}

let FAN = HOG_BASE.with {
  $0.finish = 0.5
  $0.press = 0.25
  $0.id = "fan"
  $0.name = "Fan"
  $0.blurb = "Sparse hairs on a wide arc. Breaks paint into fine parallel marks."
  $0.shape = .fan
  $0.bristleCount = 48
  $0.aspect = 0.12
  $0.lengthFactor = 1.5
  $0.lengthJitter = 0.08
  $0.stiffness = 7000
  $0.damping = 140
  $0.splay = 0.3
  $0.tipRadius = 0.9
  $0.tipRadiusGain = 1.0
  $0.penetration = 0.1
  $0.capacity = 140
  $0.reservoir = 12
  $0.pickupRate = 0.3
  $0.groove = 0.12
  $0.sizeRange = [16, 360]
  $0.hairSize = 120
  $0.defaultSize = 100
}

let SABLE_FLAT = HOG_BASE.with {
  $0.finish = 0.28
  $0.press = 0.45
  $0.id = "sable-flat"
  $0.name = "Sable Flat"
  $0.blurb = "Very soft, dense, fine hair. Smooth films and glazes, almost no ridges."
  $0.shape = .flat
  $0.bristleCount = 200
  $0.aspect = 0.2
  $0.lengthFactor = 1.4
  $0.lengthJitter = 0.02
  $0.stiffness = 3000
  $0.damping = 110
  $0.friction = 60
  $0.splay = 0.12
  $0.tipRadius = 0.6
  $0.tipRadiusGain = 0.8
  $0.penetration = 0.14
  $0.capacity = 220
  $0.reservoir = 14
  $0.depositRate = 0.07
  $0.pickupRate = 0.15
  $0.groove = 0.03
  $0.clump = 0.1
  $0.wander = 0.008
  $0.sizeRange = [6, 260]
  $0.hairSize = 40
  $0.defaultSize = 60
}

let PALETTE_KNIFE = HOG_BASE.with {
  $0.finish = 0.3
  $0.press = 0.9
  $0.id = "palette-knife"
  $0.name = "Palette Knife"
  $0.blurb = "A steel edge. Spreads thick paint flat, scrapes wet paint away."
  $0.shape = .knife
  $0.bristleCount = 96
  $0.aspect = 0.05
  $0.lengthFactor = 0.6
  $0.lengthJitter = 0
  $0.stiffness = 30000
  $0.damping = 350
  $0.friction = 60
  $0.splay = 0
  $0.tipRadius = 2.5
  $0.tipRadiusGain = 1.5
  $0.penetration = 0.08
  $0.capacity = 1400
  $0.reservoir = 10
  $0.depositRate = 0.06
  $0.pickupRate = 0.6
  $0.groove = 0.02
  $0.clump = 0
  $0.wander = 0
  $0.sizeRange = [12, 360]
  $0.hairSize = 120
  $0.defaultSize = 80
}

let DRY_BRUSH = HOG_BASE.with {
  $0.finish = 0.6
  $0.press = 0.1
  $0.id = "dry-brush"
  $0.name = "Dry Brush"
  $0.blurb = "Stiff hair with almost no paint. Scumbles over the tops of the weave."
  $0.shape = .flat
  $0.bristleCount = 96
  $0.aspect = 0.22
  $0.lengthFactor = 1.4
  $0.lengthJitter = 0.1
  $0.stiffness = 12000
  $0.damping = 170
  $0.splay = 0.15
  $0.tipRadius = 0.6
  $0.tipRadiusGain = 0.5
  $0.capacity = 80
  $0.reservoir = 8
  $0.depositRate = 0.1
  $0.pickupRate = 0.05
  $0.groove = 0.1
  $0.clump = 0.6
  $0.wander = 0.03
  $0.sizeRange = [8, 320]
  $0.hairSize = 64
  $0.defaultSize = 64
}

let RIGGER = HOG_BASE.with {
  $0.finish = 0.3
  $0.press = 0.2
  $0.id = "rigger"
  $0.name = "Rigger"
  $0.blurb = "Very long, thin hair that holds a lot of paint. Lines, branches, rigging."
  $0.shape = .round
  $0.bristleCount = 48
  $0.aspect = 1
  $0.lengthFactor = 4.2
  $0.lengthJitter = 0.04
  $0.stiffness = 2600
  $0.damping = 100
  $0.friction = 80
  $0.splay = 0.3
  $0.tipRadius = 0.7
  $0.tipRadiusGain = 0.9
  $0.penetration = 0.3
  $0.capacity = 320
  $0.reservoir = 22
  $0.depositRate = 0.08
  $0.groove = 0.05
  $0.clump = 0.15
  $0.wander = 0.02
  $0.sizeRange = [2, 40]
  $0.hairSize = 18
  $0.defaultSize = 12
}

/** A clean, soft brush: no paint of its own, it softens and fuses the wet paint it crosses. */
let BLENDER = HOG_BASE.with {
  $0.finish = 0.3
  $0.press = 0.5
  $0.id = "blender"
  $0.name = "Blender"
  $0.blurb = "A clean, soft brush. Softens edges and fuses wet colours without adding paint."
  $0.shape = .filbert
  $0.bristleCount = 170
  $0.aspect = 0.3
  $0.lengthFactor = 1.6
  $0.lengthJitter = 0.03
  $0.stiffness = 3200
  $0.damping = 120
  $0.friction = 70
  $0.splay = 0.2
  $0.tipRadius = 0.8
  $0.tipRadiusGain = 1.0
  $0.penetration = 0.15
  $0.capacity = 260
  $0.reservoir = 0
  $0.depositRate = 0.14
  $0.pickupRate = 0.4
  $0.groove = 0.03
  $0.clump = 0.12
  $0.wander = 0.01
  $0.loadsPaint = false
  $0.sizeRange = [8, 360]
  $0.hairSize = 48
  $0.defaultSize = 80
}

/** A cotton rag: lifts wet paint off the canvas (the oil painter's eraser); dry paint stays. */
let RAG = HOG_BASE.with {
  $0.finish = 0.7
  $0.press = 0.2
  $0.id = "rag"
  $0.name = "Rag"
  $0.blurb = "A cotton rag. Wipes wet paint off and reveals the canvas; dry layers stay."
  $0.shape = .flat
  $0.bristleCount = 200
  $0.aspect = 0.7
  $0.lengthFactor = 0.5
  $0.lengthJitter = 0.12
  $0.stiffness = 6000
  $0.damping = 200
  $0.friction = 120
  $0.splay = 0.1
  $0.tipRadius = 1.4
  $0.tipRadiusGain = 1.2
  $0.penetration = 0.2
  $0.capacity = 2400
  $0.reservoir = 0
  $0.depositRate = 0.004
  $0.pickupRate = 1.6
  $0.groove = 0
  $0.clump = 0.3
  $0.wander = 0.08
  $0.loadsPaint = false
  $0.sizeRange = [16, 600]
  $0.hairSize = 160
  $0.defaultSize = 130
}

/* ------------------------------------------------------------------ */
/* Pencils. A solid point that wears against the tooth: no hairs to splay,
 * no paint to run out of, nothing wet to smear. The core is a dense disc of
 * stiff "hairs" so the same contact model draws it; `tooth` makes it bite
 * only the peaks of the surface unless pressed hard. */

private let PENCIL_BASE = HOG_BASE.with {
  $0.collection = .pencil
  $0.solid = true
  $0.wetness = 0
  $0.shape = .round
  $0.aspect = 1
  $0.lengthJitter = 0.01
  $0.stiffness = 40000
  $0.damping = 420
  $0.friction = 60
  $0.splay = 0.04
  $0.tipRadius = 0.7
  $0.tipRadiusGain = 0.6
  $0.reservoir = 400
  $0.pickupRate = 0.02
  $0.groove = 0
  $0.clump = 0
  $0.crumble = 0
  $0.wander = 0.004
}

let PENCIL_2H = PENCIL_BASE.with {
  $0.binder = -1
  $0.hardness = 1
  $0.id = "pencil-2h"
  $0.name = "2H Pencil"
  $0.blurb = "Hard, fine lead. Light, crisp lines that only graze the tooth."
  $0.finish = 0.32
  $0.tooth = 0.68
  $0.bristleCount = 40
  $0.lengthFactor = 0.9
  $0.penetration = 0.12
  $0.capacity = 40
  $0.depositRate = 0.16
  // Graphite is dense: a film a micron thick already reads as a grey line.
  $0.hidingGain = 1.9
  $0.sizeRange = [1, 12]
  $0.hairSize = 12
  $0.defaultSize = 3
}

let PENCIL_HB = PENCIL_BASE.with {
  $0.binder = -1
  $0.hardness = 0.8
  $0.id = "pencil-hb"
  $0.name = "HB Pencil"
  $0.blurb = "The everyday lead. Sketching and hatching; pressure darkens the line."
  $0.finish = 0.3
  $0.tooth = 0.66
  $0.bristleCount = 48
  $0.lengthFactor = 0.9
  $0.penetration = 0.16
  $0.capacity = 45
  $0.depositRate = 0.2
  $0.hidingGain = 2.4
  $0.sizeRange = [1, 16]
  $0.hairSize = 16
  $0.defaultSize = 3
}

let PENCIL_6B = PENCIL_BASE.with {
  $0.binder = -1
  $0.hardness = 0.5
  $0.id = "pencil-6b"
  $0.name = "6B Pencil"
  $0.blurb = "Soft, dark lead with a graphite sheen. Rich tone, grainy at a light touch."
  $0.finish = 0.26
  $0.tooth = 0.6
  $0.bristleCount = 64
  $0.lengthFactor = 0.8
  $0.stiffness = 24000
  $0.splay = 0.08
  $0.tipRadiusGain = 0.9
  $0.penetration = 0.22
  $0.capacity = 90
  $0.depositRate = 0.26
  $0.hidingGain = 2.2
  $0.crumble = 0.1
  $0.sizeRange = [2, 24]
  $0.hairSize = 24
  $0.defaultSize = 5
}

let CHARCOAL_PENCIL = PENCIL_BASE.with {
  $0.binder = -1
  $0.hardness = 0.45
  $0.id = "charcoal-pencil"
  $0.name = "Charcoal Pencil"
  $0.blurb = "Compressed charcoal in wood. Velvet-matte blacks that break on the grain."
  $0.finish = 0.9
  $0.tooth = 0.7
  $0.bristleCount = 64
  $0.lengthFactor = 0.8
  $0.stiffness = 26000
  $0.splay = 0.06
  $0.tipRadiusGain = 0.8
  $0.penetration = 0.2
  $0.capacity = 100
  $0.depositRate = 0.28
  $0.hidingGain = 1.8
  $0.pickupRate = 0.05
  $0.crumble = 0.35
  $0.wander = 0.008
  $0.sizeRange = [2, 24]
  $0.hairSize = 24
  $0.defaultSize = 6
}

let COLOUR_PENCIL = PENCIL_BASE.with {
  $0.binder = 0.6
  $0.hardness = 0.7
  $0.id = "colour-pencil"
  $0.name = "Colour Pencil"
  $0.blurb = "Waxy coloured lead. Builds up in layers; burnish hard to fill the grain."
  $0.finish = 0.62
  $0.tooth = 0.66
  $0.wetness = 0.04
  $0.bristleCount = 52
  $0.lengthFactor = 0.9
  $0.penetration = 0.24
  $0.capacity = 110
  $0.depositRate = 0.18
  $0.hidingGain = 1.5
  $0.sizeRange = [1, 18]
  $0.hairSize = 18
  $0.defaultSize = 4
}

let GRAPHITE_STICK = PENCIL_BASE.with {
  $0.binder = -1
  $0.hardness = 0.35
  $0.id = "graphite-stick"
  $0.name = "Graphite Stick"
  $0.blurb = "A woodless block laid on its side. Broad, even tone that reveals the weave."
  $0.shape = .bright
  $0.finish = 0.28
  $0.tooth = 0.85
  $0.bristleCount = 160
  $0.aspect = 0.3
  $0.lengthFactor = 0.4
  $0.lengthJitter = 0
  $0.stiffness = 30000
  $0.splay = 0
  $0.tipRadius = 1.0
  $0.tipRadiusGain = 0.7
  $0.penetration = 0.14
  $0.capacity = 30
  $0.depositRate = 0.22
  $0.sizeRange = [8, 120]
  $0.hairSize = 40
  $0.defaultSize = 48
}

/* ------------------------------------------------------------------ */
/* Oil pastels and crayons. Pigment bound in wax and oil: a stick that is
 * soft enough to leave a body of colour, waxy enough to skip the valleys at
 * a light touch and crumble at the edges, and it stays workable (smudges,
 * blends, scrapes) because it never dries. */

private let PASTEL_BASE = HOG_BASE.with {
  $0.collection = .pastel
  $0.solid = true
  $0.wetness = 0.35
  $0.lengthJitter = 0.02
  $0.stiffness = 26000
  $0.damping = 360
  $0.friction = 90
  $0.splay = 0.03
  $0.tipRadius = 1.1
  $0.tipRadiusGain = 1.0
  $0.reservoir = 120
  $0.pickupRate = 0.12
  $0.groove = 0.02
  $0.clump = 0
  $0.wander = 0.006
}

let OIL_PASTEL = PASTEL_BASE.with {
  $0.binder = 1
  $0.hardness = 0.12
  $0.id = "oil-pastel"
  $0.name = "Oil Pastel"
  $0.blurb = "The worn end of a pastel stick. Creamy colour that catches on the grain."
  $0.shape = .bright
  $0.finish = 0.55
  $0.crumble = 0.75
  $0.tooth = 0.78
  $0.bristleCount = 150
  $0.aspect = 0.6
  $0.lengthFactor = 0.5
  $0.penetration = 0.1
  $0.capacity = 110
  $0.depositRate = 0.12
  $0.sizeRange = [8, 60]
  $0.hairSize = 40
  $0.defaultSize = 36
}

let PASTEL_SIDE = PASTEL_BASE.with {
  $0.binder = 1
  $0.hardness = 0.1
  $0.id = "pastel-side"
  $0.name = "Pastel Side"
  $0.blurb = "A broken stick dragged on its side. Wide, skipping passes over the weave."
  $0.shape = .bright
  $0.finish = 0.58
  $0.crumble = 0.6
  $0.tooth = 0.88
  $0.bristleCount = 180
  $0.aspect = 0.3
  $0.lengthFactor = 0.35
  $0.lengthJitter = 0.01
  $0.splay = 0
  $0.penetration = 0.06
  $0.capacity = 90
  $0.depositRate = 0.12
  $0.sizeRange = [16, 140]
  $0.hairSize = 60
  $0.defaultSize = 80
}

let SOFT_PASTEL = PASTEL_BASE.with {
  $0.binder = 1
  $0.hardness = 0.03
  $0.id = "soft-oil-pastel"
  $0.name = "Soft Oil Pastel"
  $0.blurb = "Extra-soft, buttery stick. Thick, smearable colour that buries the grain."
  $0.shape = .bright
  $0.finish = 0.5
  $0.crumble = 0.9
  $0.tooth = 0.5
  $0.wetness = 0.5
  $0.bristleCount = 160
  $0.aspect = 0.65
  $0.lengthFactor = 0.6
  $0.stiffness = 14000
  $0.splay = 0.08
  $0.tipRadiusGain = 1.3
  $0.penetration = 0.16
  $0.capacity = 230
  $0.depositRate = 0.11
  $0.pickupRate = 0.2
  $0.groove = 0.05
  $0.sizeRange = [8, 70]
  $0.hairSize = 44
  $0.defaultSize = 40
}

let WAX_CRAYON = PASTEL_BASE.with {
  $0.binder = 1
  $0.hardness = 0.4
  $0.id = "wax-crayon"
  $0.name = "Wax Crayon"
  $0.blurb = "Hard paraffin crayon. Thin, waxy, shiny strokes full of bare grain."
  $0.shape = .round
  $0.finish = 0.4
  $0.crumble = 0.3
  $0.tooth = 0.85
  $0.wetness = 0.05
  $0.bristleCount = 90
  $0.aspect = 1
  $0.lengthFactor = 0.5
  $0.stiffness = 34000
  $0.splay = 0.02
  $0.tipRadius = 1.0
  $0.tipRadiusGain = 0.7
  $0.penetration = 0.3
  $0.capacity = 110
  $0.depositRate = 0.16
  $0.pickupRate = 0.04
  $0.groove = 0
  $0.sizeRange = [4, 40]
  $0.hairSize = 30
  $0.defaultSize = 20
}

let OIL_BAR = PASTEL_BASE.with {
  $0.binder = 0.2
  $0.hardness = 0.03
  $0.id = "oil-bar"
  $0.name = "Oil Bar"
  $0.blurb = "Oil paint in a fat stick. Juicy, wet impasto drawn straight onto the canvas."
  $0.shape = .filbert
  $0.finish = 0.36
  $0.crumble = 0.55
  $0.tooth = 0.12
  $0.wetness = 0.85
  $0.bristleCount = 170
  $0.aspect = 0.85
  $0.lengthFactor = 0.7
  $0.stiffness = 9000
  $0.splay = 0.12
  $0.tipRadius = 1.2
  $0.tipRadiusGain = 1.4
  $0.penetration = 0.2
  $0.capacity = 520
  $0.reservoir = 60
  $0.depositRate = 0.1
  $0.pickupRate = 0.25
  $0.groove = 0.08
  $0.sizeRange = [10, 90]
  $0.hairSize = 50
  $0.defaultSize = 50
}

/** A rubber-tipped colour shaper: no colour of its own, it pushes, smudges and blends pastel and paint. */
let COLOUR_SHAPER = PASTEL_BASE.with {
  $0.hardness = 0.25
  $0.id = "colour-shaper"
  $0.name = "Colour Shaper"
  $0.blurb = "A firm rubber tip. Smudges, blends and pushes pastel without adding any."
  $0.shape = .filbert
  $0.solid = false
  $0.wetness = nil
  $0.finish = 0.45
  $0.crumble = 0.2
  $0.tooth = 0
  $0.bristleCount = 140
  $0.aspect = 0.7
  $0.lengthFactor = 0.6
  $0.stiffness = 18000
  $0.splay = 0.05
  $0.tipRadius = 1.0
  $0.tipRadiusGain = 1.1
  $0.penetration = 0.16
  $0.capacity = 260
  $0.reservoir = 0
  $0.depositRate = 0.16
  $0.pickupRate = 0.45
  $0.groove = 0.02
  $0.loadsPaint = false
  $0.sizeRange = [6, 60]
  $0.hairSize = 40
  $0.defaultSize = 32
}

/* ------------------------------------------------------------------ */
/* Ink (Chinese ink painting). Soot and glue let down with water, laid with
 * soft Chinese brushes that hold a lot of liquid. The brush lays ink and
 * water, not a paste: the water runs through the paper and carries the ink
 * with it until the fibres catch it (stroke/wash.ts). How dark the ink is
 * comes from how much water it is let down with (load.water); every brush
 * is loaded darker at the tip than in the belly, so one stroke holds several
 * tones. As the brush runs dry its hairs part and the stroke breaks into
 * flying white. */

private let INK_BASE = HOG_BASE.with {
  $0.collection = .ink
  $0.medium = .ink
  $0.tooth = 0
  $0.finish = 0.7
  $0.groove = 0
  $0.pickupRate = 0.04
  $0.shape = .round
  $0.aspect = 1
  $0.lengthJitter = 0.03
}

let LANZHU_BRUSH = INK_BASE.with {
  $0.id = "lanzhu-brush"
  $0.name = "Orchid & Bamboo"
  $0.blurb = "A springy wolf-and-goat round with a sharp point. Leaves, stems, orchids: press, lift, turn."
  $0.bristleCount = 110
  $0.lengthFactor = 2.4
  $0.stiffness = 6000
  $0.damping = 130
  $0.friction = 80
  $0.splay = 0.5
  $0.tipRadius = 0.8
  $0.tipRadiusGain = 1.2
  $0.penetration = 0.3
  $0.capacity = 420
  $0.reservoir = 14
  $0.depositRate = 0.1
  $0.clump = 0.25
  $0.wander = 0.015
  $0.sizeRange = [4, 80]
  $0.hairSize = 36
  $0.defaultSize = 36
}

let GOAT_BRUSH = INK_BASE.with {
  $0.id = "goat-brush"
  $0.name = "Goat-hair Brush"
  $0.blurb = "Soft, absorbent goat hair with a big belly. Wet, full strokes that bloom into the paper."
  $0.bristleCount = 160
  $0.lengthFactor = 2.2
  $0.stiffness = 2500
  $0.damping = 100
  $0.friction = 70
  $0.splay = 0.65
  $0.tipRadius = 0.85
  $0.tipRadiusGain = 1.3
  $0.penetration = 0.35
  $0.capacity = 600
  $0.reservoir = 20
  $0.depositRate = 0.09
  $0.clump = 0.3
  $0.wander = 0.02
  $0.sizeRange = [8, 160]
  $0.hairSize = 48
  $0.defaultSize = 80
}

let LEAF_VEIN_BRUSH = INK_BASE.with {
  $0.id = "leaf-vein-brush"
  $0.name = "Leaf-vein Brush"
  $0.blurb = "A slim wolf-hair liner. Veins, whiskers, outlines: long even lines from a full tip."
  $0.bristleCount = 40
  $0.lengthFactor = 3
  $0.lengthJitter = 0.02
  $0.stiffness = 7000
  $0.damping = 140
  $0.friction = 70
  $0.splay = 0.25
  $0.tipRadius = 0.6
  $0.tipRadiusGain = 0.8
  $0.penetration = 0.25
  $0.capacity = 260
  $0.reservoir = 18
  $0.depositRate = 0.1
  $0.clump = 0.1
  $0.wander = 0.008
  $0.sizeRange = [2, 24]
  $0.hairSize = 16
  $0.defaultSize = 10
}

let MOUNTAIN_HORSE_BRUSH = INK_BASE.with {
  $0.id = "mountain-horse-brush"
  $0.name = "Mountain-horse Brush"
  $0.blurb = "Stiff, coarse hair that holds little. Rocks, bark and texture strokes that break into flying white."
  $0.bristleCount = 90
  $0.lengthFactor = 1.6
  $0.lengthJitter = 0.08
  $0.stiffness = 11000
  $0.damping = 160
  $0.friction = 100
  $0.splay = 0.45
  $0.tipRadius = 0.7
  $0.tipRadiusGain = 0.8
  $0.penetration = 0.2
  $0.capacity = 160
  $0.reservoir = 5
  $0.depositRate = 0.14
  $0.clump = 0.55
  $0.wander = 0.03
  $0.sizeRange = [6, 120]
  $0.hairSize = 40
  $0.defaultSize = 56
}

let PAIBI_BRUSH = INK_BASE.with {
  $0.id = "paibi"
  $0.name = "Paibi Wash Brush"
  $0.blurb = "A row of goat brushes bound flat. Skies, mist and grounds in broad, even washes."
  $0.shape = .flat
  $0.bristleCount = 200
  $0.aspect = 0.18
  $0.lengthFactor = 1.6
  $0.lengthJitter = 0.02
  $0.stiffness = 2600
  $0.damping = 110
  $0.friction = 60
  $0.splay = 0.12
  $0.tipRadius = 0.8
  $0.tipRadiusGain = 1
  $0.penetration = 0.18
  $0.capacity = 480
  $0.reservoir = 16
  $0.depositRate = 0.08
  $0.clump = 0.08
  $0.wander = 0.006
  $0.sizeRange = [20, 360]
  $0.hairSize = 60
  $0.defaultSize = 160
}

/** Clean water on a soft brush: it carries no ink, it dilutes, spreads and blooms the wet ink it meets. */
let WATER_BRUSH = INK_BASE.with {
  $0.id = "water-brush"
  $0.name = "Water Brush"
  $0.blurb = "Clean water. Softens and spreads wet ink, opens blooms; dry ink stays where it is."
  $0.waterOnly = true
  $0.bristleCount = 120
  $0.lengthFactor = 2
  $0.stiffness = 3000
  $0.damping = 110
  $0.friction = 70
  $0.splay = 0.5
  $0.tipRadius = 0.85
  $0.tipRadiusGain = 1.2
  $0.penetration = 0.3
  $0.capacity = 560
  $0.reservoir = 18
  $0.depositRate = 0.1
  $0.clump = 0.2
  $0.wander = 0.015
  $0.sizeRange = [6, 120]
  $0.hairSize = 40
  $0.defaultSize = 60
}

let BRUSHES: [BrushPreset] = [
  HOG_FLAT,
  HOG_BRIGHT,
  FILBERT,
  ROUND,
  RIGGER,
  FAN,
  SABLE_FLAT,
  DRY_BRUSH,
  PALETTE_KNIFE,
  BLENDER,
  RAG,
  PENCIL_2H,
  PENCIL_HB,
  PENCIL_6B,
  CHARCOAL_PENCIL,
  COLOUR_PENCIL,
  GRAPHITE_STICK,
  OIL_PASTEL,
  SOFT_PASTEL,
  PASTEL_SIDE,
  WAX_CRAYON,
  OIL_BAR,
  COLOUR_SHAPER,
  LANZHU_BRUSH,
  GOAT_BRUSH,
  LEAF_VEIN_BRUSH,
  MOUNTAIN_HORSE_BRUSH,
  PAIBI_BRUSH,
  WATER_BRUSH,
]

/** Tools that were replaced, by the tool that took their place (saved brush settings still open). */
private let RENAMED: [String: String] = [
  "fineliner": "leaf-vein-brush",
  "dip-pen": "leaf-vein-brush",
  "brush-pen": "lanzhu-brush",
  "calligraphy-nib": "lanzhu-brush",
  "sumi-brush": "goat-brush",
  "ink-wash": "paibi",
]

/*
 * deposit.wgsl BINDER_INHERIT (a tool that carries no material of its own leaves the film's binder as it is)
 * is the global `BINDER_INHERIT` of Stroke/media.swift: presets.ts and media.ts both export it, with the same value.
 */

/** The binder a tool's film carries (params6.z), or BINDER_INHERIT. */
func toolBinder(_ preset: BrushPreset) -> Double {
  preset.loadsPaint ? (preset.binder ?? 0) : BINDER_INHERIT
}

/** The preset of `id` (or of the tool that replaced it), nil when no tool has that id. */
func brushByIdOrNil(_ id: String) -> BrushPreset? {
  let want = RENAMED[id] ?? id
  return BRUSHES.first { $0.id == want }
}

/**
 * The preset of `id`. The TS throws `Unknown brush <id>` here; an unknown id is a programming error
 * (strokes and settings only store ids from BRUSHES or RENAMED), so this asserts in debug builds and falls
 * back to the hog flat in release instead of forcing `try` on every caller. Use `brushByIdOrNil` to test.
 */
func brushById(_ id: String) -> BrushPreset {
  if let b = brushByIdOrNil(id) { return b }
  assertionFailure("Unknown brush \(id)")
  return HOG_FLAT
}

/**
 * Paint mass one bristle holds at full load for a brush of `size` px. A big
 * brush splits the same paint over more hairs, so the film stays as thick.
 */
func brushCapacity(_ preset: BrushPreset, _ size: Double) -> Double {
  (preset.capacity * size * Double(preset.bristleCount)) / Double(hairCount(preset, size))
}

/** How many times larger than `hairSize` the brush is (1 at or below it). */
func hairGrowth(_ preset: BrushPreset, _ size: Double) -> Double {
  max(1, size / preset.hairSize)
}

/**
 * Hairs simulated for a brush of `size` px. Beyond `hairSize` a brush gains
 * hairs (up to MAX_BRISTLES) so a wide stroke keeps fine striations instead
 * of a few thick strands. A knife's samples are a straight edge: fixed count.
 */
func hairCount(_ preset: BrushPreset, _ size: Double) -> Int {
  if preset.shape == .knife { return preset.bristleCount }
  return min(MAX_BRISTLES, Int(jsRound(Double(preset.bristleCount) * hairGrowth(preset, size))))
}

/** Footprint radius multiplier of each hair, so the hairs still close the gaps between them. */
func hairScale(_ preset: BrushPreset, _ size: Double) -> Double {
  hairGrowth(preset, size) * (Double(preset.bristleCount) / Double(hairCount(preset, size))).squareRoot()
}

/** Two-compartment bristle constants shared by the WGSL and the CPU twin. */

let TIP_FRACTION = 0.08
let REFILL_RATE = 0.25
let TIP_OVERFILL = 1.5
/**
 * Capillary flow: the reservoir feeds the tip at a rate that falls with its saturation (reservoir mass over that
 * of a fully loaded brush), so a light dip lays thin films and every stroke thins out gradually, ending in a
 * dry-brush scumble instead of stopping dead. flow = REFILL_RATE × (FLOW_FLOOR + (1 − FLOW_FLOOR) × sat^0.75).
 */
let FLOW_FLOOR = 0.12
/**
 * Saturated hair holds a full film at its tips; a lightly dipped or emptying brush holds less. The tip is refilled
 * towards tipCap × (TIP_TARGET_MIN + (1 − TIP_TARGET_MIN) × sat^0.6): thin glazes from a light dip, and strokes
 * that thin out as the brush runs dry.
 */
let TIP_TARGET_MIN = 0.15

/**
 * Below its default size a brush holds less paint than it spends: the paint up the hair goes with the hair's
 * volume (~size³) while a stroke spends it with its width (~size). Distance painted per load falls as
 * (size / defaultSize)^RESERVOIR_FALLOFF, so a small brush runs dry after a short mark instead of painting as
 * far as a big one. At and above the default size a brush paints the preset's `reservoir` distance.
 */
let RESERVOIR_FALLOFF = 1.5

/** Reservoir mass one bristle holds at full load (paint up the hair, excluding the tip film). */
func brushReservoir(_ preset: BrushPreset, _ size: Double) -> Double {
  let small = pow(min(1, size / preset.defaultSize), RESERVOIR_FALLOFF)
  return brushCapacity(preset, size) * preset.reservoir * small
}
