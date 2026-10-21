// #include "common.wgsl"
// Builds the shading buffer for the processed region (+ halo): surface normal
// from the physical height field (paint + visible weave) and a horizon-based
// ambient occlusion term. Runs only on dirty regions.
//   shade = (nx, ny, ao, 0) in rgba16float

@group(0) @binding(0) var<uniform> U: FrameUniforms;
@group(0) @binding(1) var heightTex: texture_2d<f32>;
@group(0) @binding(2) var paintTex: texture_2d<f32>;
@group(0) @binding(3) var substrateTex: texture_2d<f32>;
@group(0) @binding(4) var shadeOut: texture_storage_2d<rgba16float, write>;

// Total height in µm: paint film plus the weave relief where the paint is thin.
fn total_height(p: vec2i) -> f32 {
  let q = clamp(p, vec2i(0), U.canvas.xy - 1);
  let h = textureLoad(heightTex, q, 0).r;
  let sub = textureLoad(substrateTex, q, 0);
  let relief = U.params3.z;
  // Thick paint buries the canvas texture; thin paint follows it.
  let burial = clamp(h / (2.0 * relief + 1.0), 0.0, 1.0);
  return h + sub.r * relief * (1.0 - burial);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let lp = vec2i(gid.xy);
  if (lp.x >= U.rect.z || lp.y >= U.rect.w) { return; }
  let p = U.rect.xy + lp;
  if (!in_canvas(p, U.canvas.xy)) { return; }
  let pitch = max(U.params0.x, 1.0);

  // Sobel gradient of the height field.
  let h00 = total_height(p + vec2i(-1, -1));
  let h10 = total_height(p + vec2i(0, -1));
  let h20 = total_height(p + vec2i(1, -1));
  let h01 = total_height(p + vec2i(-1, 0));
  let h11 = total_height(p);
  let h21 = total_height(p + vec2i(1, 0));
  let h02 = total_height(p + vec2i(-1, 1));
  let h12 = total_height(p + vec2i(0, 1));
  let h22 = total_height(p + vec2i(1, 1));
  let dx = ((h20 + 2.0 * h21 + h22) - (h00 + 2.0 * h01 + h02)) / (8.0 * pitch);
  let dy = ((h02 + 2.0 * h12 + h22) - (h00 + 2.0 * h10 + h20)) / (8.0 * pitch);
  let n = normalize(vec3f(-dx, -dy, 1.0));

  // Horizon-based ambient occlusion: 8 directions, 3 steps each.
  var occ = 0.0;
  for (var d = 0; d < 8; d = d + 1) {
    let ang = f32(d) * (TAU / 8.0);
    let dir = vec2f(cos(ang), sin(ang));
    var horizon = 0.0;
    for (var s = 1; s <= 3; s = s + 1) {
      let dist = f32(s) * 2.0;
      let sp = p + vec2i(round(dir * dist));
      let hs = total_height(sp);
      let slope = (hs - h11) / (dist * pitch);
      horizon = max(horizon, slope);
    }
    occ = occ + horizon / sqrt(1.0 + horizon * horizon);
  }
  let ao = clamp(1.0 - (occ / 8.0) * 1.1, 0.0, 1.0);

  textureStore(shadeOut, p, vec4f(n.x, n.y, ao, 0.0));
}
