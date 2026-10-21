# Research Journal

A running log of what was investigated, what was decided and what remains unverified. Newest first.

## 2026-10-21 — Foundation session (cloud, no GPU)

### Benchmark: Rebelle 8 / 8 Pro

Used as a feature benchmark only — no code or assets consulted or copied. What we set out to reproduce and where it landed:

| Rebelle capability                                         | Our equivalent                                          | Status             |
| ---------------------------------------------------------- | ------------------------------------------------------- | ------------------ |
| Bristle brushes (individual fibres)                        | CPU spring–damper bristles, per-bristle GPU paint state | built, unverified  |
| Impasto engine (physical thickness)                        | `height` r32float in µm, deposit/groove/displace passes | built, unverified  |
| Pigment mixing                                             | `km-lite` single-constant Kubelka–Munk                  | built, unit tested |
| RealShader + soft shadows                                  | shade pass (normals + horizon AO) + GGX studio light    | built, unverified  |
| Dirty brush                                                | pickup into per-bristle pigment, mass-weighted          | built, CPU-tested  |
| Paint & Mix (pressure / deposited paint changes behaviour) | deposit ∝ remaining load; wet-gated mixing              | built, unverified  |
| Canvas texture affecting paint                             | seeded weave relief, absorbency, burial by thickness    | built, unverified  |

### Literature consulted (from memory of the papers; citations to re-check)

- Baxter, Wendt, Lin — _IMPaSTo: a realistic, interactive model for paint_ (NPAR 2004): height-field paint, conservation, KM rendering. Our displacement pass is a one-step simplification of its advection.
- Baxter & Lin — _A versatile interactive 3D brush model_ (Pacific Graphics 2004): spring-based bristle dynamics; we use a 2D projection of the same idea.
- Chu & Tai — _An efficient brush model for physically-based 3D painting_ (2002): bristle clusters and contact.
- Curtis, Anderson, Seims, Fleischer, Salesin — _Computer-generated watercolor_ (SIGGRAPH 1997): Kubelka–Munk compositing in a painting system.
- Kubelka–Munk theory and Duncan's law (K/S of a mixture is the concentration-weighted sum): the basis of `km-lite`.
- Horizon-based ambient occlusion (Bavoil, Sainz, Dimitrov 2008) adapted to a height field.

### Parameter choices (tuning data, not measurements)

| Parameter                  | Value               | Reasoning                                                                                                                       |
| -------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `pxPitchUm`                | 150 µm              | 2048 px ≈ 30 cm canvas; a hog hair (~150–200 µm) is about one pixel, so a bristle footprint of 0.75–1.85 px is physically sized |
| bristles (Hog Flat)        | 144                 | enough rows across a 6 px-thick ferrule for overlapping streaks without exceeding the splat buffer at 96 substeps               |
| `capacity`                 | 1500 µm·px²         | at `depositRate` 0.0075 per px at unit force, a loaded bristle has ~11 % left after 300 px: a stroke should visibly deplete     |
| `depositRate`              | 0.0075              | see above; stacked rows give ≈80 µm films at full load (impasto-light)                                                          |
| `pickupRate`               | 0.32                | pickup from a 60 µm wet film is comparable to deposit, so a brush crossing wet paint gets dirty quickly                         |
| `kCov`                     | 18 µm               | a 18 µm film covers 63 %; thin scuffs let the weave show                                                                        |
| `grooveCap`                | 60 µm               | grooves cannot carve deeper than a typical stroke film                                                                          |
| `wetTau`                   | 150 s               | real oils stay workable for hours/days; a studio setting so a session can show wet-into-wet and drying within minutes           |
| substrate relief           | 22 / 40 / 65 / 5 µm | fine linen / medium linen / coarse cotton / smooth panel                                                                        |
| substep spacing            | 0.75 px             | below the smallest bristle radius so deposits are continuous                                                                    |
| substeps per batch / frame | 32 / 96             | a batch's bbox always fits the 1024² window; 96 covers ~72 px of travel per frame at 60 fps                                     |
| cell size                  | 16 px               | ≥ 2 × max splat radius × 1.6 so a pixel only checks its own cell                                                                |

### Explicitly NOT validated

- **None of the visual output has been seen on a real GPU in this session.** The container's Chromium has no WebGPU adapter (checked with default Playwright launch and with `--enable-unsafe-webgpu --use-angle=swiftshader --use-vulkan=swiftshader --enable-features=Vulkan`, both headless modes). Shaders are only known to be _valid_ (naga) and _portable_ (MSL translation succeeds).
- No fps, latency or memory numbers exist. The targets in the roadmap are targets.
- The groove kernel, the single-layer colour approximation and the displacement gain were chosen analytically; they may need retuning after the first look.
- iOS Safari specifics (rgba16float storage writes, workgroup limits, memory pressure, `timestamp-query` absence) are handled defensively but not exercised.

### Bugs the CPU-reference tests caught today

Evidence that "the CPU model is the spec" pays for itself before any GPU is involved:

1. `invertView` had the rotation transposed (`b`/`c` signs swapped) — every pen sample would have landed in the wrong place at any rotation. Caught by the round-trip test.
2. `StrokeScheduler` emitted the first sample twice (initial substep + `d = 0` in the first segment). Caught by the fixed-spacing count test.
3. `BrushSimulator` produced contacts at zero pressure because positive length jitter made bristles "longer than the canvas distance". Fixed by measuring contact from the longest bristle and requiring `p > 0`. Caught by the lifted-brush test.

### Open questions / next experiments

- **Height-aware contact**: feed a low-resolution height readback (or run contact on the GPU) so thick paint lifts the ferrule and side bristles catch ridges.
- **Predicted events**: draw a ghost ribbon from `getPredictedEvents` that never enters the document; measure perceived latency on iPad.
- **Two-plane K/S**: per-pigment absorption and scattering (and a thickness term) once we have reference swatches; `PigmentModel` is ready for it.
- **OPFS** for tile blobs on large documents; measure IndexedDB write latency on iOS first.
- **Adaptive quality**: drop substep density and bristle count when the frame budget is exceeded; never touch document resolution.
- **A/B the deposit colour model**: single-layer colour vs. a thin "top layer" plane — compare on a dry-brush stroke over dry paint.
- **Determinism across devices**: replay the scripted stroke on two GPUs and measure the height/paint difference.

### Addendum — independent code review (same day)

A second, independent read of the GPU code (bind layouts, buffer layouts, copy alignment, queue ordering, coordinate systems) found no WebGPU validation-level defect, and three logic defects that were fixed before the first push to `main`:

- Tile autosave could write an older readback over a newer one (and under the wrong document id after "New"/"Open"). Autosaves are now serialised through a promise chain and capture the document id before the first `await`.
- `loadDocument` did not end an active stroke, so touching the canvas while a painting was loading could paint onto the new canvas without undo snapshots. It now ends the stroke and waits for pending autosaves.
- The first substep of every input segment reported `ds = carry` instead of `spacing`, under-depositing at sample boundaries and making the result depend on the input rate. Fixed in `StrokeScheduler`.

Known, deliberately left: after undo-slot eviction `canUndo` turns false before the stroke counter reaches zero (cosmetic); `phys.w` (age) is unused and would lose f16 precision after ~2000 s of document time.

## 2026-10-21 (later) — ten review rounds

Ten passes over the code, one area each (engine lifecycle, shader physics, bristle model, input, UI, platform, persistence, performance, tests, closure), still without a GPU. Each pass was required to produce concrete fixes and to pass the full check before commit. The most important findings:

- **Release blocker found by a test, not by reading**: `NaN` azimuth rejected by zod on reload. Nobody would have reopened a painting painted with a mouse or a finger. Lesson repeated: the persistence round-trip tests pay for themselves immediately.
- **Physics constants were off by about 5×** where several splats overlap per bristle pass (groove depth, pickup). The per-splat vs per-pass distinction is now documented in `presets.ts`. These remain estimates until the stroke is seen on hardware.
- **The mixing depth question**: mixing the incoming paint with the whole wet film made a blue stroke over thick wet yellow come out yellow. Stirring into a layer about as thick as the deposit is closer to what a brush does; this is an approximation to be judged visually.
- **Battery**: a painting app must not render idle frames. The engine now skips them; the Lab's fps therefore reads low when nothing moves, by design.
- Open experiments, unchanged: height-aware contact, predicted-event ghost ribbon, two-plane K/S, OPFS, adaptive quality under frame pressure.

## 2026-10-21 (evening) — seeing the stroke: physics rounds on the CPU twin

The deployed site and WebGPU are both unreachable from the build container, so the engine got a CPU twin and five reference scenes. The first render was humbling: the milestone stroke was **almost invisible** (8 µm max, ~40 % of bristles touching). Everything below came from looking at images, changing one thing, and looking again.

| Round | What the image showed                                            | Change                                                                         | Verified by                                |
| ----- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------ |
| 1     | Faint hair lines, no film                                        | Capacity per bristle scaled with size (×4.7 at 34 px); length jitter 8 % → 3 % | height stats, `milestone-*.png`            |
| 2     | Separate hairs, white gaps; white brush crossing red stays white | Soft top-hat kernel; reservoir+tip bristle model                               | `wet-on-wet-rendered.png`, transport tests |
| 3     | Uniform tube-green, no ribbons; too bright                       | Bimodal per-bristle pigment ratio; refill 0.25, deposit 0.1; key 1.7           | `milestone-pigment.png`                    |
| 4     | Thin layers instantly opaque; titanium white as weak as a glaze  | KM layer compositing with per-pigment hiding (`phys.w`)                        | glazing tests, `wet-on-dry-rendered.png`   |
| 5     | Flat normals, ruler-straight edges                               | Grooves 0.14/cap 120; stray hairs; hair radius ±20 %                           | `milestone-normals.png`                    |
| 6     | Stroke tail fades evenly, not broken                             | Dry-brush gate on surface tops; speed-dependent transfer                       | `depletion-rendered.png`                   |
| 7     | Relief hard to read under raking light                           | Key-light micro-shadows; scraping pickup; lateral squeeze                      | `raking-rendered.png`                      |

Still unverified on a GPU: all of it. The twin uses doubles, the shaders f32/f16; expect small drifts, not different behaviour. Open: the lateral squeeze ridge is barely visible at 150 µm/px and needs a hardware look; wet dragging of underlying paint is mostly carried by pickup+redeposit rather than bulk displacement.
