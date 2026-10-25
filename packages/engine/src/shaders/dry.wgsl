// #include "common.wgsl"
// Pass 5 — drying. Wetness decays with a time constant that grows with film
// thickness; viscosity rises and the surface roughens towards the dry film.
// phys.w (film hiding power) is carried through unchanged.
// Runs over large regions every few hundred milliseconds of document time.

@group(0) @binding(0) var<uniform> U: FrameUniforms;
@group(0) @binding(1) var heightR: texture_2d<f32>;
@group(0) @binding(2) var physR: texture_2d<f32>;
@group(0) @binding(3) var physW: texture_storage_2d<rgba16float, write>;

const DRY_ROUGHEN: f32 = 0.1;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let lp = vec2i(gid.xy);
  if (lp.x >= U.rect.z || lp.y >= U.rect.w) { return; }
  let p = U.rect.xy + lp;
  if (!in_canvas(p, U.canvas.xy)) { return; }
  let phys = textureLoad(physR, lp, 0);
  if (phys.x < 1e-4) { return; }
  let h = textureLoad(heightR, lp, 0).r;
  let dt = U.params0.y;
  let tau = U.params3.x * (0.5 + h / 80.0);
  let wet = phys.x * exp(-dt / max(tau, 1.0));
  let dried = phys.x - wet;
  // Oxidising oil loses some sheen but keeps the tool's finish: knife
  // plateaus stay the glossiest passages of a dry painting.
  let rough = min(phys.z + DRY_ROUGHEN * dried, 1.0);
  textureStore(physW, p, vec4f(wet, mix(0.92, 0.28, wet), rough, phys.w));
}
