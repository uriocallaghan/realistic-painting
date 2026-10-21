# Changelog

All notable changes to Linseed are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.4.0] — 2026-10-21

### Added

- **Eight brushes** (Hog Bristle Flat, Hog Bristle Bright, Filbert, Round, Fan, Sable Flat, Palette Knife, Dry Brush) from the same material system, with per-shape hair layouts; brush picker in the dock (cards with glyphs and blurbs), keys 1–8 on desktop.
- **Headless GPU harness**: `?headless=1` renders offscreen; `window.__linseed` test hooks; Playwright project `gpu-swiftshader` runs the real engine on SwiftShader in CI — boot without shader/validation errors, mouse/touch/pen/gesture input, undo/redo, all eight brushes, and GPU-vs-CPU-twin parity (0.77 % mean difference on the milestone stroke).
- **Diagnostics**: adapter, features, limits, shader compilation messages, uncaptured errors and device loss collected in the backend; menu → Diagnostics with Copy; shown automatically on the error screen. The compatibility screen explains Safari's WebGPU feature flag.
- Mouse/trackpad pressure setting (menu, desktop); palm rejection (wide touch contacts ignored, a pencil always wins over a finger stroke).

### Fixed

- `setPointerCapture` failures (synthetic or released pointers) no longer abort a stroke.
- Reference renders moved to `artifacts/reference/` (Playwright wipes `test-results/`).
- Substrate weave: the over/under thread switch is blended smoothly across the troughs instead of jumping at cell borders, so dry contact prints thread crests rather than hard-edged squares.
- Deposit gate: the dry-brush gate band widens with contact radius and with burial, so a wide rigid edge over a flat film no longer drains and refills in lockstep pulses (regular bars on the palette knife).

### Changed

- Pure modules (`PigmentMath`, `render/light`, `stroke/constants`) so the CPU twin loads without shader sources.

## [0.3.0] — 2026-10-21

Physical realism rounds, evaluated on a new CPU twin of the GPU pipeline (reference renders in `artifacts/reference/` from `tests/visual`).

### Added

- `CpuPipeline` reference implementation and five reference scenes (milestone two-pigment stroke, wet-on-wet, wet-on-dry, depletion, raking light).
- Two-compartment bristles (reservoir + tip film): visible brush contamination, scraping by a sparse tip, gradual depletion; mass-conservation tests.
- Kubelka–Munk thickness-dependent layering with per-pigment hiding power (glazes vs. opaque passes); `scatterLen` in the Lab; hiding stored in `phys.w`.
- Dry-brush contact gate on surface tops when the tip runs empty; rate-dependent transfer (fast strokes lay thinner paint).
- Key-light micro-shadows in the renderer; lateral squeeze term in wet displacement (stroke-edge ridges); compression of wet relief under firm contact.
- Lab reference scenes (milestone, wet-on-wet, wet-on-dry, glaze) that mirror `tests/visual`, with document-time advance for the dry-before steps; glaze reference render.
- Stray hairs and per-hair radius variation; bimodal two-pigment loading (colour ribbons).

### Changed

- Bristle capacity scales with brush size; length jitter 3 %; soft top-hat contact kernel; grooves 0.14 per splat (cap 120 µm); wet diffusion 0.15; lighting toned down.
- Coverage (`kCov`) is spatial only (4 µm); opacity is optical (18 µm scattering length × hiding).

## [0.2.0] — 2026-10-21

Ten review-and-fix rounds over the engine and the app, still without a GPU in the build environment. Each round was verified with typecheck, lint, naga shader validation, the unit suite and the Playwright shell suite.

### Fixed

- **Paintings could not be reopened**: strokes recorded without a barrel azimuth (mouse, finger, most styluses) store `NaN`, which the schema rejected on load. Found by the new persistence test.
- Tile autosave could overwrite newer tiles with an older readback, or save under the wrong document after "New"/"Open"; autosaves are serialised and bound to the document id.
- Loading a painting while a stroke was in progress painted onto the new canvas without undo snapshots.
- The first substep of every input segment under-reported its travel, making deposit depend on the input sample rate.
- Incremental stroke sync now rewrites from the first differing stroke after undo + new stroke.
- A stroke that never touched the canvas (hover, zero pressure) no longer creates an empty undo step or a document entry.
- Zero pressure could still produce contacts because of bristle length jitter; the longest bristle now touches first and `p = 0` never touches.

### Changed

- **Battery**: idle frames are skipped entirely; drying stops once the last deposit is older than 40·τ.
- **Physics**: after pickup, coverage follows the film (`cov = 1 − exp(−h/kCov)`); incoming paint stirs into a surface layer about its own thickness instead of the whole wet film; groove depth per splat 0.07 (was 0.35, which would trench the film); pickup rate 0.18 (was 0.32); wet displacement is 35 % of travel, capped at 2 px per batch.
- **Bristles**: stiffer springs (ω ≈ 95 rad/s, near-critical damping), lag capped at 25 % of the bristle length, tilt lean reduced so the mark stays under the pen tip, and the first contact deposits a dab before the pen moves.
- **Performance**: closure-free cell binning, scratch buffer reuse, a second batch set per frame when a fast sweep queues more than one frame of substeps, cheaper bristle maths, no backdrop filters over the live canvas.
- Undo atlas is 512 tiles (40 MB) on phones, 1024 (80 MB) elsewhere.
- Persistence is now DB version 2 with an incremental stroke store; corrupted tile rows are skipped; the browser is asked for persistent storage.
- Dock, top bar and sheets are opaque panels (no glassmorphism).

### Added

- Two-finger tap = undo, three-finger tap = redo; brush-size cursor ring under a mouse or hovering pencil.
- New painting sheet (title, 1024/1536/2048 px — 3072 on desktop — and surface preset), rename, delete with confirmation, paintings list always available, keyboard shortcut list on desktop, light reset.
- Automatic recovery after `device.lost`: new device, resources rebuilt, painting restored from local storage.
- Screen wake lock while the studio is open; hourly service-worker update check; iOS "Add to Home Screen" hint; storage usage in About; "storage full" warning.
- Tests: persistence (fake-indexeddb), tile history with a fake GPU backend, scheduler contact details, gesture composition; 39 unit tests in total.

## [0.1.0] — 2026-10-21

First buildable, deployable version. Built and validated in a cloud container without a GPU; not yet observed on real hardware (see `docs/DEVICE-TESTING.md`).

### Added

- **Monorepo** with npm workspaces: `@linseed/schema`, `@linseed/engine`, `@linseed/app`, `@linseed/tools`; strict TypeScript, ESLint 9 (engine forbidden from importing React), Prettier, Vitest, Playwright; GitHub Actions CI; `netlify.toml`.
- **Document schema** (`packages/schema`): versioned painting document with full stroke input history (pressure, tilt, azimuth, timing), brush load state, canvas spec (size, pixel pitch, substrate preset, seed), studio light, undo cursor, document time; zod validation and a migration chain.
- **GPU backend boundary** (`packages/engine/src/gpu/Backend.ts`) with a WebGPU implementation: explicit bind layouts declared in TypeScript, command recorder, per-pass `timestamp-query` timings when available, readback, device-loss callback.
- **Physical canvas state**: paint (rgba16float reflectance + coverage), height (r32float, µm), phys (wetness, viscosity, roughness, age), seeded procedural substrate (plain weave, gesso fill, absorbency; four presets), derived shade buffer (normals + ambient occlusion). Working-window snapshots instead of full-size ping-pong.
- **Brush simulation**: CPU spring–damper bristle model (144 bristles, splay under pressure, tilt loading, drag while in contact, deterministic seeded layout) feeding a GPU pipeline — `bristle_load` (pickup / dirty brush / depletion, sequential per bristle), `deposit` (per-pixel deterministic gather over a cell grid; coverage, wet mixing, zero-integral groove kernel), `displace` (semi-Lagrangian wet paint push), `mixwet` (wetness-gated diffusion and levelling), `dry` (thickness-dependent drying).
- **Pigment mixing** behind a `PigmentModel` interface: `km-lite` (single-constant Kubelka–Munk on RGB) and `rgb-lite` for A/B comparison; identical TypeScript and WGSL implementations; an 11-colour oil palette with tinting strengths.
- **Studio renderer**: height-derived normals, horizon-based AO, GGX specular + Lambert, key light + fill + relief-occluded ambient, roughness that follows wetness, canvas microtexture, ACES tonemap; debug view modes (height, pigment, wetness, normals); 1:1 PNG export.
- **Undo / redo** as exact GPU tile snapshots in an atlas with a slot budget.
- **Persistence**: IndexedDB document store and deflated latest-tile snapshots; autosave after each stroke, on undo/redo and when the page is hidden; reopen the last painting on launch; painting list in the menu.
- **PWA app**: installable manifest, Workbox service worker (`vite-plugin-pwa`), icon set, safe-area aware layout for iPad and iPhone; top bar (undo, redo, fit, export, menu), floating dock (size, load, pigments, clean brush, light), contextual inspector / bottom sheet, draggable studio-light dial, menu (new painting, finger painting toggle, Lab toggle, paintings, about), compatibility screen when WebGPU is absent.
- **Input**: Apple Pencil first (pressure, tilt, azimuth / altitude, coalesced events), mouse, finger policy, two-finger pan / zoom / rotate, wheel zoom and shift-wheel rotate on desktop, keyboard shortcuts (⌘Z, ⇧⌘Z, F, [ ]).
- **Physical Paint Lab** (`?lab=1` or menu): view modes, exposure, fps / CPU frame / GPU pass timings, memory and undo budget, scripted “Paint test stroke”, pixel probe, pigment model switch, pass toggles, material constants sliders.
- **Tooling and tests**: `validate-shaders.mjs` (naga-wasm: all 12 shader variants validate and translate to MSL), 24 unit tests (schema, pigment maths, bristle layout/dynamics/transport, scheduler, rect/tile helpers, view transform), Playwright shell suite for three viewports, GPU spec and benchmark spec for local runs.
- **Docs**: README, ADR, research journal, roadmap, device testing guide.

### Known limitations

- Not yet run on a real GPU or an iOS device; all visual and performance behaviour is unverified.
- One brush (Hog Bristle Flat). Filbert, Palette Knife and Dry Brush are declared but marked `planned`.
- Bristle contact is computed against a flat canvas; the painted relief does not push bristles yet.
- No predicted-event ghost stroke; latency relies on the per-region simulation running inside the frame.
- Minified (zoomed-out) rendering is single-tap bilinear and may alias.
