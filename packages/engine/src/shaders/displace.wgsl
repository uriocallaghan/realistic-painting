// #include "common.wgsl"
// Pass 3 — wet paint displacement. The mobile (wet, low-viscosity) part of the
// film is pushed along the bristle velocity with a one-step semi-Lagrangian
// advection of the height field (IMPaSTo-style approximation).

@group(0) @binding(0) var<uniform> U: FrameUniforms;
@group(0) @binding(1) var paintR: texture_2d<f32>;
@group(0) @binding(2) var heightR: texture_2d<f32>;
@group(0) @binding(3) var physR: texture_2d<f32>;
@group(0) @binding(4) var paintW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var heightW: texture_storage_2d<r32float, write>;
@group(0) @binding(6) var physW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var<storage, read> geom: array<vec4f>;
@group(0) @binding(8) var<storage, read> cellStart: array<u32>;
@group(0) @binding(9) var<storage, read> cellCount: array<u32>;
@group(0) @binding(10) var<storage, read> cellItems: array<u32>;

const SQUEEZE: f32 = 60.0;
const PRESS_LEVEL: f32 = 0.3;

fn mobile_fraction(phys: vec4f) -> f32 {
  return film_mobile(phys, U.params5.w);
}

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

  // Weighted bristle velocity over this pixel, plus a squeeze term: the
  // pressed tip pushes the mobile film outwards from under itself, which
  // piles paint up at the edges of the stroke (the ridge of a brush mark).
  let pc = vec2f(p) + 0.5;
  var vel = vec2f(0.0);
  var wsum = 0.0;
  var subMin = 1e9;
  var subMax = -1.0;
  for (var k = start; k < start + count; k = k + 1u) {
    let s = cellItems[k];
    let g0 = geom[2u * s];
    let g1 = geom[2u * s + 1u];
    let d = pc - g0.xy;
    let r = g0.z * 1.6;
    let t = dot(d, d) / (r * r);
    if (t >= 1.0) { continue; }
    let f = min(g0.w, 1.5);
    let w = splat_kernel(t) * f;
    // outward push in px/s, strongest just outside the tip centre
    let radial = d * (SQUEEZE * f * sqrt(t) / max(r, 0.5));
    vel = vel + (g1.xy + radial) * w;
    wsum = wsum + w;
    subMin = min(subMin, g1.w);
    subMax = max(subMax, g1.w);
  }
  if (wsum < 1e-4) { return; }
  vel = vel / wsum;

  let paint = textureLoad(paintR, lp, 0);
  let h = textureLoad(heightR, lp, 0).r;
  let phys = textureLoad(physR, lp, 0);
  let mob = mobile_fraction(phys) * U.params2.z;
  if (mob < 1e-3 || h < 0.1) { return; }

  // Back-trace: where did the mobile paint now under this pixel come from?
  // Displacement is a fraction of the brush travel while it was in contact
  // with this pixel (not the whole batch: a thin blade crosses a pixel in a
  // few substeps, and charging it the full batch leaves a ridge at every
  // batch boundary), capped so repeated batches cannot shear the film apart.
  let contact = (subMax - subMin + 1.0) / max(U.params4.z, 1.0);
  let dt = U.params0.y * clamp(contact, 0.0, 1.0);
  var disp = vel * dt * mob * 0.5;
  // The cap scales with contact too, so a pixel split across two batches is
  // not pushed twice as far as one inside a batch.
  let dl = length(disp);
  let maxD = 3.0 * clamp(contact, 0.0, 1.0);
  if (dl > maxD) { disp = disp * (maxD / dl); }
  let src = vec2f(lp) + 0.5 - disp;
  let s0 = clamp(vec2i(floor(src - 0.5)), vec2i(0), U.rect.zw - 2);
  let f = clamp(src - 0.5 - vec2f(s0), vec2f(0.0), vec2f(1.0));
  let p00 = textureLoad(paintR, s0, 0);
  let p10 = textureLoad(paintR, s0 + vec2i(1, 0), 0);
  let p01 = textureLoad(paintR, s0 + vec2i(0, 1), 0);
  let p11 = textureLoad(paintR, s0 + vec2i(1, 1), 0);
  let h00 = textureLoad(heightR, s0, 0).r;
  let h10 = textureLoad(heightR, s0 + vec2i(1, 0), 0).r;
  let h01 = textureLoad(heightR, s0 + vec2i(0, 1), 0).r;
  let h11 = textureLoad(heightR, s0 + vec2i(1, 1), 0).r;
  let q00 = textureLoad(physR, s0, 0);
  let q10 = textureLoad(physR, s0 + vec2i(1, 0), 0);
  let q01 = textureLoad(physR, s0 + vec2i(0, 1), 0);
  let q11 = textureLoad(physR, s0 + vec2i(1, 1), 0);
  let hs = mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
  let ps = mix(mix(p00, p10, f.x), mix(p01, p11, f.x), f.y);
  let qs = mix(mix(q00, q10, f.x), mix(q01, q11, f.x), f.y);

  let mobSrc = mobile_fraction(qs);
  let hStatic = h * (1.0 - mob);
  let hMobile = hs * mobSrc;
  // Semi-Lagrangian gathering is not conservative: mobile paint fetched from a
  // wetter neighbour is not taken away from it. Never exceed what was here or
  // what was fetched, or a scrubbed spot inflates frame after frame.
  var hNew = min(hStatic + hMobile, max(h, hs));
  // Compression: under firm contact the ferrule flattens wet relief
  // (ridges of earlier strokes are pressed towards the local mean).
  let press = clamp(wsum, 0.0, 1.0) * mob * PRESS_LEVEL * clamp(contact, 0.0, 1.0);
  if (press > 1e-3) {
    let lq = clamp(lp, vec2i(1), U.rect.zw - 2);
    let hm = 0.25 * (textureLoad(heightR, lq + vec2i(1, 0), 0).r + textureLoad(heightR, lq - vec2i(1, 0), 0).r
                   + textureLoad(heightR, lq + vec2i(0, 1), 0).r + textureLoad(heightR, lq - vec2i(0, 1), 0).r);
    hNew = mix(hNew, hm, press);
  }
  var pig = paint.rgb;
  if (hMobile > 1e-3) {
    pig = pig_mix(paint.rgb, max(hStatic, 1e-3), ps.rgb, hMobile);
  }
  let cov = max(paint.a, ps.a * clamp(hMobile / (hMobile + 2.0), 0.0, 1.0));
  let wet = clamp((phys.x * hStatic + qs.x * hMobile) / max(hNew, 1e-4), 0.0, 1.0);
  // The binder travels with the paint that moves (a pastel smear carries its wax).
  let binder = clamp((phys.y * hStatic + qs.y * hMobile) / max(hStatic + hMobile, 1e-4), -1.0, 1.0);
  if (!(hNew == hNew) || !(wet == wet)) { return; }

  textureStore(paintW, p, vec4f(pig, cov));
  textureStore(heightW, p, vec4f(hNew, 0.0, 0.0, 0.0));
  textureStore(physW, p, vec4f(wet, binder, phys.z, phys.w));
}
