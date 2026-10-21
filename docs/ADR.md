# Architecture Decision Records

Tags: **[ESTABLISHED]** a published, widely used technique · **[APPROXIMATION]** a deliberate simplification we know the limits of · **[EXPERIMENTAL]** our own approach, not yet validated on hardware.

Status values: _Accepted_ (implemented in 0.1.0), _Proposed_ (planned, not built).

---

## ADR-001 — PWA first, engine independent of the UI, explicit GPU boundary

**Context.** The product is an iPhone/iPad oil painting app whose long-term form is native (Metal). Iteration happens from a phone and a cloud session; nothing here can run Xcode. Safari 26 ships WebGPU with compute shaders, which makes a browser-hosted physical simulator viable.

**Decision.** Ship an installable PWA (Vite + React + TypeScript + WebGPU). The painting core lives in `packages/engine` and must not depend on React or the app (enforced by ESLint). All GPU access goes through `packages/engine/src/gpu/Backend.ts` — a thin, WebGPU-shaped interface (resources, explicit bind layouts declared in TypeScript, a command recorder, readback, device-loss). The only implementation today is `gpu/webgpu/WebGpuBackend.ts`.

Shaders are authored in WGSL only. WGSL does **not** compile to Metal automatically; the port plan is offline translation with naga (WGSL → MSL) plus hand fixes, registered per shader name in `gpu/ShaderCatalog.ts`. `packages/tools/validate-shaders.mjs` already emits MSL for every shader variant so portability regressions surface in CI.

**Status.** Accepted.

**Consequences.** The Metal version is a controlled migration of the backend and the shader catalog, not a rewrite of the model, the document or the pipeline logic. Cost: a small amount of wrapper code; no shader reflection (layouts are duplicated in TS by design).

---

## ADR-002 — A 2.5D canvas: physically meaningful per-pixel state

**Context.** A stamp-based brush with a texture overlay cannot produce grooves, accumulation, pickup or depletion; those need a surface with thickness and a paint film with state.

**Decision.** Canvas state is a set of full-size textures (`canvas/CanvasState.ts`):

| Texture     | Format      | Content                                                            |
| ----------- | ----------- | ------------------------------------------------------------------ |
| `paint`     | rgba16float | linear reflectance RGB of the film, A = coverage (0 = bare canvas) |
| `height`    | r32float    | paint thickness in µm                                              |
| `phys`      | rgba16float | wetness, viscosity, roughness, age                                 |
| `substrate` | rgba8unorm  | weave relief, absorbency, fibre noise (static, seeded)             |
| `shade`     | rgba16float | normal.xy, ambient occlusion (derived, rebuilt on dirty regions)   |

Only formats that are storage-writable in **core** WebGPU are written by compute (`rgba16float`, `r32float`, `rgba8unorm`). `r16float`/`rg16float` are not core storage formats and are avoided; no `read_write` storage textures are used. Height is 32-bit float to avoid banding in derived normals. **[ESTABLISHED]** (height-field paint, cf. IMPaSTo).

**Status.** Accepted.

**Consequences.** ≈134 MB at 2048² for state + substrate + shade. Everything is f32 arithmetic in shaders; `shader-f16` is detected but unused.

---

## ADR-003 — Working-window snapshots instead of full-size ping-pong

**Context.** Storage textures cannot be read and written in the same pass; stencil passes need a read copy. Duplicating 134 MB is unaffordable on an iPhone.

**Decision.** A ≤1024² window (`winPaint`, `winHeight`, `winPhys`, ≈20 MB) receives a `copyTextureToTexture` snapshot of just the region a pass is about to modify; the pass reads the window and writes the main textures. Each batch is limited to 32 substeps so its bounding box always fits. Drying runs over window-sized chunks. **[ESTABLISHED]** (dirty-region simulation) / **[EXPERIMENTAL]** (the exact snapshot cadence).

**Status.** Accepted.

**Consequences.** Three small texture copies per stencil pass instead of 100+ MB of extra memory. Undo snapshots use a separate atlas (ADR-010), ≈80 MB for 1024 tiles.

---

## ADR-004 — Bristle dynamics on the CPU, paint transport on the GPU

**Context.** We want a brush that is a set of interacting fibres, deterministic and testable, and we want to bin contacts spatially before the per-pixel pass.

**Decision.** `brush/BristleModel.ts` integrates each bristle tip as a damped spring attached to a rigid ferrule that follows the pen: stiffness/damping per bristle, extra drag while in contact, splay under pressure, tilt loading one side, a 180°-symmetric lagged orientation when the stylus has no azimuth. ≈150 bristles × ≤96 substeps per frame is trivial on the CPU and gives the CPU every contact position, radius, force and velocity. **[ESTABLISHED]** (Baxter & Lin 2004; Chu & Tai 2002). Contact is computed against a **flat** canvas — the painted relief does not yet push bristles. **[APPROXIMATION]**

Paint on the bristle (pigment, load, wetness) lives on the GPU in `bristle_load.wgsl`, one thread per bristle, sequential over that bristle's substeps: it samples the canvas under the tip, picks up wet paint, mixes it into the carried pigment and decides the deposit mass. `stepLoad` in `BristleModel.ts` is the CPU twin, unit tested.

**Status.** Accepted.

**Consequences.** Bristle geometry is bit-reproducible and testable without a GPU. Canvas height influences nothing on the CPU side yet (see roadmap: height-aware contact).

---

## ADR-005 — Per-pixel deterministic gather with a cell grid, no atomics

**Context.** Scattering splats with atomics is order-dependent and non-deterministic across runs.

**Decision.** For every batch the CPU builds a 16 px cell grid over the batch rect, inserting each splat (radius × 1.6) into every cell it overlaps (`stroke/Pipeline.ts`). `deposit.wgsl` and `displace.wgsl` iterate, per pixel, only the splats listed for the pixel's cell, in list order. **[ESTABLISHED]** (tile/cell binning) · **[EXPERIMENTAL]** (our kernel choices).

Deposit per pixel: contact kernel `(1 − t)²` normalised to the disc (∫ = πr²/3); coverage `1 − (1−cov)·exp(−dep/kCov)`; incoming pigment mixes only with the wet part of the existing film (`mixDepth = h·wet·cov`); wetness mass-averaged; gesso absorbs medium from the first thin layer. **[APPROXIMATION]** (single colour layer per pixel: a thin deposit over dry paint sets the pixel colour to the new paint — which happens to read as dry-brush streaks).

**Status.** Accepted.

**Consequences.** Same device → bit-identical results; cost is bounded by splats per cell (worst case a few hundred iterations per pixel). Adaptive quality lowers substep density / bristle count first.

---

## ADR-006 — Dirty brush and depletion

**Decision.** Pickup = `pickupRate · force · ds · (height · wetness)`, limited by the bristle's free capacity and half the local film; the picked-up paint is mixed into the bristle's pigment by mass. Deposit = `load · depositRate · force · ds`, i.e. proportional to what is left, so a brush never stops abruptly: it thins, skips and finally only scuffs. Pickup mass is removed from the canvas in the deposit pass. **[APPROXIMATION]** (no fluid model; constants tuned, not measured).

**Status.** Accepted.

---

## ADR-007 — Grooves: a zero-integral kernel

**Decision.** Each contacting bristle presses into wet paint with `groove_kernel(t) = (1−t)²·(1−4t)` — positive at the centre, negative at the rim, integral zero over the disc — scaled by `groove · force · wetness · min(h, grooveCap)`. Paint is moved to the rim, not deleted. **[EXPERIMENTAL]** Clamping `h ≥ 0` after overlapping grooves breaks exact conservation.

**Status.** Accepted.

---

## ADR-008 — Wet paint interaction: displacement, mixing, drying

**Decision.**

- `displace.wgsl`: per pixel, the contact-weighted bristle velocity defines a displacement (≤3 px/frame) scaled by the mobile fraction `wet·(1−viscosity)`; the mobile part of the film is back-traced one step (semi-Lagrangian, bilinear from the window snapshot) and recombined with the static part, pigment mixed by mass. **[APPROXIMATION]** (IMPaSTo-style height-field advection, one iteration).
- `mixwet.wgsl`: 4-neighbour pigment diffusion gated by `min(wet_i, wet_j)·cov_j·mixGain`; levelling of very wet ridges via a Laplacian scaled by mobility. **[APPROXIMATION]**
- `dry.wgsl`: `wet ← wet·exp(−dt/τ)`, `τ = wetTau·(0.5 + h/80 µm)`; viscosity `mix(0.92, 0.28, wet)`; roughness drifts towards the dry film value. Driven by **document time**, not wall time. **[APPROXIMATION]** (real oils dry over days; τ is a studio setting).

**Status.** Accepted.

---

## ADR-009 — Pigment mixing behind a replaceable interface

**Decision.** `pigment/PigmentModel.ts` defines `mix(a, wa, b, wb)` plus an equivalent WGSL fragment that is prepended to every shader that calls `pig_mix`. Two models ship:

- `km-lite`: reflectance → K/S = (1−R)²/2R per RGB band, concentration-weighted sum (Duncan's law), back to R. **[ESTABLISHED]** core (Kubelka–Munk; Curtis et al. 1997; Baxter et al. 2004) · **[APPROXIMATION]** three bands instead of a spectrum, unit scattering for all pigments, no thickness term.
- `rgb-lite`: linear averaging. Not physical; kept only for A/B in the Lab.

Per-bristle starting pigment is jittered between the two loaded pigments so two colours on one brush mix on the canvas, not in the tube.

**Status.** Accepted. A two-plane K and S model per pigment is _Proposed_; it drops in without pipeline changes.

---

## ADR-010 — Rendering: shade buffer + physically based studio light

**Decision.** `shade.wgsl` runs on dirty regions (+8 px halo): Sobel normal from total height (paint + weave relief attenuated by burial), horizon-based AO (8 directions × 3 steps). `render.wgsl` draws a fullscreen triangle through the inverse view transform: Lambert + GGX (Schlick Fresnel, Smith-ish G) for a key light and a fill light, relief-occluded ambient, roughness lerped towards 0.07 by wetness, oil-medium F0, linen albedo with fibre micro-variation, ACES tonemap, manual sRGB. **[ESTABLISHED]**

The lamp is fixed to the **studio**, not the canvas: its direction counter-rotates with the view so rotating the canvas under the lamp changes the raking light exactly as it would on a table.

**Status.** Accepted. Minification uses a single bilinear tap (aliasing when zoomed out) — _Proposed_: supersampling or mips.

---

## ADR-011 — Undo/redo as exact GPU tile snapshots

**Context.** Replaying strokes to undo is deterministic but a stroke over wet paint depends on the drying clock and on everything before it; replay cost grows with history.

**Decision.** `doc/TileHistory.ts` keeps an atlas (paint/height/phys) of 64×64 tiles. The first time a stroke touches a tile the tile is copied in (_pre_); at stroke end every touched tile is copied again (_post_). Undo/redo are texture copies. A slot budget (default 1024 tiles ≈ 80 MB) evicts the oldest records; a stroke whose snapshots overflow the budget invalidates the history rather than restore a wrong state. Stroke input history remains in the document, so replay-based reconstruction stays possible later. **[ESTABLISHED]**

**Status.** Accepted.

---

## ADR-012 — Persistence in IndexedDB; OPFS deferred

**Decision.** `doc/Persistence.ts` stores the document (metadata + full stroke history) and the **latest** snapshot of every painted tile, three planes concatenated and deflated with `CompressionStream`. Tiles are written after each stroke, after undo/redo and when the page is hidden. Reopening restores tiles directly (no replay) and rebuilds the shade buffer. **[ESTABLISHED]** OPFS with sync access handles is _Proposed_ for larger documents.

**Status.** Accepted.

---

## ADR-013 — Input policy

**Decision.** (`packages/app/src/input/PointerCapture.ts`) A pen always paints (pressure, tilt, `azimuthAngle`/`altitudeAngle` when reported, coalesced events). Mouse paints with a fixed pressure. One finger paints until a pen has been seen on the device, then navigates (user-overridable). Two fingers always pan/zoom/rotate about their midpoint. `touch-action: none`, `overscroll-behavior: none`, selection and callouts disabled on the surface. Raw samples go through `stroke/StrokeScheduler.ts`, which resamples to fixed 0.75 px substeps independent of frame timing. **[ESTABLISHED]** No predicted-event ghost ribbon yet (_Proposed_).

**Status.** Accepted.

---

## ADR-014 — Testing without a GPU in CI

**Context.** The cloud container's Chromium exposes no WebGPU adapter (verified with several SwiftShader/Vulkan flag sets).

**Decision.** The CPU model is the specification: `BristleModel.ts` (dynamics, `stepLoad`), `PigmentModel.ts`, `StrokeScheduler.ts`, the schema and the view maths are unit tested in Vitest. Every WGSL variant (pigment-mixing shaders × both pigment models) is parsed, validated and translated to MSL by naga in CI. Playwright runs the PWA shell (manifest, service worker, icons, gesture suppression, compatibility screen) on desktop, iPhone and iPad viewports without a GPU. GPU specs (`tests/e2e/studio.gpu.spec.ts`) and the benchmark (`tests/e2e/bench.spec.ts`) run locally with `LINSEED_GPU=1` on Chrome. **[ESTABLISHED]**

**Status.** Accepted.

**Consequences.** Visual correctness is unverified until someone runs the GPU suite; this is stated in the README.

---

## ADR-015 — Determinism guarantees

**Decision.** Substep resampling is input-only; bristle layout and jitter are seeded per stroke (`hash(docId) ^ undoCursor`); GPU passes use ordered gathers and no atomics; drying advances on document time. On the **same device** a stroke replays bit-identically. Across devices (different GPUs, FMA contraction, f16 storage rounding) results agree only within tolerance — which is why persistence and undo carry pixels, not just strokes. **[EXPERIMENTAL]** until verified on real hardware.

**Status.** Accepted.

## ADR-016 — A CPU twin of the GPU pipeline is the executable specification

**Context.** The build environment has no WebGPU adapter and the deployed site is unreachable from it, yet physics decisions need to be _seen_, not reasoned about.
**Decision.** `packages/engine/src/reference/CpuPipeline.ts` re-implements every pass (substrate, bristle transport, deposit, displace, mixwet, dry, shade, render) in TypeScript with the same formulas as the WGSL. `tests/visual` paints fixed scenarios (two-pigment milestone stroke, wet-on-wet, wet-on-dry, depletion, raking light) and writes PNGs; coarse physical assertions guard regressions. Every physics change lands in the shader and the twin together. [ESTABLISHED practice: reference implementation + golden renders]
**Consequences.** Visual iteration without hardware; later, pixel-level WGSL↔TS parity checks on a real GPU. Cost: two implementations to keep in sync (the twin is ~700 lines).

## ADR-017 — Two-compartment bristle: reservoir and tip film

**Context.** With a single paint mass per bristle, picking up wet paint diluted into the whole reservoir (thousands of µm·px²), so a white brush crossing wet red never got dirty.
**Decision.** Each bristle carries a reservoir of clean paint and a tip film (8 % of capacity) that is what touches the canvas. The tip deposits (`depositRate` per px), picks up wet paint, and is refilled from the reservoir at 25 % of its deficit per px. A sparse tip lifts (scrapes) up to 3× more. Capacity scales with brush size (235 µm·px² per px per bristle ≈ 22 µL for a 5 mm brush). [APPROXIMATION of the real distribution of paint along the hair]
**Consequences.** Fast, visible contamination that cleans up as the reservoir refills; depletion over a few hundred px; mass conserved (unit tested).

## ADR-018 — Optical thickness: Kubelka–Munk layers with per-pigment hiding power

**Context.** Coverage alone made a 2 µm glaze over dry paint as opaque as 100 µm, and titanium white as transparent as alizarin.
**Decision.** Each deposit is composited as a KM layer of finite optical thickness over the backing (ground where bare, existing paint otherwise): `pig_layer(rb, pig, t)` with the hyperbolic single-constant solution. Optical thickness = (deposit + stirred wet layer) × hiding / scatterLen (18 µm). Hiding power is a palette property (titanium white 2.6 … alizarin 0.35), carried by the tip and reservoir and stored per pixel in `phys.w` (which replaced the unused `age`). Coverage (`paint.a`, kCov 4 µm) is now purely spatial. [ESTABLISHED: KM two-flux theory; APPROXIMATION: unit scattering scaled by a scalar hiding factor on RGB bands]
**Consequences.** Glazes, scumbles and opaque passes behave differently at no extra bandwidth; the `rgb-lite` A/B model implements the same interface with a lerp.

## ADR-019 — Contact kernel, stray hairs and the dry-brush gate

**Decision.** The bristle contact kernel is a soft top-hat (1 − t²) so neighbouring hairs overlap into a continuous film; 8 % of hairs are strays (offset outwards, slightly short) and hair radius varies ±20 % so edges are ragged. Deposit is gated by the surface's high points when the tip film is nearly empty: `gate = smoothstep(thr ± 0.15, surfaceTop)` with `thr = 1.1 − 1.3·fill`, where `surfaceTop` is the weave relief on thin paint and a flat 0.5 where thick paint has buried it. Transfer is rate-dependent: travel is scaled by `0.55 + 0.45 / (1 + speed/1200 px/s)`. [APPROXIMATION; the gate is a cheap stand-in for height-aware bristle contact]
**Consequences.** Dry brushing emerges from an empty tip rather than from a separate brush; stroke endings break into filaments.

## ADR-020 — Micro-shadows from the key light in the render pass

**Decision.** The renderer marches four 1.5 px steps towards the key light over the height field and attenuates the key light where a ridge rises above the light's elevation (`1 − clamp(2.5·(rise − tan el), 0, 0.85)`). Ambient occlusion stays in the dirty-region shade pass; this term depends on the light direction and so belongs with the view. [ESTABLISHED: horizon-based shadowing]
**Consequences.** Four unfiltered height reads per fragment; ridges read correctly under raking light.

## ADR-021 — The real engine runs headless in CI (SwiftShader, offscreen frame)

**Context.** Chromium exposes a WebGPU adapter on software (SwiftShader) when launched with `--enable-unsafe-webgpu` on a secure origin, but a canvas swapchain without a compositor loses the device. The build container and GitHub runners have no GPU.
**Decision.** `?headless=1` puts the engine in offscreen mode: frames are rendered into an `rgba8unorm` texture (`Engine.readFrame()` reads it back) and the swapchain is never configured. `window.__linseed` exposes paint/scene/readFrame/exportPixels/diagnostics hooks. The Playwright project `gpu-swiftshader` runs the real shaders through Tint (the same compiler as Chrome): zero shader/validation errors at boot, mouse/touch/pen/gesture input through synthetic pointer events, undo/redo on read-back frames, all eight brushes, and a GPU-vs-CPU-twin parity check (mean difference < 6 %, measured 0.77 %). [ESTABLISHED: software rasteriser in CI]
**Consequences.** Every push proves the engine still boots and paints on a real WebGPU implementation. SwiftShader timings are CPU timings: never read them as device performance.

## ADR-022 — Eight brushes from one material system

**Decision.** `presets.ts` declares eight brushes that differ only in geometry (`shape`: flat, bright, filbert, round, fan, knife; counts, lengths, stiffness, splay) and transport constants (capacity, deposit, pickup, groove). `makeLayout` builds the hair layout per shape: a jittered grid (flat/bright/filbert, with filbert corner fall-off), a golden-angle disc converging to a point (round), clumps along an arc (fan) and a single rigid, jitter-free edge (knife). No brush is a stamp or a texture. Each brush has a reference render in `tests/visual` and a GPU test. [APPROXIMATION: the knife is modelled as 96 rigid "hairs" with a 2.5 px blade contact]
