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
fn pig_mix(a: vec3f, wa: f32, b: vec3f, wb: f32) -> vec3f {
  let total = wa + wb;
  if (total <= 0.0) { return a; }
  let fa = wa / total;
  let fb = wb / total;
  return pig_r(fa * pig_ks(a) + fb * pig_ks(b));
}
