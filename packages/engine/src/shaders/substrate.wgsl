// #include "common.wgsl"
// Generates the canvas substrate once per document: a seeded plain weave with
// gesso filling, fibre micro-noise and an absorbency map.
//   r = relief 0..1   g = absorbency 0..1   b = fibre micro variation   a = 1

struct SubstrateParams {
  // width, height, preset (0 linen-fine, 1 linen-medium, 2 cotton-coarse, 3 panel-smooth), 0
  size: vec4i,
  // seed, thread period (px), gesso fill 0..1, absorb base
  params: vec4f,
};

@group(0) @binding(0) var<uniform> P: SubstrateParams;
@group(0) @binding(1) var outTex: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let p = vec2i(gid.xy);
  if (!in_canvas(p, P.size.xy)) { return; }
  let fp = vec2f(p) + 0.5;
  let seed = P.params.x;
  let per = max(2.0, P.params.y);
  let gesso = P.params.z;
  let preset = P.size.z;

  // Slow irregularity so threads are not perfectly straight.
  let wob = (vnoise(fp / 41.0 + seed) - 0.5) * per * 0.6;
  let wob2 = (vnoise(fp / 37.0 + seed + 17.0) - 0.5) * per * 0.6;
  let x = fp.x + wob;
  let y = fp.y + wob2;
  // Thread profiles (rounded).
  let xs = x * TAU / per;
  let ys = y * TAU / per;
  let warp = pow(0.5 + 0.5 * sin(xs), 0.8);
  let weft = pow(0.5 + 0.5 * sin(ys), 0.8);
  let cx = i32(floor(x / per));
  // Which thread crosses over: a checkerboard centred on the thread crests
  // that changes sign in the troughs, blended smoothly so the over/under
  // switch never prints a hard edge (dry contact would stamp squares).
  let chk = cos(xs * 0.5 - PI * 0.25) * cos(ys * 0.5 - PI * 0.25);
  let over = smoothstep(-0.35, 0.35, chk);
  // The thread on top is higher; the one underneath shows in the gaps.
  var relief = max(warp * (0.55 + 0.45 * over), weft * (1.0 - 0.45 * over));
  // Thread thickness variation.
  let tv = vnoise(vec2f(f32(cx) * 3.1, y / per) + seed * 3.0) * 0.25;
  relief = relief * (0.85 + tv);
  // Fibre fuzz.
  let fiber = hash21(fp + seed);
  relief = relief + (fiber - 0.5) * 0.08;
  // Gesso fills the valleys.
  relief = mix(relief, max(relief, gesso * 0.75), gesso);
  if (preset == 3) {
    relief = 0.5 + (vnoise(fp / 5.0 + seed) - 0.5) * 0.1 + (fiber - 0.5) * 0.03;
  }
  relief = clamp(relief, 0.0, 1.0);

  // Absorbency: gesso applied unevenly with a brush.
  let absorb = clamp(P.params.w + (vnoise(fp / 23.0 + seed * 7.0) - 0.5) * 0.4 + (vnoise(fp / 3.0 + seed) - 0.5) * 0.1, 0.0, 1.0);

  textureStore(outTex, p, vec4f(relief, absorb, fiber, 1.0));
}
