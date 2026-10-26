// #include "common.wgsl"
// #include "wash.wgsl"
// One step of evaporation and fixation (CpuWash.fix). Water evaporates and
// sinks into the paper, faster at the rim, which draws ink to the edge; the
// fibres catch suspended ink, fastest where the water runs thin; heavy
// pigments settle into the hollows. Caught ink waits in F until it is thick
// enough to record, then joins the film as a dry, permanent stain.

@group(0) @binding(0) var<uniform> V: WashUniforms;
@group(0) @binding(1) var waterR: texture_2d<f32>;
@group(0) @binding(2) var inkR: texture_2d<f32>;
@group(0) @binding(3) var substrateTex: texture_2d<f32>;
@group(0) @binding(4) var paintR: texture_2d<f32>;
@group(0) @binding(5) var heightR: texture_2d<f32>;
@group(0) @binding(6) var physR: texture_2d<f32>;
@group(0) @binding(7) var waterW: texture_storage_2d<rgba32float, write>;
@group(0) @binding(8) var paintW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var heightW: texture_storage_2d<r32float, write>;
@group(0) @binding(10) var physW: texture_storage_2d<rgba16float, write>;

// deposit.wgsl GROUND
const GROUND: vec3f = vec3f(0.82, 0.78, 0.70);

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let p = V.inner.xy + vec2i(gid.xy);
  if (p.x > V.inner.z || p.y > V.inner.w) { return; }
  let lp = p - V.win.xy;
  let w0 = textureLoad(waterR, lp, 0);
  if (w0.x <= 0.0 && w0.y <= 0.0 && w0.z <= 0.0) { return; }
  let dt = V.params.x;
  let last = V.params.y > 0.5;
  let sub = textureLoad(substrateTex, p, 0);
  let ink = textureLoad(inkR, lp, 0);

  var dry = 0.0;
  let offs = array<vec2i, 4>(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1));
  for (var n = 0; n < 4; n = n + 1) {
    let q = clamp(p + offs[n], V.box.xy, V.box.zw);
    if (textureLoad(waterR, q - V.win.xy, 0).x <= WASH_WET) { dry = dry + 0.25; }
  }
  var w1 = max(0.0, w0.x - dt * (WASH_EVAP + WASH_SINK * sub.g) * (1.0 + WASH_EDGE_EVAP * dry));
  let gran = 1.0 + WASH_GRAIN * granulation(ink.w, ink.rgb) * (0.5 - sub.r) * 2.0;
  // Long fibres catch more of the passing ink: the halo is feathered along them.
  let fibre = 0.4 + 1.2 * sub.a;
  let kfix = (WASH_FIX_ABSORB * sub.g + WASH_FIX_EDGE / (w1 + WASH_EDGE_W0)) * max(gran, 0.0) * fibre;
  var dep = w0.y * (1.0 - exp(-kfix * dt));
  if (w1 <= WASH_WET || last) {
    dep = w0.y;
    w1 = 0.0;
  }
  var f1 = w0.z + dep;
  let scatterLen = V.params.z;
  let hide = ink.w * WASH_HIDING;
  // Lay the caught ink once it is thick enough to record; on the last step
  // what is left, unless it is too little to see (CpuWash.fix).
  let tl = f1 * hide / scatterLen;
  if (last && tl < WASH_LAYER_T * 0.05) { f1 = 0.0; }
  if (tl >= WASH_LAYER_T || (last && tl >= WASH_LAYER_T * 0.05)) {
    // Ink stains every fibre it reaches: the tone is in how much fixed there,
    // not in how much of the pixel it covers (CpuWash.lay).
    let paint = textureLoad(paintR, lp, 0);
    let hOld = textureLoad(heightR, lp, 0).r;
    let phys = textureLoad(physR, lp, 0);
    let backing = mix(GROUND, paint.rgb, paint.a);
    let layered = pig_layer(backing, ink.rgb, f1 * hide / scatterLen);
    // The stain adds almost no height: no ridge at its edge, no contact shadow round it.
    let dh = f1 * WASH_RELIEF;
    let h = hOld + dh;
    let filmHiding = max(phys.w, 0.2);
    let wet = phys.x * (hOld / h);
    let finish = mix(phys.z, mix(0.88, 0.5, smoothstep(0.3, 3.0, f1)), dh / h);
    textureStore(paintW, p, vec4f(layered, 1.0));
    textureStore(heightW, p, vec4f(h, 0.0, 0.0, 0.0));
    textureStore(physW, p, vec4f(wet, mix(0.92, 0.28, wet), finish, (filmHiding * hOld + hide * dh) / h));
    f1 = 0.0;
  }
  textureStore(waterW, p, vec4f(w1, w0.y - dep, f1, 0.0));
}
