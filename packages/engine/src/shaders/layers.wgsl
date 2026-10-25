// The paint layers the renderer and the relief see, bottom to top.
// Included by shade.wgsl and render.wgsl; each binds it as its own uniform.

const MAX_LAYERS: u32 = 8u;

struct LayerStack {
  // x = number of entries
  info: vec4u,
  // array slot of each entry, bottom to top (4 per vector)
  slots: array<vec4u, 2>,
  // weight of each entry: visibility × opacity, 0..1
  weights: array<vec4f, 2>,
};

fn stack_slot(s: LayerStack, i: u32) -> i32 {
  return i32(s.slots[i / 4u][i % 4u]);
}

fn stack_weight(s: LayerStack, i: u32) -> f32 {
  return s.weights[i / 4u][i % 4u];
}
