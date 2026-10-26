// #include "common.wgsl"
// #include "wash.wgsl"
// Ink brushes, instead of deposit.wgsl: every hair touching a pixel lays ink
// and water into the wash (water texture) rather than a film. A hair running
// dry only touches the high fibres (flying white), with the same gate as the
// dry brush in deposit.wgsl. CpuPipeline.inkDeposit mirrors it.

@group(0) @binding(0) var<uniform> U: FrameUniforms;
// snapshot of the wash over the batch rect (window coordinates)
@group(0) @binding(1) var waterR: texture_2d<f32>;
@group(0) @binding(2) var inkR: texture_2d<f32>;
@group(0) @binding(3) var substrateTex: texture_2d<f32>;
@group(0) @binding(4) var waterW: texture_storage_2d<rgba32float, write>;
@group(0) @binding(5) var inkW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var<storage, read> geom: array<vec4f>;
@group(0) @binding(7) var<storage, read> sout: array<vec4f>;
@group(0) @binding(8) var<storage, read> cellStart: array<u32>;
@group(0) @binding(9) var<storage, read> cellCount: array<u32>;
@group(0) @binding(10) var<storage, read> cellItems: array<u32>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let lp = vec2i(gid.xy);
  if (lp.x >= U.rect.z || lp.y >= U.rect.w) { return; }
  let p = U.rect.xy + lp;
  if (!in_canvas(p, U.canvas.xy)) { return; }

  let cellSize = U.canvas.z;
  let cellsPerRow = U.canvas.w;
  let cell = u32((lp.y / cellSize) * cellsPerRow + (lp.x / cellSize));
  let start = cellStart[cell];
  let count = cellCount[cell];
  if (count == 0u) { return; }

  var water = textureLoad(waterR, lp, 0);
  var ink = textureLoad(inkR, lp, 0);
  let relief = textureLoad(substrateTex, p, 0).r;
  let pc = vec2f(p) + 0.5;
  var touched = false;
  for (var k = start; k < start + count; k = k + 1u) {
    let s = cellItems[k];
    let g0 = geom[2u * s];
    let d = pc - g0.xy;
    let r = g0.z;
    let t = dot(d, d) / (r * r);
    if (t >= 1.0) { continue; }
    let o0 = sout[2u * s];
    let o1 = sout[2u * s + 1u];
    if (o0.w <= 0.0) { continue; }
    let thr = 1.1 - 1.3 * o1.w;
    let band = 0.15 + 0.08 * max(r - 1.0, 0.0);
    let gate = smoothstep(thr - band, thr + band, relief);
    let liquid = o0.w * splat_kernel(t) / splat_norm(r) * gate;
    if (liquid <= 0.0) { continue; }
    touched = true;
    // o1.y is the hair's water fraction, o1.z the hiding of what it carries.
    let solids = liquid * ink_strength(o1.y) * WASH_SOLIDS;
    if (solids > 0.0) {
      var m = o0.rgb;
      if (water.y > 1e-6) { m = pig_mix(ink.rgb, water.y, o0.rgb, solids); }
      ink = vec4f(m, (ink.w * water.y + o1.z * solids) / (water.y + solids));
    }
    water = vec4f(water.x + liquid, water.y + solids, water.z, 0.0);
  }
  if (!touched) { return; }
  textureStore(waterW, p, water);
  textureStore(inkW, p, ink);
}
