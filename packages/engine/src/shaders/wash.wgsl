// Shared by the ink passes (ink_deposit, wash_step, wash_lay) and render.wgsl. Constants mirror
// stroke/wash.ts WASH (tests/unit/ink.test.ts checks they agree).
//   state texel (rgba32uint) = W water µm, S suspended ink µm, F fixed ink not yet in the film µm
//   (f32 bits), and the masstone + hiding of that ink packed in 4×8 bits (WaterState).

const WASH_PIN: f32 = 0.8;
const WASH_WET: f32 = 0.15;
const WASH_FLOW: f32 = 0.15;
const WASH_SOLIDS: f32 = 0.2;
const WASH_CARRY: f32 = 0.6;
const WASH_CARRY_FRONT: f32 = 0.25;
const WASH_FIX_ABSORB: f32 = 2.0;
const WASH_FIX_EDGE: f32 = 0.15;
const WASH_EDGE_W0: f32 = 1.2;
const WASH_EVAP: f32 = 1.5;
const WASH_SINK: f32 = 2.0;
const WASH_EDGE_EVAP: f32 = 0.3;
const WASH_GLUE: f32 = 6.0;
const WASH_GLUE_REF: f32 = 0.05;
const WASH_GRAVITY: f32 = 3.0;
const WASH_BEAD: f32 = 30.0;
const WASH_GRAIN: f32 = 0.7;
const WASH_LAYER_T: f32 = 2e-4;
const WASH_HIDING: f32 = 0.1;
const WASH_RELIEF: f32 = 0.02;
const WASH_ABSORB_MIN: f32 = 0.55;
const WASH_DRY_DENSE: f32 = 6.0;
const WASH_HUE_LOCK: f32 = 0.85;

struct WashUniforms {
  // canvas position and size of the snapshot window (texel (0,0) of the win textures)
  win: vec4i,
  // walls of the wash: inclusive box no water crosses (x0, y0, x1, y1)
  box: vec4i,
  // pixels this dispatch writes, inclusive (x0, y0, x1, y1)
  inner: vec4i,
  // step (s), 1 on the final step (fix everything), scattering length (µm), 0
  params: vec4f,
};

struct Wash {
  w: f32,
  s: f32,
  f: f32,
  // masstone rgb, hiding
  ink: vec4f,
};

fn wash_unpack(t: vec4u) -> Wash {
  let c = unpack4x8unorm(t.w);
  return Wash(bitcast<f32>(t.x), bitcast<f32>(t.y), bitcast<f32>(t.z), vec4f(c.rgb * c.rgb, c.a * 4.0));
}

fn wash_pack(s: Wash) -> vec4u {
  let c = vec4f(sqrt(clamp(s.ink.rgb, vec3f(0.0), vec3f(1.0))), clamp(s.ink.w * 0.25, 0.0, 1.0));
  return vec4u(bitcast<u32>(s.w), bitcast<u32>(s.s), bitcast<u32>(s.f), pack4x8unorm(c));
}

// stroke/wash.ts inkStrength
fn ink_strength(water: f32) -> f32 {
  let k = 1.0 - clamp(water, 0.0, 1.0);
  return k * k * k;
}

// stroke/wash.ts inkAbsorb: every ground drinks ink; paper made for it drinks the most.
fn ink_absorb(a: f32) -> f32 {
  return WASH_ABSORB_MIN + (1.0 - WASH_ABSORB_MIN) * a;
}

// stroke/wash.ts granulation
fn granulation(hiding: f32, m: vec3f) -> f32 {
  let lum = 0.2126 * m.r + 0.7152 * m.g + 0.0722 * m.b;
  return clamp((hiding - 0.9) / 1.2, 0.0, 1.0) * smoothstep(0.02, 0.08, lum);
}

// stroke/wash.ts inkHueLock: a stain keeps the hue of the ink picked, it only goes paler or darker.
fn ink_hue_lock(rb: vec3f, r: vec3f, m: vec3f) -> vec3f {
  let lw = vec3f(0.2126, 0.7152, 0.0722);
  let f = r / max(rb, vec3f(1e-3));
  let y = max(dot(f, lw), 1e-4);
  let c = f / y - 1.0;
  let fm = m / max(rb, vec3f(1e-3));
  let h = fm / max(dot(fm, lw), 1e-4) - 1.0;
  let hl = length(h);
  if (hl < 1e-3) { return r; }
  let locked = max(y * (1.0 + h * min(length(c) / hl, 1.0)), vec3f(0.0));
  return clamp(rb * mix(f, locked, WASH_HUE_LOCK), vec3f(0.0), vec3f(1.0));
}
