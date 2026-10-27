// Shared declarations for every simulation pass. Included via `// #include "common.wgsl"`.

struct FrameUniforms {
  // x0, y0, width, height of the processed region, canvas pixels
  rect: vec4i,
  // canvas width, canvas height, cell size (px), cells per row of the region grid
  canvas: vec4i,
  // pxPitchUm, frameDt (s), docTime (s), contact overlap of the batch (≥ 1)
  params0: vec4f,
  // depositRate, pickupRate, capacity, groove
  params1: vec4f,
  // kCov (µm), grooveCap (µm), displaceGain, mixGain
  params2: vec4f,
  // wetTau (s), leveling, substrateReliefUm, scatterLenUm (optical thickness unit)
  params3: vec4f,
  // impasto height scale (visual), weave visibility, substeps in the batch, tool finish (roughness)
  params4: vec4f,
  // per-stroke crumb offset (x, y, px), tool crumble, tool tooth (dry media skip the valleys)
  params5: vec4f,
  // tool hiding gain (a film this many times thicker covers and hides as much), tool press (paste.wgsl),
  // tool binder (BrushPreset.binder, or BINDER_INHERIT), tool hardness (BrushPreset.hardness)
  params6: vec4f,
};

const PI: f32 = 3.14159265358979;
const TAU: f32 = 6.28318530717959;

// Contact kernel of one bristle tip, t = d²/r². A soft top-hat: the paint
// body bridges between hairs, so neighbouring tips must overlap into a
// continuous film. Integral over the disc = π r² / 2.
fn splat_kernel(t: f32) -> f32 {
  return 1.0 - t * t;
}
fn splat_norm(r: f32) -> f32 {
  return 1.5707963268 * r * r;
}
// Zero-integral groove kernel: the bristle pushes paint from the centre to the rim.
fn groove_kernel(t: f32) -> f32 {
  let a = 1.0 - t;
  return a * a * (1.0 - 4.0 * t);
}

fn hash21(p: vec2f) -> f32 {
  var q = fract(p * vec2f(123.34, 456.21));
  q = q + dot(q, q + 45.32);
  return fract(q.x * q.y);
}

fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2f(1.0, 0.0));
  let c = hash21(i + vec2f(0.0, 1.0));
  let d = hash21(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn in_canvas(p: vec2i, size: vec2i) -> bool {
  return p.x >= 0 && p.y >= 0 && p.x < size.x && p.y < size.y;
}

// ---- What binds the film (phys.y): −1 loose dust (graphite, charcoal), 0
// drying oil, +1 wax (oil pastel, crayon), mixed by mass where media meet.
// Twin: stroke/media.ts. The binder sets how the film behaves under the next
// tool, whatever that tool is.

// The tool lays no material of its own (blender, rag, shaper): keep the film's binder.
const BINDER_INHERIT: f32 = 2.0;
// Wax never hardens: a pastel layer stays this soft, however long it waits.
const WAX_SOFT: f32 = 0.8;
// Loose dust gives way under a tool like a soft film does.
const DUST_LOOSE: f32 = 0.3;
// Loose dust comes off on a hair, a rag or a finger as readily as wet paint would.
const DUST_LIFT: f32 = 0.8;
// Loose dust is pushed along by a brush, a rag or a stump like wet paint is
// (smudging); a dry stick drags it far less.
const DUST_MOBILE: f32 = 0.6;
// Wetness a wax film keeps for good: it smudges, blends and scrapes a day later.
const WAX_TACK: f32 = 0.3;
// Film the hairs cannot lift out of the canvas tooth, µm (BristleModel FILM_HOLD_UM).
const FILM_HOLD_UM: f32 = 10.0;

fn wax_of(b: f32) -> f32 {
  return clamp(b, 0.0, 1.0);
}
fn dust_of(b: f32) -> f32 {
  return clamp(-b, 0.0, 1.0);
}
// How viscous a film is from how wet it is (stored in phys.y before the binder took its place).
fn viscosity(wet: f32) -> f32 {
  return mix(0.92, 0.28, wet);
}
// Fresh oil flows under the brush; drying paint holds its shape.
fn plastic(wet: f32) -> f32 {
  return clamp(wet * 2.5, 0.0, 1.0);
}
// Share of a film a moving tool pushes along: the fluid part of wet paint, and
// loose dust unless the tool is itself a dry stick (`tooth` > 0).
fn film_mobile(phys: vec4f, tooth: f32) -> f32 {
  let fluid = phys.x * (1.0 - viscosity(phys.x));
  return clamp(fluid + DUST_MOBILE * dust_of(phys.y) * (1.0 - clamp(tooth, 0.0, 1.0)), 0.0, 1.0);
}
// How readily a film gives way under a tool pressing into it: fresh oil is a
// paste, wax never hardens, loose dust is barely a film. Dry oil is rigid.
fn film_soft(wet: f32, b: f32) -> f32 {
  return clamp(max(plastic(wet), max(WAX_SOFT * wax_of(b), DUST_LOOSE * dust_of(b))), 0.0, 1.0);
}
// The wetness a hair sees when it lifts film: wet paint, and loose dust, which smudges dry.
fn lift_wet(wet: f32, b: f32) -> f32 {
  return max(wet, DUST_LIFT * dust_of(b));
}
// Film the hairs cannot lift: paint and wax hold in the tooth; loose dust barely does.
fn film_hold(b: f32) -> f32 {
  return FILM_HOLD_UM * (1.0 - 0.85 * dust_of(b));
}
// The surface water sees on a film that sheds it: raised by its resist, and
// bumpy a few px across, so water on wax pulls into droplets (wash_step).
fn bead_surface(p: vec2i, resist: f32) -> f32 {
  return resist * (0.6 + 0.8 * vnoise(vec2f(p) / 3.0));
}
// How much a film sheds water, 0..1: wax resists it (wax resist), an oil film
// that seals the weave beads it up; loose dust and ink stains drink it.
fn water_resist(h: f32, b: f32) -> f32 {
  let wax = wax_of(b);
  let oil = 1.0 - wax - dust_of(b);
  return clamp(smoothstep(2.0, 24.0, h) * (0.95 * wax + 0.6 * oil), 0.0, 0.95);
}
