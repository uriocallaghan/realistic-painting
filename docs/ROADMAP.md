# Roadmap

Legend: ✅ done · 🟡 partial · ⬜ todo. "Done" means implemented and passing the checks that can run without a GPU; nothing is visually verified until `docs/DEVICE-TESTING.md` has been followed on real hardware.

## Phase 1 — Canvas & Foundation

- ✅ Installable PWA (manifest, service worker, icons, standalone display, safe areas)
- ✅ Responsive studio chrome for iPad (floating dock, contextual inspector) and iPhone (bottom sheet, thumb controls)
- ✅ Pan / zoom / rotate with two fingers; two-finger tap undo, three-finger tap redo; wheel + shift-wheel on desktop; fit-to-screen
- ✅ Apple Pencil input: pressure, tilt, azimuth/altitude, coalesced events; finger policy
- ✅ Document system: versioned schema, stroke history, autosave, reopen last painting, painting list
- ✅ Compatibility screen when WebGPU is unavailable
- 🟡 Resize / orientation preserves artwork and viewport (centre kept; zoom not refitted)
- ✅ Document management UI (rename, delete, canvas size and substrate choice on creation)

## Phase 2 — Physical Oil Engine

- ✅ 2.5D canvas state (paint, height µm, wetness/viscosity/roughness/age, substrate, shade)
- ✅ Seeded procedural substrate with four presets
- ✅ CPU bristle dynamics (spring–damper, splay, tilt, drag) — deterministic, unit tested
- ✅ GPU paint transport per bristle: reservoir + tip film, pickup, dirty brush, scraping, depletion, rate-dependent transfer
- ✅ Deterministic per-pixel deposit with coverage, wet mixing, zero-integral grooves
- ✅ One brush: Hog Bristle Flat
- ⬜ Height-aware bristle contact (relief pushes bristles)
- ✅ Per-pigment hiding power (glazing vs. opaque); ⬜ per-pigment viscosity / body

## Phase 3 — Paint Interaction

- ✅ Wet displacement (semi-Lagrangian push of the mobile film)
- ✅ Wet-on-wet diffusion and levelling, gated by wetness
- ✅ Drying on document time with thickness-dependent τ
- ✅ Two pigments on one brush, mixed per bristle, not in the tube
- 🟡 Palette knife behaviour (spread, accumulate, scrape) — preset declared, physics not specialised
- ⬜ Solvent / medium tools (thin, lift)

## Phase 4 — Photorealistic Renderer

- ✅ Height-derived normals with weave burial
- ✅ Horizon-based ambient occlusion on dirty regions
- ✅ GGX specular + Lambert, key + fill + occluded ambient, wet/dry roughness, oil F0
- ✅ Canvas microtexture, ACES tonemap, sRGB output
- ✅ Rotatable studio light (fixed to the studio, counter-rotates with the view)
- ✅ Debug views: height, pigment, wetness, normals
- ✅ Key-light micro-shadows · ⬜ environment lighting
- ⬜ Progressive higher-quality AO when idle
- ⬜ Minification quality when zoomed out (supersampling or mip chain)

## Phase 5 — Optimization & Native Readiness

- ✅ Per-pass GPU timestamps (where `timestamp-query` exists), CPU frame time, memory estimate in the Lab
- ✅ Scripted test stroke shared by Lab, GPU spec and benchmark
- ✅ CPU twin of the pipeline with reference renders (`tests/visual`)
- ✅ naga validation + MSL translation of every shader variant in CI
- ✅ Exact tile-snapshot undo/redo with a memory budget
- ✅ IndexedDB persistence with deflated tiles
- 🟡 Benchmark harness (`npm run bench`) — exists, no results from real hardware yet
- ⬜ Adaptive quality (substeps, bristles) under frame-budget pressure
- ✅ In-session recovery from `device.lost` (new device, resources rebuilt, restored from IndexedDB)
- ⬜ MSL shader catalog and Metal backend

## Deferred

- Filbert, Palette Knife and Dry Brush presets exist in `brush/presets.ts` but are `planned`: the UI only offers Hog Bristle Flat until the first stroke is right.
- Two-plane Kubelka–Munk (K and S per pigment) behind the existing `PigmentModel` interface.
- Adaptive quality strategy.
- Progressive AO.
- MSL catalog / Metal backend.
- WebAssembly for the CPU bristle model — only if benchmarks show the JS loop is a bottleneck.
- OPFS tile storage.
- Predicted-event ghost ribbon for lower perceived latency.
- Height-aware bristle contact.
- Minification quality when zoomed out.
