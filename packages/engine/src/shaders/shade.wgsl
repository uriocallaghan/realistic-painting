// #include "common.wgsl"
// #include "layers.wgsl"
// Builds the shading buffer for the processed region (+ halo): surface normal
// from the physical height field (every visible paint layer + visible weave)
// and a horizon-based ambient occlusion term. Runs only on dirty regions
// (Pipeline SHADE_HALO covers the AO reach).
//   shade = (nx, ny, ao, paint height of the whole stack in µm) in rgba16float

@group(0) @binding(0) var<uniform> U: FrameUniforms;
@group(0) @binding(1) var heightTex: texture_2d_array<f32>;
@group(0) @binding(2) var<uniform> S: LayerStack;
@group(0) @binding(3) var substrateTex: texture_2d<f32>;
@group(0) @binding(4) var shadeOut: texture_storage_2d<rgba16float, write>;

// Ambient occlusion reach (px) and strength; mirrored in CpuPipeline.computeShade.
const AO_STEPS: i32 = 7;
const AO_RADIUS: f32 = 22.0;
const AO_GAIN: f32 = 1.5;
// Two scales of relief in the normal; mirrored in CpuPipeline.computeShade.
// The hair grooves carry most of it: under a studio lamp a stroke reads by
// its combing and crisp ridges. The body (a stroke's shoulders, the dome of
// a dab) only shades it gently; a strong body term turns every stroke into
// a rounded, pillowy extrusion.
const FINE_GAIN: f32 = 1.0;
const BODY_GAIN: f32 = 0.45;

// Paint stacked on this pixel, µm: every visible layer, faded layers count less.
fn stack_height(q: vec2i) -> f32 {
  var h = 0.0;
  for (var i = 0u; i < min(S.info.x, MAX_LAYERS); i = i + 1u) {
    h = h + textureLoad(heightTex, q, stack_slot(S, i), 0).r * stack_weight(S, i);
  }
  return h;
}

// Total height in µm: paint film plus the weave relief where the paint is thin.
fn total_height(p: vec2i) -> f32 {
  let q = clamp(p, vec2i(0), U.canvas.xy - 1);
  let h = stack_height(q);
  let sub = textureLoad(substrateTex, q, 0);
  let relief = U.params3.z;
  // Thick paint buries the canvas texture; thin paint follows it.
  let burial = clamp(h / (2.0 * relief + 1.0), 0.0, 1.0);
  return h * U.params4.x + sub.r * relief * U.params4.y * (1.0 - burial);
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
  let sdx = ((h20 + 2.0 * h21 + h22) - (h00 + 2.0 * h01 + h02)) / (8.0 * pitch);
  let sdy = ((h02 + 2.0 * h12 + h22) - (h00 + 2.0 * h10 + h20)) / (8.0 * pitch);
  // Central differences keep the hair grooves; Sobel keeps single-pixel
  // noise from reading as grit under a raking light.
  let cdx = (h21 - h01) / (2.0 * pitch);
  let cdy = (h12 - h10) / (2.0 * pitch);
  // Body slopes over 3 and 6 px.
  let b3x = (total_height(p + vec2i(3, 0)) - total_height(p - vec2i(3, 0))) / (6.0 * pitch);
  let b3y = (total_height(p + vec2i(0, 3)) - total_height(p - vec2i(0, 3))) / (6.0 * pitch);
  let b6x = (total_height(p + vec2i(6, 0)) - total_height(p - vec2i(6, 0))) / (12.0 * pitch);
  let b6y = (total_height(p + vec2i(0, 6)) - total_height(p - vec2i(0, 6))) / (12.0 * pitch);
  let dx = mix(sdx, cdx, 0.4) * FINE_GAIN + (0.6 * b3x + 0.4 * b6x) * BODY_GAIN;
  let dy = mix(sdy, cdy, 0.4) * FINE_GAIN + (0.6 * b3y + 0.4 * b6y) * BODY_GAIN;
  let n = normalize(vec3f(-dx, -dy, 1.0));

  // Horizon-based ambient occlusion: 8 directions, 7 steps each, out to
  // ~20 px (3 mm) with a soft falloff. The canvas next to a raised stroke
  // sees less of the room: a soft contact shadow hugs every edge of paint,
  // and grooves and the valleys between ridges darken.
  var occ = 0.0;
  for (var d = 0; d < 8; d = d + 1) {
    let ang = f32(d) * (TAU / 8.0);
    let dir = vec2f(cos(ang), sin(ang));
    var horizon = 0.0;
    for (var s = 0; s < AO_STEPS; s = s + 1) {
      let dist = 1.5 * pow(1.55, f32(s));
      let sp = p + vec2i(round(dir * dist));
      let slope = (total_height(sp) - h11) / (dist * pitch);
      // Hair-scale pits count less than the body of a stroke: the contact
      // shadow should read, not every gap between bristle ridges.
      let fall = (1.0 - (dist / AO_RADIUS) * (dist / AO_RADIUS)) * (0.4 + 0.6 * smoothstep(1.0, 6.0, dist));
      horizon = max(horizon, slope / sqrt(1.0 + slope * slope) * fall);
    }
    occ = occ + horizon;
  }
  let ao = clamp(1.0 - (occ / 8.0) * AO_GAIN, 0.0, 1.0);

  textureStore(shadeOut, p, vec4f(n.x, n.y, ao, stack_height(p)));
}
