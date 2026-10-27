// #include "common.wgsl"
// Pass 1 — per-bristle paint transport, sequential over the bristle's substeps.
//
// Each bristle is two compartments: a RESERVOIR of clean paint up the hair and
// a small TIP film that actually touches the canvas. The tip deposits, picks
// up wet paint from the canvas (dirty brush) and is slowly refilled from the
// reservoir. Contamination is therefore fast and visible, while the brush as
// a whole depletes gradually. CPU twin: BristleModel.ts / stepLoad.
//
// bstate, 3 vec4 per bristle:
//   [res.r, res.g, res.b, reservoirMass] [wet, tipMass, resHiding, reservoirWhenFull] [tip.r, tip.g, tip.b, tipHiding]

@group(0) @binding(0) var<uniform> U: FrameUniforms;
@group(0) @binding(1) var paintTex: texture_2d<f32>;
@group(0) @binding(2) var heightTex: texture_2d<f32>;
@group(0) @binding(3) var physTex: texture_2d<f32>;
// 2 vec4 per splat: [x, y, radius, force], [vx, vy, bristle, substep]
@group(0) @binding(4) var<storage, read> geom: array<vec4f>;
// splat indices ordered bristle-major, substep-minor
@group(0) @binding(5) var<storage, read> order: array<u32>;
// per bristle: start, count into `order`
@group(0) @binding(6) var<storage, read> ranges: array<vec2u>;
@group(0) @binding(7) var<storage, read_write> bstate: array<vec4f>;
// 2 vec4 per splat: [r, g, b, depositMass], [pickupMass, wet, hiding, tipFill]
@group(0) @binding(8) var<storage, read_write> sout: array<vec4f>;
// travel distance of each substep (px), then the duration of each substep (s)
@group(0) @binding(9) var<storage, read> stepDs: array<f32>;
// height of the active layer when this stroke began (µm)
@group(0) @binding(10) var baseTex: texture_2d<f32>;

const TIP_FRACTION: f32 = 0.08;   // tip film capacity as a fraction of the brush capacity
const REFILL_RATE: f32 = 0.25;    // fraction of the tip deficit refilled per px of travel
const TIP_OVERFILL: f32 = 1.5;    // the tip can hold this much of its capacity when it picks paint up
const FLOW_FLOOR: f32 = 0.12;     // capillary flow left in a nearly empty reservoir (fraction of REFILL_RATE)
const TIP_TARGET_MIN: f32 = 0.15;  // tip film kept by a nearly empty brush (fraction of tip capacity)
// Riding on wet paint (BristleModel.ts RIDE_K, RIDE_MIN_UM, SCRAPE_RATE).
const HAIR_TRAVEL: f32 = 0.7;
const RIDE_K: f32 = 1.5;
const RIDE_MIN_UM: f32 = 4.0;
const SCRAPE_RATE: f32 = 0.75;

@compute @workgroup_size(64, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= arrayLength(&ranges)) { return; }
  let rg = ranges[b];
  if (rg.y == 0u) { return; }
  let depositRate = U.params1.x;
  let pickupRate = U.params1.y;
  let capacity = U.params1.z;
  let tipCap = capacity * TIP_FRACTION;

  var st0 = bstate[3u * b];
  var st1 = bstate[3u * b + 1u];
  var st2 = bstate[3u * b + 2u];
  var res = st0.rgb;
  var load = st0.w;
  var wet = st1.x;
  var tipMass = st1.y;
  let resHiding = st1.z;
  var tip = st2.rgb;
  var tipHiding = st2.w;
  let loadFull = max(st1.w, 1e-6);

  for (var k = rg.x; k < rg.x + rg.y; k = k + 1u) {
    let s = order[k];
    let g0 = geom[2u * s];
    let g1 = geom[2u * s + 1u];
    let force = min(g0.w, 1.5);
    // A viscous film transfers less when the contact is brief: fast strokes
    // lay thinner paint and pick up less (rate-dependent transfer).
    let speed = length(g1.xy);
    // Paint transfers along the hair's own path: hairs lag and bunch where
    // the brush lands, and one that barely moves lays little (BristleModel HAIR_TRAVEL).
    let si = u32(g1.w);
    let stDs = stepDs[si];
    let travel = speed * clamp(stepDs[arrayLength(&stepDs) / 2u + si], 0.00025, 0.004);
    let ds = mix(stDs, min(travel, stDs), HAIR_TRAVEL) * (0.55 + 0.45 / (1.0 + speed / 1200.0));
    // The brush meets the canvas at the front of its footprint. Reading there
    // (not under the hair, where this stroke's own front rows laid paint a
    // moment ago) keeps every batch boundary from re-reading fresh paint.
    // geom field 6 = bristle * 4096 + lead * 16 (BristleModel.packBristleLead).
    let leadPx = f32(u32(g1.z) % 4096u) / 16.0;
    let lead = select(vec2f(0.0), g1.xy / max(speed, 1e-3) * leadPx, speed > 1.0);
    let p = clamp(vec2i(floor(g0.xy + lead)), vec2i(0), U.canvas.xy - 1);
    let cp = textureLoad(paintTex, p, 0);
    let ch = textureLoad(heightTex, p, 0).r;
    let cphys = textureLoad(physTex, p, 0);

    // Refill the tip from the reservoir. Capillary flow follows how saturated
    // the hair is: a lightly dipped brush lays thin films (glazes), and every
    // stroke thins out gradually as the hair empties instead of stopping dead.
    let sat = clamp(load / loadFull, 0.0, 1.0);
    let tipTarget = TIP_TARGET_MIN + (1.0 - TIP_TARGET_MIN) * pow(sat, 0.6);
    let deficit = max(0.0, tipCap * tipTarget - tipMass);
    let flow = REFILL_RATE * (FLOW_FLOOR + (1.0 - FLOW_FLOOR) * pow(sat, 0.75));
    let dm = min(load, deficit * flow * ds);
    if (dm > 0.0) {
      tip = pig_mix(tip, tipMass, res, dm);
      tipHiding = (tipHiding * tipMass + resHiding * dm) / (tipMass + dm);
      tipMass = tipMass + dm;
      load = load - dm;
    }
    // Pickup: wet paint under the tip migrates onto the tip film.
    let free = max(0.0, tipCap * TIP_OVERFILL - tipMass);
    // Loose dust (graphite, charcoal) comes off as if it were wet: smudged by a
    // blender or a rag, picked up into a paint brush (common.wgsl lift_wet).
    let wetHeight = ch * lift_wet(cphys.x, cphys.y);
    // A tip with little paint on it scrapes: it lifts wet paint far more
    // readily than a loaded one (which mostly slides on its own film).
    let fill = clamp(tipMass / tipCap, 0.0, 1.0);
    // Under the hair itself: the film there now, and the part of it that
    // predates this stroke. Leaving the stroke's own fresh paint out keeps
    // every batch from riding on what the batch before it laid.
    let hp = clamp(vec2i(floor(g0.xy)), vec2i(0), U.canvas.xy - 1);
    let hh = textureLoad(heightTex, hp, 0).r;
    let hphys = textureLoad(physTex, hp, 0);
    let hereWet = lift_wet(hphys.x, hphys.y);
    let here = hh * hereWet;
    let under = min(textureLoad(baseTex, hp, 0).r, hh) * hereWet;
    // A loaded tip rides on the wet film that was already there: it lays less
    // of its own paint and scrapes up what stands proud of its path, so a
    // second stroke over wet paint drags it along instead of stacking on it.
    // Relative to the film this hair lays itself, so a knife's slab and a
    // sable's glaze behave alike.
    let spread = splat_norm(g0.z) / max(U.params0.w, 1.0);
    let own = tipMass * depositRate * force * ds / max(spread, 1e-3);
    let gap = under / (RIDE_K * own + RIDE_MIN_UM);
    let ride = gap / (1.0 + gap);
    // The hair lifts paint where it is; the wet film ahead only sets what it meets next.
    let lifted = pickupRate * (1.0 + 2.0 * (1.0 - fill)) * max(0.0, min(wetHeight, here) - film_hold(hphys.y)) * force * ds;
    // Only paint the tip carries can hold it up: an empty brush (blender, rag)
    // sinks into the film and lifts it the ordinary way.
    let scraped = SCRAPE_RATE * ride * fill * under * force * ds;
    // Mass-conserving cap: every contact of this batch reads the same canvas,
    // so the wet paint under the footprint is shared by the batch's overlap.
    let pickupCap = max(wetHeight, under) * splat_norm(g0.z) * 0.5 / max(U.params0.w, 1.0);
    var pickup = min(lifted + scraped, min(free, pickupCap));
    if (pickup > 0.0) {
      // What it lifts looks like the paint it meets; what it scrapes, like the film under it.
      let share = scraped / max(lifted + scraped, 1e-9);
      let mLift = pickup * (1.0 - share);
      if (mLift > 0.0) {
        tip = pig_mix(tip, tipMass, cp.rgb, mLift);
        wet = (wet * tipMass + cphys.x * mLift) / (tipMass + mLift);
        tipHiding = (tipHiding * tipMass + cphys.w * mLift) / (tipMass + mLift);
        tipMass = tipMass + mLift;
      }
      let mScrape = pickup * share;
      if (mScrape > 0.0) {
        let hpaint = textureLoad(paintTex, hp, 0);
        tip = pig_mix(tip, tipMass, hpaint.rgb, mScrape);
        wet = (wet * tipMass + hphys.x * mScrape) / (tipMass + mScrape);
        tipHiding = (tipHiding * tipMass + hphys.w * mScrape) / (tipMass + mScrape);
        tipMass = tipMass + mScrape;
      }
    } else {
      pickup = 0.0;
    }
    // Deposit from the tip; depletion is the reservoir running out.
    let slide = 1.0 / (1.0 + gap * gap);
    let deposit = min(tipMass, tipMass * depositRate * force * ds * slide);
    tipMass = tipMass - deposit;

    sout[2u * s] = vec4f(tip, deposit);
    sout[2u * s + 1u] = vec4f(pickup, wet, tipHiding, tipMass / tipCap);
  }

  bstate[3u * b] = vec4f(res, load);
  bstate[3u * b + 1u] = vec4f(wet, tipMass, resHiding, st1.w);
  bstate[3u * b + 2u] = vec4f(tip, tipHiding);
}
