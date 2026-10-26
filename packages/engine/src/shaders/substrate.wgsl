// #include "common.wgsl"
// Generates the canvas substrate once per document: a seeded plain weave with
// gesso filling, fibre micro-noise and an absorbency map; jute and oil paper
// variants; grounds sampled from scanned height maps of real fabric and
// paper; and the imperfections of a hand-primed ground.
//   r = relief 0..1   g = absorbency 0..1   b = tone variation (fibres, stains)
//   a = fibre connectivity: how readily water runs through the ground (wash_step.wgsl)

struct SubstrateParams {
  // width, height, preset (0 linen-fine, 1 linen-medium, 2 cotton-coarse, 3 panel-smooth,
  // 4 jute-coarse, 5 oil-paper, 6 scanned, 7 xuan paper), 0
  size: vec4i,
  // seed, thread period (px), gesso fill 0..1, absorb base
  params: vec4f,
  // imperfections 0..1, scan texels per canvas pixel, 0, 0
  extra: vec4f,
};

@group(0) @binding(0) var<uniform> P: SubstrateParams;
@group(0) @binding(1) var outTex: texture_storage_2d<rgba8unorm, write>;
// Scanned height map (r = relief), tiled; 1×1 when the ground is generated.
@group(0) @binding(2) var scanTex: texture_2d<f32>;

fn wrap2(i: vec2i, d: vec2i) -> vec2i {
  return ((i % d) + d) % d;
}

// Handmade xuan paper: long bast fibres laid at random in a mat of shorter
// ones. Returns the fibre density at `fp` (0 between fibres, ~1 on one).
// CpuPipeline xuanFibres mirrors it.
fn xuan_fibres(fp: vec2f, seed: f32) -> f32 {
  let C = 9.0;
  let cell = floor(fp / C);
  var dens = 0.0;
  for (var j = -3; j <= 3; j = j + 1) {
    for (var i = -3; i <= 3; i = i + 1) {
      let c = cell + vec2f(f32(i), f32(j));
      for (var k = 0; k < 2; k = k + 1) {
        let s = c + vec2f(f32(k) * 17.3 + seed, seed * 0.7);
        let centre = (c + vec2f(hash21(s), hash21(s + 3.7))) * C;
        let ang = hash21(s + 7.1) * PI;
        let dir = vec2f(cos(ang), sin(ang));
        let half = 6.0 + 20.0 * hash21(s + 11.9);
        let d = fp - centre;
        let along = clamp(dot(d, dir), -half, half);
        let off = d - dir * along;
        let thick = 0.5 + 0.7 * hash21(s + 5.3);
        dens = dens + exp(-dot(off, off) / (thick * thick)) * (0.5 + 0.5 * hash21(s + 9.1));
      }
    }
  }
  return dens;
}

// Bilinear, wrapping sample of the scan at canvas position `fp`.
fn scan_relief(fp: vec2f, scale: f32, offset: vec2f) -> f32 {
  let d = vec2i(textureDimensions(scanTex));
  let t = fp * scale + offset - 0.5;
  let i = vec2i(floor(t));
  let f = t - floor(t);
  let a = textureLoad(scanTex, wrap2(i, d), 0).r;
  let b = textureLoad(scanTex, wrap2(i + vec2i(1, 0), d), 0).r;
  let c = textureLoad(scanTex, wrap2(i + vec2i(0, 1), d), 0).r;
  let e = textureLoad(scanTex, wrap2(i + vec2i(1, 1), d), 0).r;
  return mix(mix(a, b, f.x), mix(c, e, f.x), f.y);
}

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
  // Jute: thick, uneven threads that swell into knots along their length.
  if (preset == 4) {
    let knot = smoothstep(0.55, 0.9, vnoise(vec2f(f32(cx) * 5.7, y / (per * 3.0)) + seed));
    relief = relief * (0.75 + 0.5 * vnoise(vec2f(x / (per * 0.7), y / (per * 2.5)) + seed * 2.0))
      + knot * 0.25 * warp;
  }
  // Fibre fuzz.
  let fiber = hash21(fp + seed);
  relief = relief + (fiber - 0.5) * 0.08;
  // A scanned fabric or paper: the real thing, offset by the seed so two
  // paintings on the same ground do not share a tile.
  if (preset == 6) {
    relief = scan_relief(fp, P.extra.y, vec2f(seed * 13.7, seed * 7.3)) + (fiber - 0.5) * 0.03;
  }
  // Gesso fills the valleys.
  relief = mix(relief, max(relief, gesso * 0.75), gesso);
  if (preset == 3) {
    relief = 0.5 + (vnoise(fp / 5.0 + seed) - 0.5) * 0.1 + (fiber - 0.5) * 0.03;
  }
  // Oil paper: no weave, a cold-pressed tooth at three scales.
  if (preset == 5) {
    relief = 0.45 + (vnoise(fp / 2.5 + seed) - 0.5) * 0.35 + (vnoise(fp / 7.0 + seed * 2.0) - 0.5) * 0.35
      + (vnoise(fp / 19.0 + seed * 3.0) - 0.5) * 0.2 + (fiber - 0.5) * 0.06;
  }

  // Absorbency: gesso applied unevenly with a brush.
  var absorb = P.params.w + (vnoise(fp / 23.0 + seed * 7.0) - 0.5) * 0.4 + (vnoise(fp / 3.0 + seed) - 0.5) * 0.1;
  var conn = 1.0;
  // Xuan paper: almost flat, a fibre mat with the cloudy formation of a
  // handmade sheet; the fibres carry water (and ink) further than the mat.
  let paper = preset == 7;
  var dens = 0.0;
  if (paper) {
    dens = min(xuan_fibres(fp, seed), 1.5);
    let cloud = vnoise(fp / 40.0 + seed * 5.0);
    relief = 0.42 + 0.18 * dens + (vnoise(fp / 2.0 + seed) - 0.5) * 0.12
      + (vnoise(fp / 14.0 + seed * 2.0) - 0.5) * 0.12 + (fiber - 0.5) * 0.05;
    absorb = P.params.w + (cloud - 0.5) * 0.12;
    conn = clamp((0.3 + 0.8 * min(dens, 1.0) + 0.2 * (vnoise(fp / 6.0 + seed * 3.0) - 0.5)) * (0.8 + 0.4 * cloud), 0.1, 1.0);
  } else {
    // Any other ground still has fibres under its size or gesso: ink feathers
    // along them and along the threads, only less than in paper made for it.
    let fib = min(xuan_fibres(fp, seed), 1.0);
    conn = clamp(0.35 + 0.5 * fib + 0.3 * (relief - 0.5), 0.15, 1.0);
  }

  // Imperfections of a hand-primed ground.
  let k = P.extra.x;
  var tone = select(fiber, mix(fiber, relief, 0.5), preset == 6);
  if (paper) {
    // Bast fibres are a little darker than the mat (the specks of a raw sheet).
    tone = 0.85 + 0.15 * vnoise(fp / 40.0 + seed * 5.0) - 0.1 * smoothstep(0.6, 1.3, dens) * fiber;
  }
  if (k > 0.0 && !paper) {
    // Gesso laid on with a wide brush: long soft ridges in one direction.
    let ang = seed * 1.7;
    let dir = vec2f(cos(ang), sin(ang));
    let along = dot(fp, dir);
    let across = dot(fp, vec2f(-dir.y, dir.x));
    let streak = vnoise(vec2f(along / 160.0, across / 7.0) + seed * 5.0) - 0.5;
    relief = relief + k * 0.22 * streak;
    absorb = absorb + k * 0.2 * streak;
    // Slubs: a thread thickens for a few periods (woven grounds only).
    // (A scan has its own slubs.)
    let woven = select(1.0, 0.0, preset == 3 || preset == 5 || preset == 6);
    let slub = smoothstep(0.86, 0.97, vnoise(vec2f(f32(cx) * 7.3, y / (per * 5.0)) + seed * 11.0));
    relief = relief + k * 0.35 * slub * warp * woven;
    // Tone: uneven priming and a few specks of dust in the gesso.
    let stain = vnoise(fp / 210.0 + seed * 13.0) * 0.7 + vnoise(fp / 60.0 + seed * 3.0) * 0.3;
    let speck = step(0.9985, hash21(floor(fp / 2.0) + seed * 0.37));
    tone = mix(tone, stain, k * 0.6) * (1.0 - speck * k * 0.8);
  }
  relief = clamp(relief, 0.0, 1.0);

  textureStore(outTex, p, vec4f(relief, clamp(absorb, 0.0, 1.0), tone, conn));
}
