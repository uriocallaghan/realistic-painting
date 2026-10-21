# Device testing

Everything in this repository was built in a cloud container without a WebGPU adapter. This guide is how the owner turns "valid and buildable" into "seen and measured". Please do the iPad run first: it is the target device.

## 1. iPad / iPhone (iOS 26, Safari 26)

1. Open **https://linseed.netlify.app** in Safari.
2. If you see the compatibility screen, the OS or browser is too old — WebGPU needs iOS/iPadOS 26.
3. Share → **Add to Home Screen** → Add. Launch from the Home Screen (full-screen, offline-capable).
4. Wait for the boot mark to disappear; you should see the linen canvas under the studio light.

### The milestone stroke

1. Dock → **Pigments**: Primary **Cadmium Yellow**, Secondary **Ultramarine Blue**, Balance around 45 : 55.
2. Dock → **Load**: Amount ≈ 85 %, Wetness ≈ 90 %.
3. Dock → **Size**: 28–40 px.
4. With the Pencil, paint one slow S-curve across the canvas, pressing harder in the middle and easing off at the end. Vary tilt a little.
5. Drag the **light dial** (bottom right) around the circle and towards/away from its centre.

What to look for:

- Bristle **grooves and ridges** along the stroke that change with the light direction.
- **Uneven deposit**: streaks of more yellow and more blue, partial mixing into greens where bristles overlap.
- **Depletion**: the stroke thins, skips and shows weave towards the end.
- Paint the stroke again, crossing the first one while it is still wet: the brush should **pick up** the colour it crosses and carry it onward; the crossing should smear, not just overlay.
- Leave it two minutes, cross again: much less pickup and mixing (drying, τ ≈ 150 s by default).
- Undo / redo restore the surface exactly.
- Kill the app from the switcher and relaunch: the painting comes back.

If it looks like a flat stamp with a texture on top, that is a failure of the milestone — note which of the above is missing.

## 2. The Physical Paint Lab

Open with `?lab=1` on the URL or **Menu → Physical Paint Lab**. It is hidden from normal use.

| Section            | What it shows                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| View               | `rendered` (studio), `height` (0–400 µm ramp with 25 µm ticks), `pigment` (flat albedo, no light), `wetness` (heat map), `normals`                                                                                                                                                                                                                                                              |
| Exposure           | render exposure only                                                                                                                                                                                                                                                                                                                                                                            |
| Performance        | `fps` (frames in the last second), `cpu frame` (JS time per frame, smoothed), `splats/frame`, `queued substeps` (input backlog — should stay near 0), `gpu memory`, `undo tiles`, and one line per GPU pass (`bristle_load`, `deposit`, `displace`, `mixwet`, `shade`, `render`, `dry`) in ms when `timestamp-query` is available. Safari may not expose it; then only CPU frame time is shown. |
| Paint test stroke  | paints the scripted S-curve used by the GPU tests and the benchmark, fed in real time with the current brush settings                                                                                                                                                                                                                                                                           |
| Probe              | tap the canvas with a **finger** (Alt+click with a mouse) while the Lab is open: height, wetness, viscosity, roughness, coverage and linear RGB of that pixel                                                                                                                                                                                                                                   |
| Pigment model      | `km-lite` vs `rgb-lite` — repaint the two-pigment stroke under each                                                                                                                                                                                                                                                                                                                             |
| Passes             | disable displacement, wet mixing or drying to isolate their effect                                                                                                                                                                                                                                                                                                                              |
| Material constants | live sliders for the constants in `packages/engine/src/stroke/SimParams.ts`                                                                                                                                                                                                                                                                                                                     |

Timings are smoothed and appear while painting. A pass that is missing from the list never ran (e.g. `dry` runs every 0.4 s).

## 3. Mac with Chrome (GPU tests and benchmark)

Requires Chrome 113+ installed (the suite uses `channel: 'chrome'`, headed) and Node 22.

```bash
npm ci
npm run build
npm run test:gpu      # LINSEED_GPU=1 playwright test --project=gpu-chrome
npm run bench         # writes bench-results/<timestamp>.local.json
```

- `tests/e2e/studio.gpu.spec.ts` paints the test stroke, probes the middle of it (expects height > 5 µm), undoes and redoes, cycles the view modes and takes a screenshot. The first run creates the baseline screenshot; later runs compare against it.
- `tests/e2e/bench.spec.ts` runs the stroke with timings on and dumps the Lab's performance text plus device info. `*.local.json` files are git-ignored; commit a renamed copy if you want it as a baseline.

Safari on macOS can be exercised manually (open `npm run preview` on http://localhost:4173) but is not driven by Playwright here.

## 4. What to report back

- Device and OS version (e.g. iPad Pro M4, iPadOS 26.1), browser, standalone or in Safari.
- Lab numbers while painting the test stroke: fps, cpu frame, each GPU pass in ms (or "timestamp-query unavailable"), queued substeps, gpu memory.
- Screenshots (Lab open) of the milestone stroke in `rendered`, `height` and `normals`, with the light from two different directions.
- A probe reading from the middle and from the tail of the stroke.
- Anything that felt wrong: latency, lost input, zoom jumps, orientation changes, crashes, memory warnings, the app reloading in the background.
- Whether the dock, inspector and dial stay clear of the home indicator and the notch in both orientations.

Open an issue (or a journal entry in `docs/RESEARCH-JOURNAL.md`) with that information; tuning decisions depend on it.

## 5. Known limitations in 0.1.0

- Only the Hog Bristle Flat brush is active.
- Bristles contact a flat canvas: thick paint does not lift the brush.
- No predicted-event ghost; latency is whatever the per-region simulation achieves inside the frame.
- Zoomed-out rendering is single-tap bilinear and can shimmer.
- If the GPU device is lost (backgrounded for long, memory pressure) a toast asks you to reload; the painting is restored from IndexedDB.
- `timestamp-query` is likely unavailable on Safari; GPU pass timings then come only from Chrome on a Mac.
- Performance targets (60 fps interactive, 120 fps on ProMotion) are targets, not results.

## Diagnostics and bug reports

If anything looks wrong, open the menu (⋯) → **Diagnostics…** → **Copy** and paste the text into the report. It contains the browser, WebGPU adapter and limits, every shader compilation message, every validation error and any device loss, plus the document size and frame times. On the error screen the same panel is shown automatically.

Safari before macOS Tahoe / iOS 26 needs the WebGPU feature flag (Develop → Feature Flags on macOS; Settings → Safari → Advanced → Feature Flags on iOS). Chrome 113+ needs nothing.

## The eight brushes

Keys 1–8 on a keyboard, or the first dock button. Try each with the same two pigments: the flat and bright leave ridged loaded strokes, the filbert tapers, the round draws a line that opens under pressure, the fan breaks paint into parallel marks, the sable lays a smooth film, the knife spreads a thick flat slab and scrapes wet paint, the dry brush scumbles over the weave tops.

## Running the real engine without a GPU

`npm run test:e2e` includes the `gpu-swiftshader` project: Chromium renders the engine with SwiftShader into an offscreen texture (`?headless=1`). Timings there are CPU timings, not device performance.
