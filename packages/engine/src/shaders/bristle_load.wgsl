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
// travel distance of each substep (px)
@group(0) @binding(9) var<storage, read> stepDs: array<f32>;

const TIP_FRACTION: f32 = 0.08;   // tip film capacity as a fraction of the brush capacity
const REFILL_RATE: f32 = 0.25;    // fraction of the tip deficit refilled per px of travel
const TIP_OVERFILL: f32 = 1.5;    // the tip can hold this much of its capacity when it picks paint up
const FLOW_FLOOR: f32 = 0.12;     // capillary flow left in a nearly empty reservoir (fraction of REFILL_RATE)
const TIP_TARGET_MIN: f32 = 0.15;
const WET_SLIDE_UM: f32 = 180.0;  // wet film on which a tip deposits half as much as on dry canvas // tip film kept by a nearly empty brush (fraction of tip capacity)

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
    let ds = stepDs[u32(g1.w)] * (0.55 + 0.45 / (1.0 + speed / 1200.0));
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
    let wetHeight = ch * cphys.x;
    // A tip with little paint on it scrapes: it lifts wet paint far more
    // readily than a loaded one (which mostly slides on its own film).
    let fill = clamp(tipMass / tipCap, 0.0, 1.0);
    var pickup = pickupRate * (1.0 + 2.0 * (1.0 - fill)) * force * ds * wetHeight;
    // Mass-conserving cap: every contact of this batch reads the same canvas,
    // so the wet paint under the footprint is shared by the batch's overlap.
    let pickupCap = wetHeight * splat_norm(g0.z) * 0.5 / max(U.params0.w, 1.0);
    pickup = min(pickup, min(free, pickupCap));
    if (pickup > 0.0) {
      tip = pig_mix(tip, tipMass, cp.rgb, pickup);
      wet = (wet * tipMass + cphys.x * pickup) / (tipMass + pickup);
      tipHiding = (tipHiding * tipMass + cphys.w * pickup) / (tipMass + pickup);
      tipMass = tipMass + pickup;
    } else {
      pickup = 0.0;
    }
    // Deposit from the tip; depletion is the reservoir running out.
    // A loaded tip on a thick wet film mostly slides and pushes paint aside
    // instead of adding to it, so repeated strokes on one spot level off.
    let slide = 1.0 / (1.0 + wetHeight / WET_SLIDE_UM);
    let deposit = min(tipMass, tipMass * depositRate * force * ds * slide);
    tipMass = tipMass - deposit;

    sout[2u * s] = vec4f(tip, deposit);
    sout[2u * s + 1u] = vec4f(pickup, wet, tipHiding, tipMass / tipCap);
  }

  bstate[3u * b] = vec4f(res, load);
  bstate[3u * b + 1u] = vec4f(wet, tipMass, resHiding, st1.w);
  bstate[3u * b + 2u] = vec4f(tip, tipHiding);
}
