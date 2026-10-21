// #include "common.wgsl"
// Pass 1 — per-bristle paint transport, sequential over the bristle's substeps.
// Reads the canvas under each tip (previous state), picks up wet paint (dirty
// brush), mixes it into the carried pigment and decides how much paint the
// bristle deposits at each contact. Depletion is implicit: the deposit is a
// fraction of what is left on the bristle.
// CPU twin: BristleModel.ts / stepLoad (unit tested).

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
// 2 vec4 per bristle: [r, g, b, load], [wet, 0, 0, 0]
@group(0) @binding(7) var<storage, read_write> bstate: array<vec4f>;
// 2 vec4 per splat: [r, g, b, depositMass], [pickupMass, wet, 0, 0]
@group(0) @binding(8) var<storage, read_write> sout: array<vec4f>;
// travel distance of each substep (px)
@group(0) @binding(9) var<storage, read> stepDs: array<f32>;

@compute @workgroup_size(64, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let b = gid.x;
  if (b >= arrayLength(&ranges)) { return; }
  let rg = ranges[b];
  if (rg.y == 0u) { return; }
  let depositRate = U.params1.x;
  let pickupRate = U.params1.y;
  let capacity = U.params1.z;

  var st0 = bstate[2u * b];
  var st1 = bstate[2u * b + 1u];
  var pig = st0.rgb;
  var load = st0.w;
  var wet = st1.x;

  for (var k = rg.x; k < rg.x + rg.y; k = k + 1u) {
    let s = order[k];
    let g0 = geom[2u * s];
    let g1 = geom[2u * s + 1u];
    let force = min(g0.w, 1.5);
    let ds = stepDs[u32(g1.w)];
    let p = clamp(vec2i(floor(g0.xy)), vec2i(0), U.canvas.xy - 1);
    let cp = textureLoad(paintTex, p, 0);
    let ch = textureLoad(heightTex, p, 0).r;
    let cphys = textureLoad(physTex, p, 0);

    // Pickup: wet paint under the tip migrates onto the bristle.
    let free = max(0.0, capacity - load);
    let wetHeight = ch * cphys.x;
    var pickup = pickupRate * force * ds * wetHeight;
    pickup = min(pickup, min(free, ch * 0.5));
    if (pickup > 0.0) {
      pig = pig_mix(pig, load, cp.rgb, pickup);
      wet = (wet * load + cphys.x * pickup) / (load + pickup);
      load = load + pickup;
    } else {
      pickup = 0.0;
    }
    // Depletion: proportional to the remaining load.
    let deposit = min(load, load * depositRate * force * ds);
    load = load - deposit;

    sout[2u * s] = vec4f(pig, deposit);
    sout[2u * s + 1u] = vec4f(pickup, wet, 0.0, 0.0);
  }

  bstate[2u * b] = vec4f(pig, load);
  bstate[2u * b + 1u] = vec4f(wet, st1.y, st1.z, st1.w);
}
