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
  // tool hiding gain (a film this many times thicker covers and hides as much), tool press (paste.wgsl), 0, 0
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
