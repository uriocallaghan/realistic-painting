// #include "common.wgsl"
// #include "wash.wgsl"
// Once a frame, after the wash steps (CpuWash.lay): caught ink that is thick
// enough to record joins the film as a dry, permanent stain, and the state
// goes back from the spare texture to the water texture. On paper that has
// dried, or on the final step, what is left is laid unless it is too little
// to see. Also gathers the bounds of what is still wet, so the wash can
// shrink to it and stop once the paper is dry.

@group(0) @binding(0) var<uniform> V: WashUniforms;
@group(0) @binding(1) var srcTex: texture_2d<u32>;
@group(0) @binding(2) var paintR: texture_2d<f32>;
@group(0) @binding(3) var heightR: texture_2d<f32>;
@group(0) @binding(4) var physR: texture_2d<f32>;
@group(0) @binding(5) var dstTex: texture_storage_2d<rgba32uint, write>;
@group(0) @binding(6) var paintW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var heightW: texture_storage_2d<r32float, write>;
@group(0) @binding(8) var physW: texture_storage_2d<rgba16float, write>;
// x0, y0, -x1, -y1 of the pixels still holding water or ink (atomicMin)
@group(0) @binding(9) var<storage, read_write> bounds: array<atomic<i32>, 4>;

// deposit.wgsl GROUND
const GROUND: vec3f = vec3f(0.82, 0.78, 0.70);
const FAR: i32 = 1 << 30;

var<workgroup> wb: array<atomic<i32>, 4>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32) {
  if (li < 4u) { atomicStore(&wb[li], FAR); }
  workgroupBarrier();

  let p = V.inner.xy + vec2i(gid.xy);
  if (p.x <= V.inner.z && p.y <= V.inner.w) {
    let raw = textureLoad(srcTex, p, 0);
    var st = wash_unpack(raw);
    if (V.params.y > 0.5) {
      st.f = st.f + st.s;
      st.s = 0.0;
      st.w = 0.0;
    }
    let dry = st.w <= WASH_WET && st.s <= 0.0;
    if (st.f > 0.0) {
      let hide = st.ink.w * WASH_HIDING;
      let tl = st.f * hide / V.params.z;
      if (tl >= WASH_LAYER_T || (dry && tl >= WASH_LAYER_T * 0.05)) {
        // Ink stains every fibre it reaches: the tone is in how much fixed
        // there, not in how much of the pixel it covers.
        let lp = p - V.win.xy;
        let paint = textureLoad(paintR, lp, 0);
        let hOld = textureLoad(heightR, lp, 0).r;
        let phys = textureLoad(physR, lp, 0);
        let backing = mix(GROUND, paint.rgb, paint.a);
        let layered = ink_hue_lock(backing, pig_layer(backing, st.ink.rgb, tl), st.ink.rgb);
        // The stain adds almost no height: no ridge at its edge, no contact shadow round it.
        let dh = st.f * WASH_RELIEF;
        let h = hOld + dh;
        let filmHiding = max(phys.w, 0.2);
        let wet = phys.x * (hOld / h);
        // Dense ink dries with the glue's soft sheen, a pale wash as matte as the paper.
        let finish = mix(phys.z, mix(0.88, 0.5, smoothstep(0.3, 3.0, st.f)), dh / h);
        textureStore(paintW, p, vec4f(layered, 1.0));
        textureStore(heightW, p, vec4f(h, 0.0, 0.0, 0.0));
        textureStore(physW, p, vec4f(wet, phys.y * (hOld / h), finish, (filmHiding * hOld + hide * dh) / h));
        st.f = 0.0;
      } else if (dry) {
        // A trace laid at half-float resolution would only add a grey rim.
        st.f = 0.0;
      }
    }
    textureStore(dstTex, p, wash_pack(st));
    if (!dry || st.f > 0.0) {
      atomicMin(&wb[0], p.x);
      atomicMin(&wb[1], p.y);
      atomicMin(&wb[2], -p.x);
      atomicMin(&wb[3], -p.y);
    }
  }

  workgroupBarrier();
  if (li < 4u) {
    let v = atomicLoad(&wb[li]);
    if (v < FAR) { atomicMin(&bounds[li], v); }
  }
}
