// #include "common.wgsl"
// Pass 3b — paste rheology. Oil paint is a plastic paste, not a liquid: where
// the brush drags it, it is sheared along the direction of travel and keeps
// that shape when the brush has gone. Relief under the moving brush is drawn
// out along the stroke (beads and lumps left by single hair contacts merge
// into long, smooth striations), and the belly of the brush presses the
// ridges each tuft of hairs leaves into one sheet, so across the stroke only
// shallow combing survives. Where the brush is not, nothing flows. Height
// only: colour keeps its per-hair streaks.
// CPU twin: CpuPipeline.paste.

@group(0) @binding(0) var<uniform> U: FrameUniforms;
@group(0) @binding(1) var heightR: texture_2d<f32>;
@group(0) @binding(2) var physR: texture_2d<f32>;
@group(0) @binding(3) var heightW: texture_storage_2d<r32float, write>;
@group(0) @binding(8) var physW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var<storage, read> geom: array<vec4f>;
@group(0) @binding(5) var<storage, read> cellStart: array<u32>;
@group(0) @binding(6) var<storage, read> cellCount: array<u32>;
@group(0) @binding(7) var<storage, read> cellItems: array<u32>;

// Share of the relief drawn out along the stroke per batch, at full contact.
const SHEAR: f32 = 0.5;
// Half-length of the shear filter, px (Gaussian, sigma = REACH / 2).
const REACH: i32 = 4;
// Yield of the paste, µm: the most a pile can stand above the film around it
// under the brush. Beyond it the paste slumps (Bingham yield), so the hairs
// bunching where the brush lands leave a soft lip, not a spike.
const YIELD_UM: f32 = 45.0;
const SLUMP: f32 = 0.7;
const YIELD_RING: f32 = 7.0;

fn plastic(wet: f32) -> f32 {
  return clamp(wet * 2.5, 0.0, 1.0);
}

// Wet-weighted height of the surface along a line through lp. Dry paint does
// not move, so it neither gives nor takes; the result falls back to h where
// nothing is wet. Heights are of the whole film, so fresh paste over a dry,
// ridged layer is pressed into one surface instead of copying the ridges.
fn line_mean(lp: vec2i, dir: vec2f, h: f32) -> f32 {
  var sum = 0.0;
  var wsum = 0.0;
  for (var k = -REACH; k <= REACH; k = k + 1) {
    let fk = f32(k);
    let q = clamp(lp + vec2i(round(dir * fk)), vec2i(0), U.rect.zw - 1);
    let s = f32(REACH) * 0.5;
    let w = exp(-0.5 * fk * fk / (s * s)) * plastic(textureLoad(physR, q, 0).x);
    sum = sum + textureLoad(heightR, q, 0).r * w;
    wsum = wsum + w;
  }
  if (wsum < 1e-4) { return h; }
  return sum / wsum;
}

// Mean height of the surface on a ring YIELD_RING px out (8 taps).
fn ring_mean(lp: vec2i) -> f32 {
  var sum = 0.0;
  for (var k = 0; k < 8; k = k + 1) {
    let a = f32(k) * (TAU / 8.0);
    let q = clamp(lp + vec2i(round(vec2f(cos(a), sin(a)) * YIELD_RING)), vec2i(0), U.rect.zw - 1);
    sum = sum + textureLoad(heightR, q, 0).r;
  }
  return sum * 0.125;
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

  // Contact and mean travel of the hairs over this pixel.
  let pc = vec2f(p) + 0.5;
  var vel = vec2f(0.0);
  var wsum = 0.0;
  for (var k = start; k < start + count; k = k + 1u) {
    let s = cellItems[k];
    let g0 = geom[2u * s];
    let g1 = geom[2u * s + 1u];
    let d = pc - g0.xy;
    let r = g0.z * 1.6;
    let t = dot(d, d) / (r * r);
    if (t >= 1.0) { continue; }
    let w = splat_kernel(t) * min(g0.w, 1.5);
    vel = vel + g1.xy * w;
    wsum = wsum + w;
  }
  if (wsum < 1e-4) { return; }
  let speed = length(vel / wsum);
  // A brush that barely moves (where it lands, where it turns) squashes the
  // paste evenly instead of drawing it out: no pile is left standing.
  let still = speed < 1.0;

  let h = textureLoad(heightR, lp, 0).r;
  let phys = textureLoad(physR, lp, 0);
  let mob = plastic(phys.x);
  if (mob < 1e-3 || h < 0.1) { return; }

  let dir = select(vel / (wsum * max(speed, 1e-3)), vec2f(1.0, 0.0), still);
  let perp = vec2f(-dir.y, dir.x);
  let along = line_mean(lp, dir, h);
  let across = line_mean(lp, perp, h);
  let contact = clamp(wsum, 0.0, 1.0) * mob;
  // How hard this tool presses the paste flat across the stroke (BrushPreset.press).
  let press = U.params6.y * contact;
  let shear = select(SHEAR * contact, press, still);
  var top = mix(mix(h, along, shear), across, press * (1.0 - shear * 0.5));
  let around = ring_mean(lp);
  let excess = top - around - YIELD_UM;
  if (excess > 0.0) { top = top - excess * SLUMP * contact; }
  // Only the wet part of the film moves: the surface never sinks below the
  // set paint under it, and the wet share follows what is left.
  let hDry = h * (1.0 - phys.x);
  let hNew = max(top, hDry);
  let wet = clamp((hNew - hDry) / max(hNew, 1e-4), 0.0, 1.0);
  if (!(hNew == hNew) || !(wet == wet)) { return; }
  textureStore(heightW, p, vec4f(hNew, 0.0, 0.0, 0.0));
  textureStore(physW, p, vec4f(wet, mix(0.92, 0.28, wet), phys.z, phys.w));
}
