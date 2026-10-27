import Foundation

/**
 * Ink wash constants, shared by the WGSL passes (ink_deposit, wash_flow, wash_fix) and the CPU twin.
 *
 * Chinese ink is carbon (soot) bound with animal glue, let down with water. On absorbent paper the
 * water is drawn through the fibres by capillarity and carries the finest particles with it; the
 * fibres catch the ink as it goes, faster where the water runs thin, and once the water has gone the
 * carbon is locked in the paper for good: a dry ink mark cannot be lifted or blended again.
 *
 * State per pixel (WaterState): water in and on the paper W (µm), ink solids still suspended in it
 * S (µm), ink already caught by the fibres but not yet added to the film F (µm), and the colour (masstone,
 * hiding) of that ink. Fixed ink is an ordinary film in the paint planes (colour, thickness, finish), dry
 * from the moment it lands.
 */
enum WASH {
  /** Flow and fixation steps per second of document time. Capillary spread is fast: a few px per step. */
  static let HZ: Double = 480
  /** How long after the last ink lands the wash keeps running before what is left is fixed. */
  static let SECONDS: Double = 6
  /** How far beyond the brush the water may run, px (the rect the wash passes cover). */
  static let REACH: Double = 56
  /** Share of the head (water level difference) that moves to an orthogonal neighbour per step. */
  static let FLOW: Double = 0.15
  /** Water above a dry fibre needed before it wets, µm, on fully absorbent, well-connected paper. */
  static let PIN: Double = 0.8
  /** Below this a pixel counts as dry, µm. */
  static let WET: Double = 0.15
  /** Ink solids per µm of liquid in ink straight from the stone (jiao mo). */
  static let SOLIDS: Double = 0.2
  /** Fraction of the suspended ink the water carries as it moves through wet paper. */
  static let CARRY: Double = 0.6
  /** ... and into dry paper: the fibres at the front filter the particles out (the pale water halo). */
  static let CARRY_FRONT: Double = 0.25
  /** Fixation into the fibres, per second, on fully absorbent paper. */
  static let FIX_ABSORB: Double = 2
  /** Fixation where the water runs thin (fronts, drying areas), µm/s: FIX_EDGE / (W + EDGE_W0). */
  static let FIX_EDGE: Double = 0.15
  static let EDGE_W0: Double = 1.2
  /** Evaporation, µm/s, and water drawn down into the thickness of the paper, µm/s × absorbency. */
  static let EVAP: Double = 1.5
  static let SINK: Double = 2
  /** Extra evaporation at a front, per dry neighbour fraction: the rim dries first and draws ink to it. */
  static let EDGE_EVAP: Double = 0.3
  /** Glue in the ink makes dense ink sluggish: flow ÷ (1 + GLUE × concentration / GLUE_REF). */
  static let GLUE: Double = 6
  static let GLUE_REF: Double = 0.05
  /** Standing water runs towards the hollows of the paper (gravity on its relief), µm of head per unit relief. */
  static let GRAVITY: Double = 3
  /**
   * Water on a film that sheds it (wax, oil: media.swift waterResist) beads up and runs off into the open paper
   * beside it, µm of head per unit of resist difference (wax resist).
   */
  static let BEAD: Double = 30
  /** Mineral pigments settle into the hollows of the paper as they fix (granulation). */
  static let GRAIN: Double = 0.7
  /**
   * Optical strength of fixed ink per µm, relative to an oil film of the same pigment (× its hiding). Ink is
   * a stain in the fibres, not a body of paint: a few µm of soot are black, a twentieth of that a pale grey.
   */
  static let HIDING: Double = 0.1
  /** Height fixed ink adds to the film per µm of solids: it sits in the fibres, it builds no body. */
  static let RELIEF: Double = 0.02
  /**
   * Fixed ink waits in the wash until it amounts to this optical thickness (thickness × hiding / scattering
   * length) before it joins the film: a step's worth is far thinner than half-float colour can record.
   */
  static let LAYER_T: Double = 2e-4
  /**
   * Every ground drinks ink, even a sized or primed one (absorbency 0 still soaks this much in); paper
   * made for ink drinks it all. See inkAbsorb.
   */
  static let ABSORB_MIN: Double = 0.55
  /** A hair nearly out of ink lays ink this many times denser (the thick ink left round its core). */
  static let DRY_DENSE: Double = 6
  /**
   * How far a stain keeps the hue of the ink picked, 0..1. Kubelka–Munk alone turns a pale wash of a colour
   * one hue and its dense strokes another; held here, ink only goes paler or darker. See inkHueLock.
   */
  static let HUE_LOCK: Double = 0.85
}

/** How readily the ground takes up ink and water, from its absorbency (substrate g). */
func inkAbsorb(_ a: Double) -> Double {
  WASH.ABSORB_MIN + (1 - WASH.ABSORB_MIN) * a
}

/**
 * Ink solids in the liquid of a hair whose water fraction is `water`, relative to ink from the stone. Painters
 * let ink down in steps that each add several times as much water (the five tones, jiao, nong, zhong, dan,
 * qing), so the soot falls off much faster than the water rises.
 */
func inkStrength(_ water: Double) -> Double {
  let k = 1 - min(1, max(0, water))
  return k * k * k
}

/**
 * A stain over `backing` that laid `layered`, turned toward the hue of its `masstone`: the same lightness
 * and chroma, the hue the ink has at full strength (WASH.HUE_LOCK of the way). Dense ink is left as it is;
 * a pale wash no longer drifts to another hue.
 */
func inkHueLock(_ backing: RGB, _ layered: RGB, _ masstone: RGB) -> RGB {
  func lum(_ c: RGB) -> Double { 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
  var f = RGB(0, 0, 0)
  for k in 0..<3 { f[k] = layered[k] / max(backing[k], 1e-3) }
  let y = max(lum(f), 1e-4)
  // The hue to keep: the filter the ink lays at full strength, its masstone over this backing.
  var fm = RGB(0, 0, 0)
  for k in 0..<3 { fm[k] = masstone[k] / max(backing[k], 1e-3) }
  let ym = max(lum(fm), 1e-4)
  var c = RGB(0, 0, 0)
  var h = RGB(0, 0, 0)
  for k in 0..<3 {
    c[k] = f[k] / y - 1
    h[k] = fm[k] / ym - 1
  }
  let hl = jsHypot(h[0], h[1], h[2])
  if hl < 1e-3 { return RGB(layered[0], layered[1], layered[2]) }
  let g = min(jsHypot(c[0], c[1], c[2]) / hl, 1)
  var out = RGB(0, 0, 0)
  for k in 0..<3 {
    let locked = max(y * (1 + h[k] * g), 0)
    let v = backing[k] * (f[k] + (locked - f[k]) * WASH.HUE_LOCK)
    out[k] = min(1, max(0, v))
  }
  return out
}

/** Water fraction of the liquid on an ink brush when the load does not say: a dense tone (nong mo). */
let DEFAULT_INK_WATER = 0.25

/**
 * How strongly a pigment granulates: heavy, opaque mineral pigments (ochre, cinnabar, malachite) settle into
 * the paper's hollows; soot (the darkest colours) and dyes stay in suspension.
 */
func granulation(_ hiding: Double, _ masstone: RGB) -> Double {
  let lum = 0.2126 * masstone[0] + 0.7152 * masstone[1] + 0.0722 * masstone[2]
  let t = min(1, max(0, (lum - 0.02) / 0.06))
  return min(1, max(0, (hiding - 0.9) / 1.2)) * t * t * (3 - 2 * t)
}
