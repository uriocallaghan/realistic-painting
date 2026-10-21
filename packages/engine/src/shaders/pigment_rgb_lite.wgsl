// rgb-lite: linear RGB averaging. Not physical; kept for A/B comparison.
fn pig_mix(a: vec3f, wa: f32, b: vec3f, wb: f32) -> vec3f {
  let total = wa + wb;
  if (total <= 0.0) { return a; }
  return mix(a, b, wb / total);
}
fn pig_layer(rb: vec3f, pig: vec3f, t: f32) -> vec3f {
  return mix(rb, pig, 1.0 - exp(-t));
}
