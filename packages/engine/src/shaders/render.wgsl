// Studio renderer: a fullscreen triangle that maps screen pixels to canvas
// pixels through the view transform and lights the physical surface.

struct RenderUniforms {
  // screen px (homogeneous) -> canvas px
  invView: mat3x3f,
  // screen width, height, 1/width, 1/height
  screen: vec4f,
  // canvas width, height, pxPitchUm, zoom (screen px per canvas px)
  canvas: vec4f,
  // key light: direction towards the light (xyz, unit), intensity
  light0: vec4f,
  // fill light
  light1: vec4f,
  // viewMode, flags, 0, 0
  mode: vec4u,
  // background rgb, exposure
  colors: vec4f,
};

@group(0) @binding(0) var<uniform> U: RenderUniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var paintTex: texture_2d<f32>;
@group(0) @binding(3) var shadeTex: texture_2d<f32>;
@group(0) @binding(4) var physTex: texture_2d<f32>;
@group(0) @binding(5) var substrateTex: texture_2d<f32>;
@group(0) @binding(6) var heightTex: texture_2d<f32>;

struct VSOut {
  @builtin(position) pos: vec4f,
};

@vertex
fn vs_main(@builtin(vertex_index) vi: u32) -> VSOut {
  // Fullscreen triangle.
  var out: VSOut;
  let x = f32(i32(vi & 1u) * 4 - 1);
  let y = f32(i32(vi >> 1u) * 4 - 1);
  out.pos = vec4f(x, y, 0.0, 1.0);
  return out;
}

const PI: f32 = 3.14159265358979;

fn srgb(c: vec3f) -> vec3f {
  let lo = c * 12.92;
  let hi = 1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3f(0.0031308));
}

// ACES filmic fit (Narkowicz).
fn tonemap(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

fn ggx_spec(n: vec3f, l: vec3f, v: vec3f, rough: f32, f0: vec3f) -> vec3f {
  let h = normalize(l + v);
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 1e-4);
  let nh = max(dot(n, h), 0.0);
  let vh = max(dot(v, h), 0.0);
  let a = max(rough * rough, 0.002);
  let a2 = a * a;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let D = a2 / (PI * dd * dd);
  let k = (rough + 1.0) * (rough + 1.0) / 8.0;
  let G = (nv / (nv * (1.0 - k) + k)) * (nl / (nl * (1.0 - k) + k));
  let F = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0);
  return D * G * F / (4.0 * nv * nl + 1e-4) * nl;
}

// Fraction of the key light reaching a point: march a few steps towards the
// light over the height field and compare against the light's elevation.
// Ridges cast short, soft micro-shadows under raking light.
fn key_shadow(c: vec2f, h0: f32, l: vec3f, pitch: f32) -> f32 {
  let horiz = length(l.xy);
  if (horiz < 1e-3) { return 1.0; }
  let dir = l.xy / horiz;
  let tanEl = l.z / horiz;
  var occ = 0.0;
  for (var i = 1; i <= 4; i = i + 1) {
    let dist = f32(i) * 1.5;
    let sp = clamp(vec2i(floor(c + dir * dist)), vec2i(0), vec2i(U.canvas.xy) - 1);
    let hs = textureLoad(heightTex, sp, 0).r;
    let rise = (hs - h0) / (dist * pitch);
    occ = max(occ, rise - tanEl);
  }
  return 1.0 - clamp(occ * 2.5, 0.0, 0.85);
}

fn heat(t: f32) -> vec3f {
  let x = clamp(t, 0.0, 1.0);
  return vec3f(smoothstep(0.3, 0.9, x), smoothstep(0.1, 0.6, x) * (1.0 - smoothstep(0.8, 1.0, x)), 1.0 - smoothstep(0.0, 0.5, x));
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4f {
  let sp = in.pos.xy;
  let c = (U.invView * vec3f(sp, 1.0)).xy;
  let inside = c.x >= 0.0 && c.y >= 0.0 && c.x < U.canvas.x && c.y < U.canvas.y;
  let uv = clamp(c / U.canvas.xy, vec2f(0.0), vec2f(1.0));

  // Sample everything in uniform control flow.
  let paint = textureSample(paintTex, samp, uv);
  let shade = textureSample(shadeTex, samp, uv);
  let phys = textureSample(physTex, samp, uv);
  let sub = textureSample(substrateTex, samp, uv);
  let hpx = clamp(vec2i(floor(c)), vec2i(0), vec2i(U.canvas.xy) - 1);
  let h = textureLoad(heightTex, hpx, 0).r;

  if (!inside) {
    // Soft contact shadow around the canvas edge.
    let dx = max(max(-c.x, c.x - U.canvas.x), 0.0);
    let dy = max(max(-c.y, c.y - U.canvas.y), 0.0);
    let dist = length(vec2f(dx, dy)) * U.canvas.w;
    let sh = 1.0 - 0.35 * exp(-dist / 28.0);
    return vec4f(srgb(U.colors.rgb * sh), 1.0);
  }

  let mode = U.mode.x;
  let n2 = shade.xy;
  let n = normalize(vec3f(n2, sqrt(max(0.0, 1.0 - dot(n2, n2)))));
  let ao = shade.z;
  let cov = clamp(paint.a, 0.0, 1.0);
  let wet = clamp(phys.x, 0.0, 1.0);

  if (mode == 1u) {
    // Height: 0..400 µm ramp with 25 µm contour ticks.
    let t = clamp(h / 400.0, 0.0, 1.0);
    let tick = step(0.92, fract(h / 25.0)) * 0.12;
    return vec4f(srgb(vec3f(t * 0.9 + 0.05) - tick), 1.0);
  }
  if (mode == 2u) {
    let linen = vec3f(0.80, 0.74, 0.63);
    return vec4f(srgb(mix(linen, paint.rgb, cov)), 1.0);
  }
  if (mode == 3u) {
    return vec4f(srgb(mix(vec3f(0.08), heat(wet), step(0.001, cov))), 1.0);
  }
  if (mode == 4u) {
    return vec4f(n * 0.5 + 0.5, 1.0);
  }

  // --- Physically based studio shading ---
  let linen = vec3f(0.76, 0.70, 0.59) * (0.80 + 0.20 * sub.b) * (0.9 + 0.1 * sub.r);
  let albedo = mix(linen, paint.rgb, cov);
  let roughPaint = mix(clamp(phys.z, 0.03, 1.0), 0.07, wet);
  let rough = mix(0.85, roughPaint, cov);
  let f0 = vec3f(mix(0.02, mix(0.035, 0.055, wet), cov));
  let v = vec3f(0.0, 0.0, 1.0);

  let l0 = U.light0.xyz;
  let i0 = U.light0.w * key_shadow(c, h, l0, U.canvas.z);
  let nl0 = max(dot(n, l0), 0.0);
  let diff0 = albedo * nl0 * i0;
  let spec0 = ggx_spec(n, l0, v, rough, f0) * i0;

  let l1 = U.light1.xyz;
  let i1 = U.light1.w;
  let nl1 = max(dot(n, l1), 0.0);
  let diff1 = albedo * nl1 * i1;
  let spec1 = ggx_spec(n, l1, v, max(rough, 0.25), f0) * i1 * 0.5;

  // Soft overhead ambient, occluded by the relief.
  let ambient = albedo * 0.33 * ao * (0.65 + 0.35 * n.z);

  var color = ambient + diff0 + spec0 + diff1 + spec1;
  color = color * U.colors.w;
  return vec4f(srgb(tonemap(color)), 1.0);
}
