// Merges one paint layer down into the layer beneath it, over one window of
// the canvas. The lower layer was snapshotted into the window textures; the
// upper one is read directly (another array layer, so no hazard). The result
// is written back to the lower layer in the same form every layer is stored:
// film colour over the primed ground, coverage, thickness, film properties.

struct MergeParams {
  // x0, y0, width, height of the window on the canvas
  rect: vec4i,
  // weight of the upper layer (visibility × opacity), scattering length (µm), 0, 0
  params: vec4f,
};

@group(0) @binding(0) var<uniform> M: MergeParams;
@group(0) @binding(1) var topPaint: texture_2d<f32>;
@group(0) @binding(2) var topHeight: texture_2d<f32>;
@group(0) @binding(3) var topPhys: texture_2d<f32>;
@group(0) @binding(4) var lowPaint: texture_2d<f32>;
@group(0) @binding(5) var lowHeight: texture_2d<f32>;
@group(0) @binding(6) var lowPhys: texture_2d<f32>;
@group(0) @binding(7) var outPaint: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var outHeight: texture_storage_2d<r32float, write>;
@group(0) @binding(9) var outPhys: texture_storage_2d<rgba16float, write>;

// deposit.wgsl GROUND / render.wgsl GROUND_REF
const GROUND: vec3f = vec3f(0.82, 0.78, 0.70);

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let lp = vec2i(gid.xy);
  if (lp.x >= M.rect.z || lp.y >= M.rect.w) { return; }
  let p = M.rect.xy + lp;

  let b = textureLoad(lowPaint, lp, 0);
  let hb = textureLoad(lowHeight, lp, 0).r;
  let qb = textureLoad(lowPhys, lp, 0);
  let t = textureLoad(topPaint, p, 0);
  let weight = M.params.x;
  let ht = textureLoad(topHeight, p, 0).r * weight;
  let qt = textureLoad(topPhys, p, 0);

  let at = clamp(t.a, 0.0, 1.0) * weight;
  if (at < 1e-5 && ht < 1e-4) { return; }

  // Same composite as render.wgsl, over the reference ground.
  let under = mix(GROUND, b.rgb, clamp(b.a, 0.0, 1.0));
  let opacity = 1.0 - exp(-ht * max(qt.w, 0.2) / max(M.params.y, 1e-3));
  let filt = clamp(t.rgb / GROUND, vec3f(0.0), vec3f(1.0));
  let seen = mix(under, mix(under * filt, t.rgb, opacity), at);
  let cov = 1.0 - (1.0 - clamp(b.a, 0.0, 1.0)) * (1.0 - at);
  // Back to "film colour over the ground" with the combined coverage.
  let rgb = select(t.rgb, (seen - GROUND * (1.0 - cov)) / max(cov, 1e-4), cov > 1e-4);

  let h = hb + ht;
  let hs = max(h, 1e-4);
  let wet = clamp((qb.x * hb + qt.x * ht) / hs, 0.0, 1.0);
  let rough = mix(qb.z, qt.z, at);
  let hiding = select(qt.w, (qb.w * hb + qt.w * ht) / hs, h > 1e-3);
  let binder = select(qt.y, clamp((qb.y * hb + qt.y * ht) / hs, -1.0, 1.0), h > 1e-3);

  textureStore(outPaint, p, vec4f(max(rgb, vec3f(0.0)), cov));
  textureStore(outHeight, p, vec4f(h, 0.0, 0.0, 0.0));
  textureStore(outPhys, p, vec4f(wet, binder, rough, hiding));
}
