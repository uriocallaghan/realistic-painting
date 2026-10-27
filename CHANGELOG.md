# Changelog

All notable changes to Linseed are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- **Media meet media.** Every film now records what binds it (`phys.y`, which held a viscosity that was only ever a function of wetness): loose dust (graphite, charcoal), drying oil or wax (oil pastel, crayon), mixed by mass where media meet (`stroke/media.ts`, mirrored in `common.wgsl`). Tools gain a `binder` and a `hardness`, and every tool meets the film that was there before its stroke, whatever made it:
  - A **hard point carves a soft film**: a 2H lead incises wet oil and scratches through a pastel layer (sgraffito), pushing it to the rims of its line; heights and normals show the groove. Dry, set oil is left whole.
  - A **dry stick sinks into a soft film** instead of skipping the weave, and **skids on a slippery one**: graphite hardly marks wax or wet oil; wax slides on loose graphite and on wax once the tooth is full.
  - **Oil dissolves pastel**: paint laid over an oil-pastel layer stirs its wax in; **wet paint takes up loose charcoal** (white dragged over it turns grey) and a brush or rag smudges dust within the mark.
  - **Wax never hardens**: a pastel layer keeps its softness for good (it still smears and scratches days later); oil dries as before. Pressed tools level soft wax too, and a hard waxy point burnishes it.
  - **Wax resist**: wet ink brushes lay little liquid on wax or an oil film, the water runs off into the open paper and gathers at the edge, and on wax it pulls into droplets that dry as broken dots.
  - Paintings saved before this read every film as oil (`physY` marks the new tiles). Pure oil painting is unchanged.
- **Chinese ink (水墨) that soaks into the paper.** The Ink collection is now six Chinese brushes: Orchid & Bamboo, Goat-hair, Leaf-vein, Mountain-horse, a Paibi wash brush and a Water brush. They lay ink and water instead of a film, and a new wash simulation (`stroke/wash.ts`, `ink_deposit` / `wash_step` / `wash_lay` passes, mirrored in the CPU twin) runs for a few seconds after each stroke: capillary flow along the paper fibres with surface tension at the front, glue that keeps dense ink from spreading, evaporation that is faster at the rim, fibres that catch the ink as it passes (feathered halos, 墨晕), granulating mineral colours, and ink that is permanent once dry. An "Ink or water" slider on the rail sets the tone (the five tones, jiao to qing), and every brush is loaded darker at the tip than in the belly. Wet paper looks darker, puddles shine. New grounds: raw and sized **xuan paper** (handmade fibre mat), and a **Sumi** palette of soot inks and traditional Chinese colours. The undo record of an ink stroke stays open while its ink still runs.
- **Three new tool collections: Pencils, Oil pastel and Ink.** The tool box has capsules along its top (Oil · Pencils · Oil pastel · Ink) that switch between cases; a dot marks the case holding the tool in hand, and a tool from another case starts at its own default size. Every new tool has its own radiograph (`packages/tools/make-tool-art.mjs`).
  - **Pencils**: 2H, HB, 6B, charcoal pencil, colour pencil and a woodless graphite stick. Solid points that never run dry or smear, with graphite sheen or charcoal/wax matte.
  - **Oil pastel**: oil pastel, soft oil pastel, pastel on its side, wax crayon, oil bar, and a rubber colour shaper that smudges without adding colour. Waxy bodies that crumble at the edges and stay workable.
  - **Ink**: Chinese ink brushes (see below).
  - New material terms in the engine, mirrored in the CPU twin: `tooth` (a dry medium rubs off only on the peaks of the ground plus its own fine grain, and pressure pushes it into the valleys; below zero a fluid floods them), `hidingGain` (ink covers and hides in a few µm), `wetness` per tool, `solid` sticks, and `nibAngle`.

- **Touch and phone pass.** Gestures rebuilt around how a hand actually lands:
  - A finger stroke waits a few milliseconds (unless it moves) to see whether a second finger joins, so landing two fingers never leaves a stray dab, and two-finger tap undoes the stroke you meant, not that dab. A tap with a panel open only dismisses it.
  - Pinch / pan / rotate eases in after the tap dead zone (no jump), a pinch no longer tilts an upright canvas (rotation sticks to quarter turns), a flick glides with inertia, and the canvas is eased back if it is pushed out of reach.
  - The pencil wins over fingers: touches while it is down are palms, and a finger or palm can no longer cut its stroke short. Wide contacts, stray touches and touches lost to an app switch are ignored or cleared.
  - **Zoom pill** under the top bar (zoom %, rotation) when the view is not fitted; tap to glide back to Fit. Two-/three-finger taps show "Undo" / "Redo".
  - **Bottom sheets** drag down to dismiss; holding a slider, the lamp or a colour pad makes the sheet see-through so the painting can be judged underneath.
  - First-run **gesture cheat sheet** on touch devices, reopened from Menu → Gestures.
  - Phone layout: full-size dock with 44 px colour targets, taller sliders, dynamic-viewport sheet heights, 16 px inputs (no iOS focus zoom), landscape sliders that fit between the bars.

- **Scanned canvas textures**: raw linen, fine linen, heavy canvas, burlap and oil paper, sampled from real photogrammetry height maps (CC0, Poly Haven and ambientCG) baked into tileable relief maps by `packages/tools/make-canvas-textures.mjs`. The substrate pass samples them (bilinear, wrapping, offset per painting) under the same gesso fill, absorbency and imperfections as the generated grounds; the picker shows a lit crop of each, tinted with the primer colour. The maps (~1 MB each) are fetched when a painting uses one and cached by the service worker, not precached. The CPU twin samples the same maps.

### Changed

- **Ink is fast, saturated and works on any ground.** The wash is rebuilt for speed: one fused `wash_step` pass (flow, evaporation and fixation, with a 16×16 tile and its ring in workgroup memory) ping-pongs between two full-size `rgba32uint` state textures (water, ink, caught ink and the packed ink colour in one texel), and caught ink joins the film once a frame in `wash_lay` instead of every step, so no paint planes are copied per step. `wash_lay` also gathers the bounds of what is still wet and reads them back: the steps shrink to the wet region and the wash stops as soon as the paper is dry. On an M-series Mac a wash that held the frame at ~35 ms now runs at the display's 60 fps while painting, even with a 340 px Paibi. Every ground drinks ink now (`WASH.ABSORB_MIN`) and has a fibre map under its size or gesso, so ink feathers on linen and panel too; xuan paper is still the most absorbent. Ink is denser and the five tones are spread further apart (`inkStrength` is cubic); the hairs load unevenly, in clumps and single dark hairs, so one stroke holds dense and pale threads, and a hair running dry lays thick, dark, scratchy ink (飞白). Pine and oil soot are neutral blacks rather than purple and khaki.
- **Bigger default tool sizes** (about twice as big for brushes and ink, 1.5× for pencils and pastels); a saved brush keeps its tool and colours but starts at the new default size.
- **Tool picker is a box behind the dock.** The tool button raises every tool, standing in a row like pencils in a case, drawn as radiographs on dark film (`public/tools/`, one SVG per tool). The tool in hand rises out of its slot with its name above. Blender and rag have their own compartment, and on a phone the row scrolls. Painting or tapping the canvas puts the box away. The dock button now shows the tool in hand on its side instead of a mark it made.
- **Canvas & light is one sheet behind one dock button**: texture, primer colour, imperfections, the lamp, relief settings and the format of a new painting. The right-hand drawer now holds the layers only.
- **Overpainting wet paint no longer piles up into lumps.** A loaded hair rides on the wet film that was there before the stroke: it lays less of its own paint and scrapes up what stands proud of its path (relative to the film it lays itself, so knives and glazes behave alike), and carries it along. Where two wet strokes cross the film is ≈1.15–1.45× one stroke instead of ≈2×; repeated passes level off at ≈1.2×. The film under the stroke is remembered at stroke start (`CanvasState.strokeBase`) so a stroke never rides on its own fresh paint. Pressed hairs also flatten the wet relief under them before depositing, so only the marks of the hairs passing now remain.
- **Softer touch-downs**: paint transfers along each hair's own path (70 %), so hairs that lag and bunch where the brush lands no longer stamp a peak at the start of every stroke.
- **Contact shadows**: ambient occlusion reaches ~20 px (3 mm) with a soft falloff and darkens the canvas fully next to raised paint, but only partly inside the translucent film (no dark pits between ridges). It now also dims the fill light and part of the key light (a soft box), so it reads. Cast shadows from ridges reach ~20 px under raking light.

### Fixed

- Approaching wet paint, a stroke stopped depositing early and lifted paint it was not touching (it read the canvas ahead of the hair but acted under it), leaving a thin band before every crossing.

## [0.8.0] — 2026-10-26

### Added

- **Paint layers** (up to 8). Wet paint mixes and is picked up only within its own layer, so a new layer never muddies the colours below; the brush still reads the relief. Layers composite optically: a thin film glazes what is beneath it (it acts as a filter), thick opaque paint covers it, and the relief of every visible layer stacks. Show/hide, opacity, rename, reorder, merge down (keeps the picture as seen) and delete. Undo works on any layer, even when another one is active. Each layer is one slice of 2D-array textures on the GPU (`GpuTexture.layers`); tiles are saved per layer (older paintings load as a single "Layer 1").
- **Right-hand drawer** (button on the right edge) with two tabs: **Layers** and **Canvas**.
- **Canvas settings**: six textures with visual previews (fine, medium linen, coarse cotton, new **jute** and **oil paper**, smooth panel), ten primer colours (white gesso to toned imprimaturas — ochre, sienna, umber, grey, blue grey — and black gesso) plus any colour, **imperfections** of a hand-primed ground (gesso brush ridges, thicker threads, uneven priming, specks), and **format**: square, 4:5, 3:4, 2:3, A paper, 9:16, portrait or landscape, 1536–4096 px, for a new painting.

### Changed

- The renderer composites layers over a ground colour that is now a setting; the relief, occlusion and cast shadows use the height of the whole visible stack (`shade.w`).
- Drying runs on every wet layer, not only the active one.

## [0.7.0] — 2026-10-26

### Added

- **Light & surface panel** (dock button with a lamp over ridged paint), modelled on Rebelle 8's Visual Settings and going further: five looks (Studio, Raking, Window, Varnish, Flat), the lamp dial plus height and brightness, **Impasto** depth (0–300 %), **Gloss**, cast **Shadows**, **Occlusion** and canvas **Texture**, plus a relief on/off switch. Stored per painting (`StudioLight.depth/gloss/ao/shadow/weave`, defaulting to 1 for older paintings). Docked to the right on iPad and Mac so the painting stays visible; a bottom sheet on iPhone.
- **Per-tool finish**: each tool leaves its own surface roughness (`BrushPreset.finish`): glossy knife plateaus, satin hog marks, a matte dry-brush scumble. Drying dulls the film a little but keeps the difference.
- Research notes on real brush marks and on how other painting apps expose relief: [docs/research/brush-marks.md](docs/research/brush-marks.md).

### Changed

- **Deeper impasto by default**: relief is lit with a visual height gain (`IMPASTO_GAIN` 3.5) — strokes keep their true thickness, but read at arm's length under a raking lamp.
- **Much bigger brushes**: hog flats to 320 px, knife and fan to 360 px, rag to 600 px (≈ 5–9 cm on the default canvas). Past a per-tool `hairSize` a brush gains hairs (up to 256) and each hair's footprint widens, so wide strokes stay continuous with fine striations; paint per hair shrinks so the film stays as thick. Substep spacing grows with the hair footprint.

### Fixed

- **Regular "ladder" bars across palette-knife strokes** (and fainter ones in every brush), one every simulation batch: hairs now read the canvas where the brush meets it — at the front of the footprint — instead of under themselves, where their own fresh paint lay (packed into the splat's bristle field, `packBristleLead`); wet-paint displacement and compression are proportional to how long each pixel was actually under the brush, not to the whole batch.
- A flat or knife no longer stamps a sideways line at the start of a stroke: without a stylus azimuth it takes its orientation from the first movement.
- The sheet header no longer collapses when its content is long.

## [0.6.0] — 2026-10-25

### Fixed

- **Dark blotches where paint piles up.** Pickup is now mass-conserving across a batch (`contactOverlap`), wet displacement no longer gathers more paint than exists, wetness is clamped, the film has a 3 mm ceiling and non-finite values never reach the canvas. Scrubbing one spot used to grow the film to millions of µm; it now settles at 190–380 µm. A loaded tip on a thick wet film slides instead of stacking (`WET_SLIDE_UM`).
- **Plastic-looking paint.** Satin roughness with pigment micro-grain, a dimmer and softer studio reflection, wrap lighting for light scattered inside the film, softer and lighter relief shadows, gentler ambient occlusion.

### Added

- Three tools: **Rigger**, **Blender** (clean brush that fuses wet colours) and **Rag** (lifts wet paint, leaves dry layers). `loadsPaint` preset flag.
- **Visual tool picker**: every tool is shown by a real mark it painted (`npm run previews` renders them with the CPU twin); no text. The dock shows the active tool's mark.

## [0.5.0] — 2026-10-25

First run on real GPU hardware (Apple Metal). Internal realism audit in [docs/AUDITORIA-REALISME.md](docs/AUDITORIA-REALISME.md).

### Added

- **Palettes**: nine named palettes — Studio Oils (17 classic oil colours) plus Riso, Quiet Room, Riviera, Signal, Sapphire Flame, Deep Energy, Majorelle and Orchard, built from reference swatches with every colour moved 1 % per channel. Physical properties (hiding, strength) derived from the colour. Old paintings keep their pigment ids.
- **New studio UI** (design reference: bencho.dev): black glass, pill controls, Inter, spring motion, touch-first. Dock with brush, loaded paint, every colour of the active palette, a + for the second colour (or long-press a colour), palette picker that shows all palettes and all colours at once, and studio light. Left rail with drag sliders for size and paint load. Two-row dock and bottom sheets on iPhone.
- **Let it dry** button: advances document time by a day, for painting in layers.
- Hair clumping (`clump`) and lateral wander (`wander`) per brush; the palette knife is dragged at an angle.
- Studio environment reflection with Fresnel (wet oil glints on ridges, dry film is satin).

### Fixed

- **Brushes ran out of paint after ~1/3 of a long stroke.** Separate reservoir per brush; capillary flow and tip film follow the hair's saturation, so a full brush paints the whole canvas and thins out gradually into dry brush, while a light dip lays thin glazes.
- Colour fidelity: lighting is calibrated so a flat film shows exactly its colour; the ACES tonemap (which turned cadmium yellow lemon and washed everything out) is replaced by a hue-preserving shoulder.
- Palette knife laid ~4 µm; it now lays 150–300 µm slabs.
- A long jump of document time did not dry the paint (`tickDrying` compared against the end of the interval).

### Changed

- Oil stays wet for tens of minutes (`wetTau` 150 s → 1200 s).
- White-primed linen ground (lighter), near-black studio surround, default light at 41°.
- Sharper relief normals (central differences blended with Sobel).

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
