# Linseed

Linseed is a physical oil painting studio for iPad and iPhone, delivered as an installable Progressive Web App on WebGPU. It does not stamp brush textures onto a bitmap: it simulates paint as a material with thickness, wetness, viscosity, pigment and a canvas weave underneath, and lets individual bristles deposit, pick up, drag and carve it. Imperfections — uneven loading, grooves, depletion at the end of a stroke, a dirty brush carrying the colour it just crossed — emerge from the simulation rather than from a noise filter. The long-term target is a native iOS/iPadOS app on Metal; the engine is written so that port is a controlled migration, not a rewrite.

**Public URL:** https://linseed.netlify.app

The primary milestone is deliberately narrow: **one astonishingly convincing oil brushstroke**, before any breadth of tools.

## Requirements

| Platform                  | Browser                                          |
| ------------------------- | ------------------------------------------------ |
| iPhone / iPad             | iOS / iPadOS 26 with Safari 26 or later (WebGPU) |
| Mac                       | Safari 26, or Chrome 113+                        |
| Windows / Android / Linux | Chrome 113+ or Edge 113+                         |

Devices without a WebGPU adapter get a clear compatibility screen. The engine is never faked on a fallback renderer.

## Install on the Home Screen

1. Open the public URL in Safari on the iPad or iPhone.
2. Tap **Share** → **Add to Home Screen** → **Add**.
3. Launch Linseed from the Home Screen. It runs full-screen (`display: standalone`, `viewport-fit=cover`) and works offline after the first load thanks to the service worker.

Apple Pencil paints; one finger navigates once a Pencil has been seen (toggle “Finger painting” in the menu); two fingers pan, zoom and rotate the canvas.

## Developer quick start

```bash
npm ci                    # Node 22 (see .nvmrc)
npm run dev               # Vite dev server on :5173 (needs a WebGPU browser)
npm run check             # typecheck + lint + shader validation + unit tests + build
npm run validate:shaders  # every WGSL variant through naga (also emits MSL as a portability check)
npm run test              # vitest (CPU reference model, pigment maths, scheduler, schema, view maths)
npm run test:e2e          # Playwright shell tests, no GPU required (desktop, iPhone, iPad viewports)
npm run test:gpu          # Playwright on a real GPU (LINSEED_GPU=1, Chrome, headed) — run locally
npm run bench             # scripted-stroke benchmark on a real GPU → bench-results/*.local.json
npm run icons             # regenerate the PWA icon set from packages/tools/make-icons.mjs
```

`npm run check` is what CI runs (`.github/workflows/ci.yml`), plus the no-GPU e2e suite.

## Repository layout

```
packages/schema/   @linseed/schema  versioned document (zod), strokes, migrations — zero platform deps
packages/engine/   @linseed/engine  painting core: GpuBackend boundary, WGSL shaders, bristle model,
                                    pipeline, renderer, undo tiles, IndexedDB persistence — NO React
packages/app/      @linseed/app     React + Vite PWA: input capture, studio UI, Paint Lab, service worker
packages/tools/    validate-shaders.mjs (naga-wasm), make-icons.mjs (sharp)
tests/unit/        vitest suites            tests/e2e/   Playwright shell / gpu / bench specs
docs/              ADR, research journal, roadmap, device testing guide
netlify.toml       build + publish dir, SPA fallback, service-worker/manifest headers
```

The engine package must not import React or anything from the app; ESLint enforces it (`no-restricted-imports` in `eslint.config.js`).

## Deployment

The site is a static build of `packages/app` published to Netlify. `netlify.toml` already defines the build command (`npm ci && npm run build`), the publish directory (`packages/app/dist`), the SPA fallback and the no-cache headers for `sw.js` and the manifest. Linking this GitHub repository to the Netlify site in the Netlify UI (**Project configuration → Link repository**) turns on automatic production deploys from `main` and Deploy Previews for every pull request, each with its own URL you can open on an iPad.

**Deployment status (2026-10-21):** the Netlify project `linseed` exists (team `oriolocallaghan`). The first production deploy is triggered by linking this repository in the Netlify UI; the cloud session that built the code could not upload a deploy itself because its network policy blocks Netlify's deploy endpoint. Until the link is made, the URL above serves Netlify's placeholder page.

## What has — and has not — been verified

Everything in this repository was built and validated in a cloud container **without a WebGPU adapter**: the shaders pass naga validation and translate to MSL, the CPU reference models pass their unit tests, and the PWA shell passes Playwright on desktop, iPhone and iPad viewports. **The painting itself has not been seen running on a real GPU or on an iOS device yet.** The first thing to do on a Mac or an iPad is to follow [docs/DEVICE-TESTING.md](docs/DEVICE-TESTING.md) and report what the milestone stroke looks like and how fast it runs. Do not read any performance claim in this repo as measured until `bench-results/` contains a file from real hardware.

## Documentation

- [docs/ADR.md](docs/ADR.md) — architecture decisions, each technique tagged established / approximation / experimental
- [docs/RESEARCH-JOURNAL.md](docs/RESEARCH-JOURNAL.md) — what was researched, parameter choices, what is still unvalidated
- [docs/ROADMAP.md](docs/ROADMAP.md) — the five phases and what is done, partial or deferred
- [docs/DEVICE-TESTING.md](docs/DEVICE-TESTING.md) — how to test on iPad / iPhone / Mac and what to report
- [CHANGELOG.md](CHANGELOG.md)

## Licence

Private project — all rights reserved (no licence granted yet).
