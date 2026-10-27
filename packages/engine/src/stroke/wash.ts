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
export const WASH = {
  /** Flow and fixation steps per second of document time. Capillary spread is fast: a few px per step. */
  HZ: 480,
  /** How long after the last ink lands the wash keeps running before what is left is fixed. */
  SECONDS: 6,
  /** How far beyond the brush the water may run, px (the rect the wash passes cover). */
  REACH: 56,
  /** Share of the head (water level difference) that moves to an orthogonal neighbour per step. */
  FLOW: 0.15,
  /** Water above a dry fibre needed before it wets, µm, on fully absorbent, well-connected paper. */
  PIN: 0.8,
  /** Below this a pixel counts as dry, µm. */
  WET: 0.15,
  /** Ink solids per µm of liquid in ink straight from the stone (jiao mo). */
  SOLIDS: 0.2,
  /** Fraction of the suspended ink the water carries as it moves through wet paper. */
  CARRY: 0.6,
  /** ... and into dry paper: the fibres at the front filter the particles out (the pale water halo). */
  CARRY_FRONT: 0.25,
  /** Fixation into the fibres, per second, on fully absorbent paper. */
  FIX_ABSORB: 2,
  /** Fixation where the water runs thin (fronts, drying areas), µm/s: FIX_EDGE / (W + EDGE_W0). */
  FIX_EDGE: 0.15,
  EDGE_W0: 1.2,
  /** Evaporation, µm/s, and water drawn down into the thickness of the paper, µm/s × absorbency. */
  EVAP: 1.5,
  SINK: 2,
  /** Extra evaporation at a front, per dry neighbour fraction: the rim dries first and draws ink to it. */
  EDGE_EVAP: 0.3,
  /** Glue in the ink makes dense ink sluggish: flow ÷ (1 + GLUE × concentration / GLUE_REF). */
  GLUE: 6,
  GLUE_REF: 0.05,
  /** Standing water runs towards the hollows of the paper (gravity on its relief), µm of head per unit relief. */
  GRAVITY: 3,
  /**
   * Water on a film that sheds it (wax, oil: media.ts waterResist) beads up and runs off into the open paper
   * beside it, µm of head per unit of resist difference (wax resist).
   */
  BEAD: 30,
  /** Mineral pigments settle into the hollows of the paper as they fix (granulation). */
  GRAIN: 0.7,
  /**
   * Optical strength of fixed ink per µm, relative to an oil film of the same pigment (× its hiding). Ink is
   * a stain in the fibres, not a body of paint: a few µm of soot are black, a twentieth of that a pale grey.
   */
  HIDING: 0.1,
  /** Height fixed ink adds to the film per µm of solids: it sits in the fibres, it builds no body. */
  RELIEF: 0.02,
  /**
   * Fixed ink waits in the wash until it amounts to this optical thickness (thickness × hiding / scattering
   * length) before it joins the film: a step's worth is far thinner than half-float colour can record.
   */
  LAYER_T: 2e-4,
  /**
   * Every ground drinks ink, even a sized or primed one (absorbency 0 still soaks this much in); paper
   * made for ink drinks it all. See inkAbsorb.
   */
  ABSORB_MIN: 0.55,
  /** A hair nearly out of ink lays ink this many times denser (the thick ink left round its core). */
  DRY_DENSE: 6,
  /**
   * How far a stain keeps the hue of the ink picked, 0..1. Kubelka–Munk alone turns a pale wash of a colour
   * one hue and its dense strokes another; held here, ink only goes paler or darker. See inkHueLock.
   */
  HUE_LOCK: 0.85,
} as const;

/** How readily the ground takes up ink and water, from its absorbency (substrate g). */
export function inkAbsorb(a: number): number {
  return WASH.ABSORB_MIN + (1 - WASH.ABSORB_MIN) * a;
}

/**
 * Ink solids in the liquid of a hair whose water fraction is `water`, relative to ink from the stone. Painters
 * let ink down in steps that each add several times as much water (the five tones, jiao, nong, zhong, dan,
 * qing), so the soot falls off much faster than the water rises.
 */
export function inkStrength(water: number): number {
  const k = 1 - Math.min(1, Math.max(0, water));
  return k * k * k;
}

/**
 * A stain over `backing` that laid `layered`, turned toward the hue of its `masstone`: the same lightness
 * and chroma, the hue the ink has at full strength (WASH.HUE_LOCK of the way). Dense ink is left as it is;
 * a pale wash no longer drifts to another hue.
 */
export function inkHueLock(
  backing: readonly [number, number, number],
  layered: readonly [number, number, number],
  masstone: readonly [number, number, number],
): [number, number, number] {
  const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  const f = [0, 1, 2].map((k) => layered[k]! / Math.max(backing[k]!, 1e-3));
  const y = Math.max(lum(f), 1e-4);
  // The hue to keep: the filter the ink lays at full strength, its masstone over this backing.
  const fm = [0, 1, 2].map((k) => masstone[k]! / Math.max(backing[k]!, 1e-3));
  const ym = Math.max(lum(fm), 1e-4);
  const c = f.map((v) => v / y - 1);
  const h = fm.map((v) => v / ym - 1);
  const hl = Math.hypot(h[0]!, h[1]!, h[2]!);
  if (hl < 1e-3) return [layered[0], layered[1], layered[2]];
  const g = Math.min(Math.hypot(c[0]!, c[1]!, c[2]!) / hl, 1);
  const out = [0, 1, 2].map((k) => {
    const locked = Math.max(y * (1 + h[k]! * g), 0);
    const v = backing[k]! * (f[k]! + (locked - f[k]!) * WASH.HUE_LOCK);
    return Math.min(1, Math.max(0, v));
  });
  return [out[0]!, out[1]!, out[2]!];
}

/** Water fraction of the liquid on an ink brush when the load does not say: a dense tone (nong mo). */
export const DEFAULT_INK_WATER = 0.25;

/**
 * How strongly a pigment granulates: heavy, opaque mineral pigments (ochre, cinnabar, malachite) settle into
 * the paper's hollows; soot (the darkest colours) and dyes stay in suspension.
 */
export function granulation(hiding: number, masstone: readonly [number, number, number]): number {
  const lum = 0.2126 * masstone[0] + 0.7152 * masstone[1] + 0.0722 * masstone[2];
  const t = Math.min(1, Math.max(0, (lum - 0.02) / 0.06));
  return Math.min(1, Math.max(0, (hiding - 0.9) / 1.2)) * t * t * (3 - 2 * t);
}
