// #include "common.wgsl"
// #include "wash.wgsl"
// One step of the wash (CpuWash.step): capillary flow through the paper,
// then evaporation and fixation. Reads the whole state from `srcTex` and
// writes every pixel of the box to `dstTex` (the two swap each step).
//
// Flow: each pixel gathers the water it trades with its 8 neighbours; the
// trade is antisymmetric, so water and ink are conserved. Water moving into a
// pixel carries part of the suspended ink of the pixel it leaves.
// Fixation: water evaporates and sinks into the paper, faster at the rim,
// which draws ink to the edge; the fibres catch suspended ink, fastest where
// the water runs thin; heavy pigments settle into the hollows. Caught ink
// waits in F for wash_lay to add it to the film.
//
// A 16×16 workgroup loads its tile and a 1 px ring into shared memory once.

@group(0) @binding(0) var<uniform> V: WashUniforms;
@group(0) @binding(1) var srcTex: texture_2d<u32>;
@group(0) @binding(2) var substrateTex: texture_2d<f32>;
@group(0) @binding(3) var dstTex: texture_storage_2d<rgba32uint, write>;
// the film of the active layer: wax and oil on it shed the water (common.wgsl water_resist)
@group(0) @binding(4) var filmHeight: texture_2d<f32>;
@group(0) @binding(5) var filmPhys: texture_2d<f32>;

const TILE: i32 = 16;
const SPAN: u32 = 18u;
// state texels of the tile and its ring
var<workgroup> tS: array<vec4u, 324>;
// relief, ink absorbency, fibre connectivity, 1 + bead surface inside the box (0: a wall).
// A film that sheds water seals the paper under it (little absorbency: water
// will not wet it, ink hardly takes) and raises the surface the water sees:
// water runs off it into the open paper, and on a wide patch of wax it pulls
// into droplets that dry as dots (wax resist).
var<workgroup> tU: array<vec4f, 324>;

// Water flowing from pixel `a` to pixel `b` in one step (≥ 0): a wet fibre
// takes water from a wetter neighbour in proportion to the difference; a dry
// one only once the water beside it stands above its pinning threshold
// (surface tension at the front), lower along well-connected fibres and on
// absorbent paper. Glue slows dense ink; standing water runs towards the
// hollows of the paper, and beads off a film that sheds it onto open paper.
fn rate(wa: vec2f, ua: vec4f, wb: f32, ub: vec4f, k: f32) -> f32 {
  if (wa.x <= WASH_WET) { return 0.0; }
  let level = select((WASH_PIN * (0.2 + 4.0 * (1.0 - ub.z))) / (0.25 + ub.y), wb, wb > WASH_WET);
  // Never more head than the water there is to push.
  let head = min(wa.x - level + WASH_GRAVITY * (ua.x - ub.x) + WASH_BEAD * (ua.w - ub.w), wa.x);
  if (head <= 0.0) { return 0.0; }
  let perm = 0.5 * (ua.z + ub.z) * (0.3 + 0.7 * ub.y);
  let glue = 1.0 / (1.0 + (WASH_GLUE * wa.y / wa.x) / WASH_GLUE_REF);
  return WASH_FLOW * k * perm * glue * head;
}

fn carry(w: f32) -> f32 {
  return select(WASH_CARRY_FRONT, WASH_CARRY, w > WASH_WET);
}

fn wsOf(t: vec4u) -> vec2f {
  return vec2f(bitcast<f32>(t.x), bitcast<f32>(t.y));
}

@compute @workgroup_size(16, 16, 1)
fn main(
  @builtin(local_invocation_id) lid: vec3u,
  @builtin(local_invocation_index) li: u32,
  @builtin(workgroup_id) wg: vec3u,
) {
  let origin = V.inner.xy + vec2i(wg.xy) * TILE - vec2i(1);
  for (var i = li; i < SPAN * SPAN; i = i + 256u) {
    let q = origin + vec2i(i32(i % SPAN), i32(i / SPAN));
    let inBox = q.x >= V.box.x && q.y >= V.box.y && q.x <= V.box.z && q.y <= V.box.w;
    var t = vec4u(0u);
    var u = vec4f(0.0);
    if (inBox) {
      t = textureLoad(srcTex, q, 0);
      let sub = textureLoad(substrateTex, q, 0);
      let resist = water_resist(textureLoad(filmHeight, q, 0).r, textureLoad(filmPhys, q, 0).y);
      u = vec4f(sub.r, ink_absorb(sub.g) * (1.0 - resist), sub.a, 1.0 + bead_surface(q, resist));
    }
    tS[i] = t;
    tU[i] = u;
  }
  workgroupBarrier();

  let p = origin + vec2i(1) + vec2i(lid.xy);
  if (p.x > V.inner.z || p.y > V.inner.w) { return; }
  let c = (lid.y + 1u) * SPAN + lid.x + 1u;
  let raw = tS[c];
  let wi = wsOf(raw);
  let ui = tU[c];

  // Dry paper with no wet neighbour: nothing moves, nothing fixes.
  var anyWet = wi.x > WASH_WET || wi.y > 0.0;
  let offs = array<vec3i, 8>(
    vec3i(1, 0, 2), vec3i(-1, 0, 2), vec3i(0, 1, 2), vec3i(0, -1, 2),
    vec3i(1, 1, 1), vec3i(-1, 1, 1), vec3i(1, -1, 1), vec3i(-1, -1, 1));
  for (var n = 0; n < 8 && !anyWet; n = n + 1) {
    let j = u32(i32(c) + offs[n].y * i32(SPAN) + offs[n].x);
    anyWet = bitcast<f32>(tS[j].x) > WASH_WET;
  }
  if (!anyWet) {
    textureStore(dstTex, p, raw);
    return;
  }

  var st = wash_unpack(raw);
  var dW = 0.0;
  var sOut = 0.0;
  var sIn = 0.0;
  var mIn = vec4f(0.0);
  var dry = 0.0;
  for (var n = 0; n < 8; n = n + 1) {
    let j = u32(i32(c) + offs[n].y * i32(SPAN) + offs[n].x);
    let uj = tU[j];
    if (uj.w == 0.0) { continue; }
    let tj = tS[j];
    let wj = wsOf(tj);
    if (n < 4 && wj.x <= WASH_WET) { dry = dry + 0.25; }
    if (wi.x <= WASH_WET && wj.x <= WASH_WET) { continue; }
    let k = f32(offs[n].z) * 0.5;
    let f = rate(wj, uj, wi.x, ui, k) - rate(wi, ui, wj.x, uj, k);
    if (f == 0.0) { continue; }
    dW = dW + f;
    if (f > 0.0) {
      let s = f * carry(wi.x) * (wj.y / max(wj.x, 1e-4));
      if (s > 0.0) {
        mIn = mIn + wash_unpack(tj).ink * s;
        sIn = sIn + s;
      }
    } else {
      sOut = sOut - f * carry(wj.x) * (wi.y / max(wi.x, 1e-4));
    }
  }
  let sKeep = max(0.0, wi.y - sOut);
  let s1 = sKeep + sIn;
  if (sIn > 0.0) { st.ink = (st.ink * sKeep + mIn) / s1; }

  // Evaporation and fixation, on the water the flow left.
  let dt = V.params.x;
  var w1 = max(0.0, wi.x + dW - dt * (WASH_EVAP + WASH_SINK * ui.y) * (1.0 + WASH_EDGE_EVAP * dry));
  let gran = 1.0 + WASH_GRAIN * granulation(st.ink.w, st.ink.rgb) * (0.5 - ui.x) * 2.0;
  // Long fibres catch more of the passing ink: the halo is feathered along them.
  let fibre = 0.4 + 1.2 * ui.z;
  // Wax coats the fibres: ink caught on it only where the water dries (dots).
  let resist = (ui.w - 1.0) / (0.6 + 0.8 * vnoise(vec2f(p) / 3.0));
  let kfix = (WASH_FIX_ABSORB * ui.y + WASH_FIX_EDGE / (w1 + WASH_EDGE_W0)) * max(gran, 0.0) * fibre * (1.0 - resist);
  var dep = s1 * (1.0 - exp(-kfix * dt));
  if (w1 <= WASH_WET) {
    dep = s1;
    w1 = 0.0;
  }
  st.w = w1;
  st.s = s1 - dep;
  st.f = st.f + dep;
  textureStore(dstTex, p, wash_pack(st));
}
