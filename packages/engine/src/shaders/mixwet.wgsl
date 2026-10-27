// #include "common.wgsl"
// Pass 4 — wet-on-wet mixing and levelling. Pigment diffuses between
// neighbouring wet pixels (gated by the drier of the two) and ridges of very
// wet paint settle slightly. Dry paint is never touched.

@group(0) @binding(0) var<uniform> U: FrameUniforms;
@group(0) @binding(1) var paintR: texture_2d<f32>;
@group(0) @binding(2) var heightR: texture_2d<f32>;
@group(0) @binding(3) var physR: texture_2d<f32>;
@group(0) @binding(4) var paintW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var heightW: texture_storage_2d<r32float, write>;
@group(0) @binding(6) var physW: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let lp = vec2i(gid.xy);
  // Skip the 1px halo (it only exists for reads).
  if (lp.x < 1 || lp.y < 1 || lp.x >= U.rect.z - 1 || lp.y >= U.rect.w - 1) { return; }
  let p = U.rect.xy + lp;
  if (!in_canvas(p, U.canvas.xy)) { return; }

  let paint = textureLoad(paintR, lp, 0);
  let h = textureLoad(heightR, lp, 0).r;
  let phys = textureLoad(physR, lp, 0);
  if (phys.x < 0.02 || paint.a < 0.01 || h < 0.1) { return; }

  let gain = U.params2.w;
  let level = U.params3.y;
  var pig = paint.rgb;
  var mass = h;
  var lap = 0.0;
  var cov = paint.a;
  let offs = array<vec2i, 4>(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1));
  for (var i = 0; i < 4; i = i + 1) {
    let q = lp + offs[i];
    let pn = textureLoad(paintR, q, 0);
    let hn = textureLoad(heightR, q, 0).r;
    let qn = textureLoad(physR, q, 0);
    let wgt = min(phys.x, qn.x) * pn.a * gain;
    if (wgt > 1e-4 && hn > 0.1) {
      let m = hn * wgt;
      pig = pig_mix(pig, mass, pn.rgb, m);
      mass = mass + m;
      cov = max(cov, pn.a * wgt);
    }
    lap = lap + (hn - h);
  }
  let mob = phys.x * (1.0 - viscosity(phys.x));
  let hNew = max(0.0, h + lap * 0.25 * level * mob);

  textureStore(paintW, p, vec4f(pig, cov));
  textureStore(heightW, p, vec4f(hNew, 0.0, 0.0, 0.0));
  textureStore(physW, p, phys);
}
