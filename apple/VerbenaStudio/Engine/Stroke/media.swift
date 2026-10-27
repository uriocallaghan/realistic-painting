/**
 * What binds a film, and how that decides what the next tool does to it. Twin of the binder block of
 * common.wgsl: same constants, same arithmetic.
 *
 * Every layer is one film, whatever made it, and `phys.y` records its binder, mixed by mass where media
 * meet: −1 loose dust (graphite, charcoal), 0 drying oil, +1 wax (oil pastel, crayon). A pencil carves into
 * wet oil and skids on wax; oil laid over pastel dissolves it, over charcoal it picks the dust up; a rag
 * wipes charcoal off; ink beads on wax and oil. See BrushPreset.binder and .hardness.
 */

/**
 * A tool that lays no material of its own (blender, rag, shaper) keeps the film's binder.
 * (presets.ts exports the same constant as deposit.wgsl BINDER_INHERIT; Swift has one global for both.)
 */
let BINDER_INHERIT = 2.0
/** Wax never hardens: a pastel layer stays this soft, however long it waits. */
let WAX_SOFT = 0.8
/** Loose dust gives way under a tool like a soft film does. */
let DUST_LOOSE = 0.3
/** Loose dust comes off on a hair, a rag or a finger as readily as wet paint would. */
let DUST_LIFT = 0.8
/** Loose dust is pushed along by a brush, a rag or a stump like wet paint is (smudging). */
let DUST_MOBILE = 0.6
/** Wetness a wax film keeps for good: it smudges, blends and scrapes a day later. */
let WAX_TACK = 0.3
/** Film the hairs cannot lift out of the canvas tooth, µm (common.wgsl FILM_HOLD_UM). */
let FILM_HOLD_UM = 10.0

@inline(__always) private func clamp01(_ x: Double) -> Double { x < 0 ? 0 : x > 1 ? 1 : x }
@inline(__always) private func smoothstep(_ e0: Double, _ e1: Double, _ x: Double) -> Double {
  let t = clamp01((x - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}

func waxOf(_ b: Double) -> Double { clamp01(b) }
func dustOf(_ b: Double) -> Double { clamp01(-b) }
/** How viscous a film is from how wet it is (stored in phys.y before the binder took its place). */
func viscosity(_ wet: Double) -> Double { 0.92 + (0.28 - 0.92) * wet }
/** Fresh oil flows under the brush; drying paint holds its shape. */
func plastic(_ wet: Double) -> Double { clamp01(wet * 2.5) }
/**
 * Share of a film a moving tool pushes along: the fluid part of wet paint, and loose dust unless the tool is
 * itself a dry stick (`tooth` > 0).
 */
func filmMobile(_ wet: Double, _ b: Double, _ tooth: Double) -> Double {
  clamp01(wet * (1 - viscosity(wet)) + DUST_MOBILE * dustOf(b) * (1 - clamp01(tooth)))
}
/** How readily a film gives way under a tool pressing into it. Dry oil is rigid. */
func filmSoft(_ wet: Double, _ b: Double) -> Double {
  clamp01(jsMax(plastic(wet), WAX_SOFT * waxOf(b), DUST_LOOSE * dustOf(b)))
}
/** The wetness a hair sees when it lifts film: wet paint, and loose dust, which smudges dry. */
func liftWet(_ wet: Double, _ b: Double) -> Double { jsMax(wet, DUST_LIFT * dustOf(b)) }
/** Film the hairs cannot lift: paint and wax hold in the tooth; loose dust barely does. */
func filmHold(_ b: Double) -> Double { FILM_HOLD_UM * (1 - 0.85 * dustOf(b)) }
/** The surface water sees on a film that sheds it, bumpy so water on wax pulls into droplets (wash_step). */
func beadSurface(_ x: Double, _ y: Double, _ resist: Double) -> Double {
  resist * (0.6 + 0.8 * vnoise(x / 3, y / 3))
}
/** How much a film sheds water, 0..1: wax resist, oil beading; dust and ink stains drink it. */
func waterResist(_ h: Double, _ b: Double) -> Double {
  let wax = waxOf(b)
  let oil = 1 - wax - dustOf(b)
  return jsMin(0.95, jsMax(0, smoothstep(2, 24, h) * (0.95 * wax + 0.6 * oil)))
}
