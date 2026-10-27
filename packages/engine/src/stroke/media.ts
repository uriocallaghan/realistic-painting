/**
 * What binds a film, and how that decides what the next tool does to it. Twin of the binder block of
 * common.wgsl: same constants, same arithmetic.
 *
 * Every layer is one film, whatever made it, and `phys.y` records its binder, mixed by mass where media
 * meet: −1 loose dust (graphite, charcoal), 0 drying oil, +1 wax (oil pastel, crayon). A pencil carves into
 * wet oil and skids on wax; oil laid over pastel dissolves it, over charcoal it picks the dust up; a rag
 * wipes charcoal off; ink beads on wax and oil. See BrushPreset.binder and .hardness.
 */

import { vnoise } from '../util/noise';

/** A tool that lays no material of its own (blender, rag, shaper) keeps the film's binder. */
export const BINDER_INHERIT = 2;
/** Wax never hardens: a pastel layer stays this soft, however long it waits. */
export const WAX_SOFT = 0.8;
/** Loose dust gives way under a tool like a soft film does. */
export const DUST_LOOSE = 0.3;
/** Loose dust comes off on a hair, a rag or a finger as readily as wet paint would. */
export const DUST_LIFT = 0.8;
/** Loose dust is pushed along by a brush, a rag or a stump like wet paint is (smudging). */
export const DUST_MOBILE = 0.6;
/** Wetness a wax film keeps for good: it smudges, blends and scrapes a day later. */
export const WAX_TACK = 0.3;
/** Film the hairs cannot lift out of the canvas tooth, µm (common.wgsl FILM_HOLD_UM). */
export const FILM_HOLD_UM = 10;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

export const waxOf = (b: number) => clamp01(b);
export const dustOf = (b: number) => clamp01(-b);
/** How viscous a film is from how wet it is (stored in phys.y before the binder took its place). */
export const viscosity = (wet: number) => 0.92 + (0.28 - 0.92) * wet;
/** Fresh oil flows under the brush; drying paint holds its shape. */
export const plastic = (wet: number) => clamp01(wet * 2.5);
/**
 * Share of a film a moving tool pushes along: the fluid part of wet paint, and loose dust unless the tool is
 * itself a dry stick (`tooth` > 0).
 */
export const filmMobile = (wet: number, b: number, tooth: number) =>
  clamp01(wet * (1 - viscosity(wet)) + DUST_MOBILE * dustOf(b) * (1 - clamp01(tooth)));
/** How readily a film gives way under a tool pressing into it. Dry oil is rigid. */
export const filmSoft = (wet: number, b: number) =>
  clamp01(Math.max(plastic(wet), WAX_SOFT * waxOf(b), DUST_LOOSE * dustOf(b)));
/** The wetness a hair sees when it lifts film: wet paint, and loose dust, which smudges dry. */
export const liftWet = (wet: number, b: number) => Math.max(wet, DUST_LIFT * dustOf(b));
/** Film the hairs cannot lift: paint and wax hold in the tooth; loose dust barely does. */
export const filmHold = (b: number) => FILM_HOLD_UM * (1 - 0.85 * dustOf(b));
/** The surface water sees on a film that sheds it, bumpy so water on wax pulls into droplets (wash_step). */
export const beadSurface = (x: number, y: number, resist: number) =>
  resist * (0.6 + 0.8 * vnoise(x / 3, y / 3));
/** How much a film sheds water, 0..1: wax resist, oil beading; dust and ink stains drink it. */
export function waterResist(h: number, b: number): number {
  const wax = waxOf(b);
  const oil = 1 - wax - dustOf(b);
  return Math.min(0.95, Math.max(0, smoothstep(2, 24, h) * (0.95 * wax + 0.6 * oil)));
}
