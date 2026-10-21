// km-lite: single-constant Kubelka–Munk mixing on three RGB bands.
// Mirrors packages/engine/src/pigment/PigmentModel.ts (kmLite) exactly.
const PIG_R_MIN: f32 = 0.004;
const PIG_R_MAX: f32 = 0.996;
fn pig_ks(r: vec3f) -> vec3f {
  let rc = clamp(r, vec3f(PIG_R_MIN), vec3f(PIG_R_MAX));
  return (1.0 - rc) * (1.0 - rc) / (2.0 * rc);
}
fn pig_r(ks: vec3f) -> vec3f {
  return clamp(1.0 + ks - sqrt(ks * ks + 2.0 * ks), vec3f(PIG_R_MIN), vec3f(PIG_R_MAX));
}
// Mass-weighted mix of two paints (Duncan's law on K/S).
fn pig_mix(a: vec3f, wa: f32, b: vec3f, wb: f32) -> vec3f {
  let total = wa + wb;
  if (total <= 0.0) { return a; }
  let fa = wa / total;
  let fb = wb / total;
  return pig_r(fa * pig_ks(a) + fb * pig_ks(b));
}
// Reflectance of a layer of paint `pig` with optical thickness `t`
// (thickness / scattering length) over a backing of reflectance `rb`.
// Kubelka–Munk hyperbolic solution with unit scattering: t→0 shows the
// backing (glaze), t→∞ shows the masstone.
fn pig_layer(rb: vec3f, pig: vec3f, t: f32) -> vec3f {
  let q = pig_ks(pig);
  let a = 1.0 + q;
  let b = sqrt(max(a * a - 1.0, vec3f(1e-6)));
  let x = clamp(b * max(t, 1e-4), vec3f(1e-4), vec3f(20.0));
  let coth = 1.0 / tanh(x);
  let bc = b * coth;
  let r = (1.0 - rb * (a - bc)) / (a - rb + bc);
  return clamp(r, vec3f(PIG_R_MIN), vec3f(PIG_R_MAX));
}
