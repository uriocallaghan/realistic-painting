// #include "common.wgsl"
// #include "wash.wgsl"
// Ink brushes, instead of deposit.wgsl: every hair touching a pixel lays ink
// and water into the wash (water texture) rather than a film. A hair running
// dry only touches the high fibres (flying white), with the same gate as the
// dry brush in deposit.wgsl. Wet hairs hardly wet a film that sheds water
// (wax, oil): most of the liquid stays on the brush there (wax resist).
// CpuPipeline.inkDeposit mirrors it.

@group(0) @binding(0) var<uniform> U: FrameUniforms;
// snapshot of the wash over the batch rect (window coordinates)
@group(0) @binding(1) var waterR: texture_2d<u32>;
@group(0) @binding(2) var substrateTex: texture_2d<f32>;
@group(0) @binding(3) var waterW: texture_storage_2d<rgba32uint, write>;
@group(0) @binding(4) var<storage, read> geom: array<vec4f>;
@group(0) @binding(5) var<storage, read> sout: array<vec4f>;
@group(0) @binding(6) var<storage, read> cellStart: array<u32>;
@group(0) @binding(7) var<storage, read> cellCount: array<u32>;
@group(0) @binding(8) var<storage, read> cellItems: array<u32>;
// the film of the active layer (canvas coordinates)
@group(0) @binding(9) var filmHeight: texture_2d<f32>;
@group(0) @binding(10) var filmPhys: texture_2d<f32>;

// Share of the liquid a hair would lay that a fully water-shedding film refuses.
const INK_SHED: f32 = 0.85;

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

  var st = wash_unpack(textureLoad(waterR, lp, 0));
  let relief = textureLoad(substrateTex, p, 0).r;
  let take = 1.0 - INK_SHED * water_resist(textureLoad(filmHeight, p, 0).r, textureLoad(filmPhys, p, 0).y);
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
    let thr = 1.0 - 1.6 * o1.w;
    let band = 0.25 + 0.08 * max(r - 1.0, 0.0);
    let gate = smoothstep(thr - band, thr + band, relief);
    let liquid = o0.w * splat_kernel(t) / splat_norm(r) * gate * take;
    if (liquid <= 0.0) { continue; }
    touched = true;
    // o1.y is the hair's water fraction, o1.z the hiding of what it carries. A hair
    // running dry gives up the thick ink held round its core: few, dark, scratchy
    // marks (flying white), not a pale wash.
    let dense = mix(WASH_DRY_DENSE, 1.0, smoothstep(0.15, 0.9, o1.w));
    let solids = liquid * ink_strength(o1.y) * WASH_SOLIDS * dense;
    if (solids > 0.0) {
      var m = o0.rgb;
      if (st.s > 1e-6) { m = pig_mix(st.ink.rgb, st.s, o0.rgb, solids); }
      st.ink = vec4f(m, (st.ink.w * st.s + o1.z * solids) / (st.s + solids));
    }
    st.w = st.w + liquid;
    st.s = st.s + solids;
  }
  if (!touched) { return; }
  textureStore(waterW, p, wash_pack(st));
}
