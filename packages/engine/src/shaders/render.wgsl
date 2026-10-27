// #include "layers.wgsl"
// #include "wash.wgsl"
// Studio renderer: a fullscreen triangle that maps screen pixels to canvas
// pixels through the view transform, composites the paint layers over the
// ground and lights the physical surface.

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
  // viewMode, flags, active layer slot (the one the ink wash belongs to), 0
  mode: vec4u,
  // background rgb, exposure
  colors: vec4f,
  // impasto height scale, gloss, AO strength, cast-shadow strength
  surface: vec4f,
  // ground colour (linear rgb), optical scattering length of the film (µm)
  ground: vec4f,
};

@group(0) @binding(0) var<uniform> U: RenderUniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var paintTex: texture_2d_array<f32>;
@group(0) @binding(3) var shadeTex: texture_2d<f32>;
@group(0) @binding(4) var physTex: texture_2d_array<f32>;
@group(0) @binding(5) var substrateTex: texture_2d<f32>;
@group(0) @binding(6) var heightTex: texture_2d_array<f32>;
@group(0) @binding(7) var<uniform> S: LayerStack;
// Ink and water still moving in the paper of the active layer (wash.wgsl).
@group(0) @binding(8) var waterTex: texture_2d<u32>;

// The primed ground every layer's film colour was computed over (deposit.wgsl GROUND).
const GROUND_REF: vec3f = vec3f(0.82, 0.78, 0.70);
// Share of the key light that ambient occlusion also hides (it is a soft box).
const KEY_AO: f32 = 0.5;
// How much of the occlusion survives inside the paint film.
const AO_IN_PAINT: f32 = 0.6;
// Micro-tooth of the film (pigment grains): roughness variation per half pixel.
const GRAIN: f32 = 0.35;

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

// Identity below the knee, then a soft shoulder on the brightest channel
// that scales all three together: hues survive (a lit cadmium yellow stays
// golden instead of turning lemon), and glints roll off towards white.
fn tonemap(x: vec3f) -> vec3f {
  let knee = 0.82;
  let m = max(max(x.r, x.g), x.b);
  if (m <= knee) { return max(x, vec3f(0.0)); }
  let room = 1.0 - knee;
  let mapped = knee + room * (1.0 - exp(-(m - knee) / room));
  let scaled = x * (mapped / m);
  // Energy above the shoulder bleeds into the other channels (highlights whiten).
  let excess = clamp((m - 1.0) * 0.35, 0.0, 1.0);
  return clamp(mix(scaled, vec3f(mapped), excess), vec3f(0.0), vec3f(1.0));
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

// Fraction of the key light reaching a point: march towards the light over
// the height field (steps grow out to ~20 px) and compare against the
// light's elevation. Ridges and the edges of thick strokes cast soft shadows
// onto the canvas; under raking light they reach several millimetres.
fn key_shadow(c: vec2f, h0: f32, l: vec3f, pitch: f32) -> f32 {
  let horiz = length(l.xy);
  if (horiz < 1e-3) { return 1.0; }
  let dir = l.xy / horiz;
  let tanEl = l.z / horiz;
  var occ = 0.0;
  for (var i = 0; i < 7; i = i + 1) {
    let dist = 1.5 * pow(1.55, f32(i));
    let sp = clamp(vec2i(floor(c + dir * dist)), vec2i(0), vec2i(U.canvas.xy) - 1);
    let hs = textureLoad(shadeTex, sp, 0).w;
    let rise = (hs - h0) * U.surface.x / (dist * pitch);
    occ = max(occ, rise - tanEl);
  }
  // Paint is translucent and the studio light is a soft box, not a point:
  // ridge shadows are soft and never black.
  let k = U.surface.w;
  return 1.0 - clamp(occ * 1.4 * k, 0.0, min(0.5 * k, 0.85));
}

// Light scattered inside the oil film softens the terminator (wrap lighting).
fn wrap_nl(d: f32, w: f32) -> f32 {
  return max((d + w) / (1.0 + w), 0.0);
}

fn hash2(p: vec2f) -> f32 {
  var q = fract(p * vec2f(123.34, 456.21));
  q = q + dot(q, q + 45.32);
  return fract(q.x * q.y);
}

// Studio environment seen in the paint's mirror reflection: a large soft
// window on the key-light side, a dim room everywhere else. Flat paint
// mirrors the room; the flanks of ridges and grooves tilted towards the
// window catch it — which is how brush marks read on a real canvas.
// Roughness widens and dims the window's edge (wet oil: crisp glints,
// dry film: a soft satin sheen).
fn studio_env(r: vec3f, rough: f32, keyDir: vec2f) -> f32 {
  let el = radians(52.0);
  let w = normalize(vec3f(keyDir * cos(el), sin(el)));
  let cosA = dot(normalize(r), w);
  let radius = radians(20.0);
  let soft = radians(8.0) + rough * radians(55.0);
  let ang = acos(clamp(cosA, -1.0, 1.0));
  let window = 1.0 - smoothstep(radius - soft, radius + soft, ang);
  // Energy spreads as the lobe widens.
  let spread = (radius * radius) / ((radius + soft) * (radius + soft));
  let room = 0.06 + 0.06 * clamp(r.z, 0.0, 1.0);
  return room + window * 1.5 * mix(1.0, spread, 0.7);
}

fn heat(t: f32) -> vec3f {
  let x = clamp(t, 0.0, 1.0);
  return vec3f(smoothstep(0.3, 0.9, x), smoothstep(0.1, 0.6, x) * (1.0 - smoothstep(0.8, 1.0, x)), 1.0 - smoothstep(0.0, 0.5, x));
}

// Zoomed out, one screen pixel covers many canvas pixels and the textures
// have no mip chain: shade a k×k grid of points inside the pixel and average
// them in linear light. The canvas covers zoom² as much of the screen, so the
// cost per frame stays about what it is at 100%.
@fragment
fn fs_main(in: VSOut) -> @location(0) vec4f {
  let sp = in.pos.xy;
  // Pixels well clear of the canvas (most of the screen when zoomed out) are
  // the flat studio wall: one sample is enough.
  let c0 = (U.invView * vec3f(sp, 1.0)).xy;
  let pad = 1.0 / U.canvas.w;
  let near = all(c0 > vec2f(-pad)) && all(c0 < U.canvas.xy + pad);
  let k = select(1u, u32(clamp(ceil(0.4 / U.canvas.w), 1.0, 3.0)), near);
  var acc = vec3f(0.0);
  for (var j = 0u; j < k; j = j + 1u) {
    for (var i = 0u; i < k; i = i + 1u) {
      let off = (vec2f(f32(i), f32(j)) + 0.5) / f32(k) - 0.5;
      acc = acc + surface_color((U.invView * vec3f(sp + off, 1.0)).xy);
    }
  }
  let col = acc / f32(k * k);
  if (U.mode.x == 4u) { return vec4f(col, 1.0); }
  return vec4f(srgb(col), 1.0);
}

// A layer's film colour and coverage at uv, filtered by coverage: bare texels
// hold no colour (black), and blending them in plainly would ring every hard
// edge (a fixed ink stain) with a dark line one canvas pixel wide.
fn film_sample(uv: vec2f, slot: i32) -> vec4f {
  let f = fract(uv * vec2f(textureDimensions(paintTex)) - 0.5);
  // textureGather order: (0,1), (1,1), (1,0), (0,0)
  let w = vec4f((1.0 - f.x) * f.y, f.x * f.y, f.x * (1.0 - f.y), (1.0 - f.x) * (1.0 - f.y));
  let a = textureGather(3, paintTex, samp, uv, slot);
  let wa = w * clamp(a, vec4f(0.0), vec4f(1.0));
  let cov = wa.x + wa.y + wa.z + wa.w;
  if (cov <= 1e-5) { return vec4f(0.0); }
  let rgb = vec3f(
    dot(wa, textureGather(0, paintTex, samp, uv, slot)),
    dot(wa, textureGather(1, paintTex, samp, uv, slot)),
    dot(wa, textureGather(2, paintTex, samp, uv, slot))) / cov;
  return vec4f(rgb, dot(w, a));
}

// Linear colour of the studio at canvas point c (normals mode: the encoded normal).
fn surface_color(c: vec2f) -> vec3f {
  let inside = c.x >= 0.0 && c.y >= 0.0 && c.x < U.canvas.x && c.y < U.canvas.y;
  if (!inside) {
    // Soft contact shadow around the canvas edge.
    let dx = max(max(-c.x, c.x - U.canvas.x), 0.0);
    let dy = max(max(-c.y, c.y - U.canvas.y), 0.0);
    let dist = length(vec2f(dx, dy)) * U.canvas.w;
    let sh = 1.0 - 0.35 * exp(-dist / 28.0);
    return U.colors.rgb * sh;
  }
  let uv = clamp(c / U.canvas.xy, vec2f(0.0), vec2f(1.0));

  let shade = textureSampleLevel(shadeTex, samp, uv, 0.0);
  let sub = textureSampleLevel(substrateTex, samp, uv, 0.0);
  let hpx = clamp(vec2i(floor(c)), vec2i(0), vec2i(U.canvas.xy) - 1);
  // Paint height of the whole stack (shade.wgsl).
  let h = textureLoad(shadeTex, hpx, 0).w;

  // Ground: primed linen, the gesso evens out the raw fibre colour.
  let linen = U.ground.rgb * (0.90 + 0.10 * sub.b) * (0.94 + 0.06 * sub.r);
  // Layers, bottom to top. Each film is stored as its colour over the primed
  // ground; over whatever lies beneath it acts as a filter where it is thin
  // (a glaze tints the layer below) and covers where it is thick and opaque.
  var albedo = linen;
  var cov = 0.0;
  var wet = 0.0;
  var finish = 0.4;
  var water = 0.0;
  for (var i = 0u; i < min(S.info.x, MAX_LAYERS); i = i + 1u) {
    let slot = stack_slot(S, i);
    let lp = film_sample(uv, slot);
    let lq = textureSampleLevel(physTex, samp, uv, slot, 0.0);
    let lh = textureLoad(heightTex, hpx, slot, 0).r;
    let a = clamp(lp.a, 0.0, 1.0) * stack_weight(S, i);
    let opacity = 1.0 - exp(-lh * max(lq.w, 0.2) / max(U.ground.w, 1e-3));
    let filt = clamp(lp.rgb / GROUND_REF, vec3f(0.0), vec3f(1.0));
    let film = mix(albedo * filt, lp.rgb, opacity);
    albedo = mix(albedo, film, a);
    wet = mix(wet, clamp(lq.x, 0.0, 1.0), a);
    finish = mix(finish, lq.z, a);
    cov = cov + (1.0 - cov) * a;
    if (u32(slot) == U.mode.z) {
      // Ink not fixed yet: a stain in the wet paper of this layer (thin
      // Kubelka–Munk layer over what is there, as wash_lay will lay it).
      let wv = wash_unpack(textureLoad(waterTex, hpx, 0));
      let wink = wv.s + wv.f;
      if (wink > 0.0) {
        let m = clamp(wv.ink.rgb, vec3f(0.004), vec3f(0.996));
        let ks = (1.0 - m) * (1.0 - m) / (2.0 * m);
        albedo = ink_hue_lock(albedo, albedo * exp(-2.0 * ks * wink * wv.ink.w * WASH_HIDING / max(U.ground.w, 1e-3)), m);
      }
      water = wv.w;
    }
  }
  // Wet paper turns darker and more translucent; standing water is a mirror.
  let soaked = smoothstep(0.0, 20.0, water) * sub.g;
  albedo = albedo * (1.0 - 0.14 * soaked);
  let puddle = smoothstep(12.0, 60.0, water);


  let mode = U.mode.x;
  let n2 = shade.xy;
  let n = normalize(vec3f(n2, sqrt(max(0.0, 1.0 - dot(n2, n2)))));
  // Occlusion darkens the bare canvas fully (the soft shadow hugging every
  // stroke) but less inside the film: oil is translucent and light scatters
  // into its grooves, so a stroke reads as a body, not as a field of pits.
  let aoRaw = clamp(1.0 - (1.0 - shade.z) * U.surface.z, 0.0, 1.0);
  let ao = mix(aoRaw, 1.0 - (1.0 - aoRaw) * AO_IN_PAINT, cov);

  if (mode == 1u) {
    // Height: 0..400 µm ramp with 25 µm contour ticks.
    let t = clamp(h / 400.0, 0.0, 1.0);
    let tick = step(0.92, fract(h / 25.0)) * 0.12;
    return vec3f(t * 0.9 + 0.05) - tick;
  }
  if (mode == 2u) {
    return albedo;
  }
  if (mode == 3u) {
    return mix(vec3f(0.08), heat(wet), step(0.001, cov));
  }
  if (mode == 4u) {
    return n * 0.5 + 0.5;
  }

  // --- Physically based studio shading ---
  // Oil is satin, not lacquer: even fresh paint is fairly rough (a smooth,
  // even sheen is what reads as plastic), and the film has a micro-tooth
  // (pigment grains, brush hairs) that breaks highlights up pixel by pixel.
  let grain = hash2(floor(c)) - 0.5;
  // Gloss: 0 matte (lean paint, no oil on top), 1 satin oil, 2 varnished.
  let gloss = U.surface.y;
  // The tool sets the finish (phys.z); fresh oil is smoother than the dried film.
  let roughPaint = clamp(finish, 0.22, 1.0) * mix(1.0, 0.85, wet) * (1.0 + GRAIN * grain)
    * (1.3 - 0.3 * gloss);
  let rough = clamp(mix(mix(0.85, roughPaint, cov), 0.08, puddle), 0.05, 1.0);
  let specK = mix(gloss * cov + (1.0 - cov), 1.2, puddle);
  let f0 = vec3f(mix(mix(0.02, mix(0.03, 0.045, wet), cov), 0.02, puddle));
  let v = vec3f(0.0, 0.0, 1.0);
  // A little light scatters inside the film and softens the terminator. Only
  // a little: oil paint is loaded with pigment, and a strong wrap makes every
  // stroke glow from within like wax or gel.
  let wrapK = cov * 0.06;

  let l0 = U.light0.xyz;
  let i0 = U.light0.w * key_shadow(c, h, l0, U.canvas.z);
  // The key is a soft box, not a point: nearby relief hides part of it too,
  // which grounds every stroke with a soft contact shadow.
  let diff0 = albedo * wrap_nl(dot(n, l0), wrapK) * i0 * mix(1.0, ao, KEY_AO);
  let spec0 = ggx_spec(n, l0, v, rough, f0) * i0 * 0.8 * specK;

  // The fill is the room's bounce light: as occluded as the ambient.
  let l1 = U.light1.xyz;
  let i1 = U.light1.w;
  let diff1 = albedo * wrap_nl(dot(n, l1), wrapK) * i1 * ao;
  let spec1 = ggx_spec(n, l1, v, max(rough, 0.25), f0) * i1 * 0.3 * specK;

  // Soft overhead ambient, occluded by the relief.
  let ambient = albedo * 0.33 * ao * (0.65 + 0.35 * n.z);

  // Environment reflection with Schlick Fresnel; occluded in deep grooves.
  let r = reflect(-v, n);
  let nv = max(dot(n, v), 1e-3);
  let fres = f0 + (vec3f(1.0) - f0) * pow(1.0 - nv, 5.0);
  let keyDir = select(vec2f(0.0, 1.0), normalize(l0.xy), length(l0.xy) > 1e-3);
  let specEnv = fres * studio_env(r, rough, keyDir) * U.light0.w * mix(0.35, 1.0, ao)
    * max(cov * gloss, puddle);

  // Calibrate so a flat, unshadowed film under the default lamp reflects
  // exactly its albedo: the colour picked on the palette is the colour seen,
  // and relief only modulates around it. The lamp intensity slider still
  // brightens or dims the whole scene (light0.w = 1.7 × intensity).
  let flatIrr = U.light0.w * wrap_nl(l0.z, wrapK) + U.light1.w * wrap_nl(l1.z, wrapK) + 0.33;
  let norm = (U.light0.w / 1.7) / max(flatIrr, 1e-3);
  var color = (ambient + diff0 + spec0 + diff1 + spec1 + specEnv) * norm;
  color = color * U.colors.w;
  return tonemap(color);
}
