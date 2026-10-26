// #include "common.wgsl"
// Pass 2 — per-pixel gather of every bristle contact in the pixel's cell.
// Deposits paint mass (height), mixes pigment into the wet film, removes the
// mass the bristles picked up, and carves bristle grooves into wet paint.
// Deterministic: splats are visited in cell order, never with atomics.

@group(0) @binding(0) var<uniform> U: FrameUniforms;
// snapshot of the region before this pass (window coordinates)
@group(0) @binding(1) var paintR: texture_2d<f32>;
@group(0) @binding(2) var heightR: texture_2d<f32>;
@group(0) @binding(3) var physR: texture_2d<f32>;
@group(0) @binding(4) var substrateTex: texture_2d<f32>;
@group(0) @binding(5) var paintW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var heightW: texture_storage_2d<r32float, write>;
@group(0) @binding(7) var physW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var<storage, read> geom: array<vec4f>;
@group(0) @binding(9) var<storage, read> sout: array<vec4f>;
@group(0) @binding(10) var<storage, read> cellStart: array<u32>;
@group(0) @binding(11) var<storage, read> cellCount: array<u32>;
@group(0) @binding(12) var<storage, read> cellItems: array<u32>;

// Linear reflectance of the primed linen ground (matches render.wgsl).
const GROUND: vec3f = vec3f(0.82, 0.78, 0.70);
// Physical ceiling on the film (µm), mirrors MAX_FILM_UM in BristleModel.ts.
const MAX_FILM_UM: f32 = 3000.0;
// Film the hairs cannot lift out of the canvas tooth (BristleModel FILM_HOLD_UM).
const FILM_HOLD_UM: f32 = 10.0;
// How much of the wet relief under a pressed brush is flattened per batch
// (CpuPipeline LEVEL_UNDER_BRUSH).
const LEVEL_UNDER_BRUSH: f32 = 0.55;

// Relief of the film under the hairs that spans the whole dry-brush gate, µm (CpuPipeline RELIEF_REF_UM).
const RELIEF_REF_UM: f32 = 90.0;
// Reach of the paste a loaded hair carries, as a multiple of its own contact
// radius (CpuPipeline PASTE_SPREAD). Must stay within the cell grid's 1.6 r.
const PASTE_SPREAD: f32 = 1.6;

// A loaded hair drags a bead of paste wider than itself, and neighbouring
// beads join into one continuous film: a loaded brush lays a body of paint,
// with the hairs' marks only in its surface. As the brush empties the bead
// shrinks to the hair, and the mark breaks into separate hair lines (scumble).
// Only paste does this: a dry stick or a fluid ink (tooth ≠ 0) marks where it touches.
fn paste_radius(r: f32, fill: f32) -> f32 {
  let pasty = 1.0 - clamp(abs(U.params5.w) * 4.0, 0.0, 1.0);
  return r * mix(1.0, PASTE_SPREAD, smoothstep(0.3, 0.9, fill) * pasty);
}

// Crumbs of a dry, waxy stick (CpuPipeline CRUMB_FILM_UM): the film over
// which a pastel's mark goes from smooth to crumbly.
const CRUMB_FILM_LO: f32 = 12.0;
const CRUMB_FILM_HI: f32 = 80.0;

// An oil pastel or wax stick breaks into small crumbs as it is dragged
// (2–6 px), more as the mark thins out. Each stroke has its own offset in the
// noise field. Mean ≈ 1: it moves material around, it does not add any. Oil
// paint does not crumble (BrushPreset.crumble absent): it is a plastic paste,
// shaped by paste.wgsl.
fn crumb(pc: vec2f, film: f32, fill: f32) -> f32 {
  let a = U.params5.z * smoothstep(CRUMB_FILM_LO, CRUMB_FILM_HI, film) * (0.6 + 0.4 * (1.0 - fill));
  if (a <= 0.0) { return 1.0; }
  let q = pc + U.params5.xy;
  let n = 0.6 * vnoise(q / 2.3) + 0.4 * vnoise(q / 5.7 + vec2f(31.7, 11.3));
  return max(0.0, 1.0 + a * (2.0 * smoothstep(0.3, 0.7, n) - 1.0));
}

// The fine bite of a dry medium (CpuPipeline dryGrain): the paper-like grain a
// pencil or a pastel leaves even on a smooth ground, about 1–3 px. Zero mean.
fn dry_grain(pc: vec2f, tooth: f32) -> f32 {
  if (tooth <= 0.0) { return 0.0; }
  let n = 0.65 * vnoise(pc / 1.3) + 0.35 * vnoise(pc / 3.1 + vec2f(17.1, 5.3));
  return tooth * 0.8 * (n - 0.5);
}

// Height of the film under a pixel against its surroundings (3 px ring of the
// snapshot), normalised to ±0.5: the hairs ride on the crests of the paint they
// cross and skip its hollows. Only set paint holds its crests up; fresh paste
// (this stroke's own front among it) is ploughed through instead.
fn film_relief(lp: vec2i) -> f32 {
  let h0 = textureLoad(heightR, lp, 0).r;
  var sum = 0.0;
  for (var d = 0; d < 8; d = d + 1) {
    let ang = f32(d) * (TAU / 8.0);
    let q = clamp(lp + vec2i(round(vec2f(cos(ang), sin(ang)) * 3.0)), vec2i(0), U.rect.zw - 1);
    sum = sum + textureLoad(heightR, q, 0).r;
  }
  let held = 1.0 - plastic(textureLoad(physR, lp, 0).x);
  return clamp((h0 - sum / 8.0) / RELIEF_REF_UM, -0.5, 0.5) * held;
}

// How freely a film flows under the brush: fresh oil is a paste that the hairs
// plough through; drying paint holds its shape.
fn plastic(wet: f32) -> f32 {
  return clamp(wet * 2.5, 0.0, 1.0);
}

// Hairs ploughing through wet paint flatten the ridges and grooves that were
// there (an earlier stroke's striations, a touch-down blob) instead of piling
// new relief on top of them: only the marks of the hairs passing now remain.
// Weighted mean of the wet film on two rings around the pixel, read from the
// snapshot; dry neighbours do not move, so they do not take part.
fn level_under_brush(lp: vec2i, h: f32, wet: f32, force: f32) -> f32 {
  let k0 = LEVEL_UNDER_BRUSH * min(force, 1.0) * plastic(wet);
  if (k0 < 1e-3 || h < 0.5) { return h; }
  var sum = 0.0;
  var wsum = 0.0;
  for (var d = 0; d < 8; d = d + 1) {
    let ang = f32(d) * (TAU / 8.0);
    let dir = vec2f(cos(ang), sin(ang));
    for (var ring = 1; ring <= 2; ring = ring + 1) {
      let q = clamp(lp + vec2i(round(dir * f32(ring) * 2.0)), vec2i(0), U.rect.zw - 1);
      let wq = plastic(textureLoad(physR, q, 0).x);
      sum = sum + textureLoad(heightR, q, 0).r * wq;
      wsum = wsum + wq;
    }
  }
  if (wsum < 1e-3) { return h; }
  return mix(h, sum / wsum, k0 * wsum / 16.0);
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

  var paint = textureLoad(paintR, lp, 0);
  var h = textureLoad(heightR, lp, 0).r;
  var phys = textureLoad(physR, lp, 0);
  let sub = textureLoad(substrateTex, p, 0);
  let kCov = U.params2.x;
  let scatterLen = U.params3.w;
  let grooveCap = U.params2.y;
  let grooveK = U.params1.w;
  let pc = vec2f(p) + 0.5;
  var touched = false;

  var fmax = 0.0;
  for (var k = start; k < start + count; k = k + 1u) {
    let g0 = geom[2u * cellItems[k]];
    let d = pc - g0.xy;
    let rp = g0.z * PASTE_SPREAD;
    if (dot(d, d) < rp * rp) { fmax = max(fmax, min(g0.w, 1.5)); }
  }
  if (fmax <= 0.0) { return; }
  let relief = film_relief(lp);
  h = level_under_brush(lp, h, phys.x, fmax);

  for (var k = start; k < start + count; k = k + 1u) {
    let s = cellItems[k];
    let g0 = geom[2u * s];
    let d = pc - g0.xy;
    let r = g0.z;
    let o0 = sout[2u * s];
    let o1 = sout[2u * s + 1u];
    let rp = paste_radius(r, o1.w);
    let tp = dot(d, d) / (rp * rp);
    if (tp >= 1.0) { continue; }
    touched = true;
    // The hair itself (pickup, groove) and the paste it lays (deposit).
    let t = dot(d, d) / (r * r);
    let hair = t < 1.0;
    let force = min(g0.w, 1.5);
    let w = select(0.0, splat_kernel(t) / splat_norm(r), hair);
    let wp = splat_kernel(tp) / splat_norm(rp);

    // Paint the bristle lifted off the canvas. Coverage follows the film:
    // cov = 1 - exp(-h / kCov) is the invariant the deposit term builds up.
    let pick = o1.x * w;
    if (pick > 0.0) {
      h = max(min(h, FILM_HOLD_UM), h - pick);
      paint.a = min(paint.a, 1.0 - exp(-h / kCov));
    }

    // Deposit. A nearly empty tip only touches the high points of the
    // surface (dry brushing): the weave tops on bare or thin paint, the crests
    // of the paint itself where thick paint has buried the weave — broken
    // colour sitting on the ridges of the layer below.
    let fill = o1.w;
    let burial = clamp(h / (2.0 * U.params3.z + 1.0), 0.0, 1.0);
    // A dry stick (graphite, wax) only rubs off on the peaks of the surface,
    // whatever it holds, and its own grain breaks the mark finely; pressing
    // harder pushes it further down into the valleys.
    // Below zero it is a fluid (ink) that floods the valleys even from a
    // nearly empty pen.
    let tooth = U.params5.w;
    let dryness = max(tooth, 0.0);
    let weave = mix(sub.r, 0.5, 0.7 * dryness);
    // Only a nearly empty tip rides the crests of the paint: a loaded one
    // fills the hollows. A dry stick always rides them.
    let ride = relief * max(1.0 - smoothstep(0.2, 0.55, fill), dryness);
    let surfaceTop = weave * (1.0 - burial) + (0.5 + ride) * burial + dry_grain(pc, tooth);
    let thr = 1.1 - 1.3 * fill + dryness * (0.85 - 0.75 * force) + min(tooth, 0.0) * 0.8;
    // A wide contact (a knife edge) straddles weave tops and valleys, so its
    // gate is softer than a hair point's. Over a buried, flat film the gate
    // is a gentle ramp in fill rather than a threshold: a sharp threshold
    // makes the tip drain, refill and deposit in pulses (visible as regular
    // bars with rigid, identical hairs).
    let band = (0.15 + 0.08 * max(r - 1.0, 0.0)) * (1.0 + 2.0 * burial) * (1.0 + 0.4 * dryness);
    let gate = smoothstep(thr - band, thr + band, surfaceTop);
    // The film never grows past the physical ceiling; the excess stays on the brush.
    let dep = min(o0.w * wp * gate * crumb(pc, h, fill), max(0.0, MAX_FILM_UM - h));
    if (dep > 0.0) {
      let hOld = h;
      let wetOld = phys.x;
      // The incoming paint stirs into a surface layer of the existing wet
      // film about as thick as itself (plus a few µm), not the whole film:
      // blue over thick wet yellow reads as blue tinted by yellow, not yellow.
      let mixDepth = wetOld * min(hOld, dep * 1.5 + 4.0) * paint.a;
      var pig = o0.rgb;
      if (mixDepth > 1e-4) {
        pig = pig_mix(paint.rgb, mixDepth, o0.rgb, dep);
      }
      // Optical layering: the new (stirred) layer of thickness dep+mixDepth
      // sits over what was there — the ground where the pixel was bare, the
      // existing paint otherwise. Thin layers are glazes, thick ones hide.
      // Hiding power of the stirred layer: what the tip carries, blended with
      // the wet film it stirred into. Opaque pigments hide in a few µm,
      // glazing pigments stay transparent for tens of µm.
      let filmHiding = max(phys.w, 0.2);
      let layerHiding = (o1.z * dep + filmHiding * mixDepth) / max(dep + mixDepth, 1e-4);
      let backing = mix(GROUND, paint.rgb, paint.a);
      let layered = pig_layer(backing, pig, (dep + mixDepth) * layerHiding / scatterLen);
      // Ink wets the whole surface it touches: a few µm already cover it.
      let cov = 1.0 - (1.0 - paint.a) * exp(-dep * U.params6.x / kCov);
      paint = vec4f(layered, cov);
      h = hOld + dep;
      var wetNew = clamp((wetOld * hOld + o1.y * dep) / max(h, 1e-4), 0.0, 1.0);
      // The gesso drinks medium from the first thin layer.
      if (hOld < 4.0) {
        wetNew = wetNew * (1.0 - sub.g * 0.35);
      }
      let hidingNew = (filmHiding * hOld + o1.z * dep) / max(h, 1e-4);
      phys = vec4f(wetNew, mix(0.92, 0.28, wetNew), mix(phys.z, U.params4.w, dep / max(h, 1e-4)), hidingNew);
    }

    // Groove: the tip presses into wet paint and pushes it to the rim.
    if (hair && h > 0.5 && phys.x > 0.02) {
      let g = grooveK * force * phys.x * min(h, grooveCap);
      h = max(0.0, h - g * groove_kernel(t));
    }
  }

  if (!touched) { return; }
  // Guards: a non-finite value must never enter the persistent surface.
  if (!(h == h) || !(phys.x == phys.x)) { return; }
  textureStore(paintW, p, paint);
  textureStore(heightW, p, vec4f(h, 0.0, 0.0, 0.0));
  textureStore(physW, p, phys);
}
