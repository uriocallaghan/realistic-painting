// #include "common.wgsl"
// #include "wash.wgsl"
// One step of capillary flow through the paper (CpuWash.flow). Each pixel
// gathers the water it trades with its 8 neighbours from the snapshot; the
// trade is antisymmetric, so water and ink are conserved. Water moving into a
// pixel carries part of the suspended ink of the pixel it leaves.

@group(0) @binding(0) var<uniform> V: WashUniforms;
@group(0) @binding(1) var waterR: texture_2d<f32>;
@group(0) @binding(2) var inkR: texture_2d<f32>;
@group(0) @binding(3) var substrateTex: texture_2d<f32>;
@group(0) @binding(4) var waterW: texture_storage_2d<rgba32float, write>;
@group(0) @binding(5) var inkW: texture_storage_2d<rgba16float, write>;

fn wat(p: vec2i) -> vec4f {
  return textureLoad(waterR, p - V.win.xy, 0);
}

// Water flowing from `src` to `dst` in one step (≥ 0): a wet fibre takes water
// from a wetter neighbour in proportion to the difference; a dry one only once
// the water beside it stands above its pinning threshold (surface tension at
// the front), lower along well-connected fibres and on absorbent paper. Glue
// slows dense ink; standing water runs towards the hollows of the paper.
fn rate(src: vec2i, dst: vec2i, ws: vec4f, wd: vec4f, k: f32) -> f32 {
  if (ws.x <= WASH_WET) { return 0.0; }
  let us = textureLoad(substrateTex, src, 0);
  let ud = textureLoad(substrateTex, dst, 0);
  let level = select((WASH_PIN * (0.2 + 4.0 * (1.0 - ud.a))) / (0.25 + ud.g), wd.x, wd.x > WASH_WET);
  let head = ws.x - level + WASH_GRAVITY * (us.r - ud.r);
  if (head <= 0.0) { return 0.0; }
  let perm = 0.5 * (us.a + ud.a) * (0.3 + 0.7 * ud.g);
  let glue = 1.0 / (1.0 + (WASH_GLUE * ws.y / ws.x) / WASH_GLUE_REF);
  return WASH_FLOW * k * perm * glue * head;
}

fn carry(w: vec4f) -> f32 {
  return select(WASH_CARRY_FRONT, WASH_CARRY, w.x > WASH_WET);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let p = V.inner.xy + vec2i(gid.xy);
  if (p.x > V.inner.z || p.y > V.inner.w) { return; }
  let wi = wat(p);
  var dW = 0.0;
  var sOut = 0.0;
  var sIn = 0.0;
  var mIn = vec4f(0.0);
  let offs = array<vec3f, 8>(
    vec3f(1.0, 0.0, 1.0), vec3f(-1.0, 0.0, 1.0), vec3f(0.0, 1.0, 1.0), vec3f(0.0, -1.0, 1.0),
    vec3f(1.0, 1.0, 0.5), vec3f(-1.0, 1.0, 0.5), vec3f(1.0, -1.0, 0.5), vec3f(-1.0, -1.0, 0.5));
  for (var n = 0; n < 8; n = n + 1) {
    let q = p + vec2i(offs[n].xy);
    if (q.x < V.box.x || q.y < V.box.y || q.x > V.box.z || q.y > V.box.w) { continue; }
    let wj = wat(q);
    if (wi.x <= WASH_WET && wj.x <= WASH_WET) { continue; }
    let k = offs[n].z;
    let f = rate(q, p, wj, wi, k) - rate(p, q, wi, wj, k);
    if (f == 0.0) { continue; }
    dW = dW + f;
    if (f > 0.0) {
      let s = f * carry(wi) * (wj.y / max(wj.x, 1e-4));
      if (s > 0.0) {
        mIn = mIn + textureLoad(inkR, q - V.win.xy, 0) * s;
        sIn = sIn + s;
      }
    } else {
      sOut = sOut - f * carry(wj) * (wi.y / max(wi.x, 1e-4));
    }
  }
  if (dW == 0.0) { return; }
  let sKeep = max(0.0, wi.y - sOut);
  textureStore(waterW, p, vec4f(max(0.0, wi.x + dW), sKeep + sIn, wi.z, 0.0));
  if (sIn > 0.0) {
    let own = textureLoad(inkR, p - V.win.xy, 0);
    textureStore(inkW, p, (own * sKeep + mIn) / (sKeep + sIn));
  }
}
