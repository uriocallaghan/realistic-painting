# Porting Linseed (web) to Verbena Studio (native)

Verbena Studio is the native iPhone, iPad and Mac app of the Linseed painting
engine. It is a **1:1 port**: the same physics, the same numbers, the same UI,
the same behaviour. When in doubt, the TypeScript is the specification.

- Swift 5 language mode, Xcode 26, minimum iOS / iPadOS / macOS 26.0.
- One multiplatform SwiftUI target (`apple/project.yml`, generated with
  `xcodegen`). iOS and macOS are both native (no Catalyst). Use
  `#if os(iOS)` / `#if os(macOS)` where UIKit and AppKit differ.
- No third-party dependencies.

## Shaders

WGSL in `packages/engine/src/shaders` is the single source of truth.
`node packages/tools/emit-msl.mjs` regenerates
`VerbenaStudio/Engine/Shaders/Generated/*.metal` and
`VerbenaStudio/Engine/GPU/ShaderTable.swift`. Never edit generated files.

A pipeline names its entry point by key: `"<shader>[__<pigment>].<entry>"`.
`composeShader('deposit', pw)` becomes `ShaderCatalog.key("deposit", pigment: model)`
→ `"deposit__km_lite.main"`; shaders with no pigment use `"dry.main"`. The
render pipeline uses `"render.vs_main"` and `"render.fs_main"`.
Uniform buffers keep the exact byte layout the TS writes (same offsets).

## GPU boundary

`Engine/GPU/Backend.swift` + `MetalBackend.swift` mirror `gpu/Backend.ts`:

| TypeScript                                  | Swift                                                        |
| ------------------------------------------- | ------------------------------------------------------------ |
| `GpuBackend`                                | `MetalBackend` (concrete class)                              |
| `backend.createTexture({...})`              | `backend.createTexture(TextureDesc(...))`                    |
| `usage: { storage: true, sampled: true }`   | `usage: [.storage, .sampled]`                                |
| `createSampler({ label, filter })`          | `createSampler(label:filter:)`                               |
| `createComputePipeline({ label, code, entry, bindings })` | `createComputePipeline(ComputePipelineDesc(label:shader:bindings:))` |
| `createBindGroup(label, p, [{binding, buffer}])` | `createBindGroup(label, p, [.buffer(0, buf), .texture(1, tex, layer: n), .textureArray(2, tex), .sampler(3, s)])` |
| `writeBuffer(buf, off, typedArray)`         | `writeBuffer(buf, off, [Float])` / `ArraySlice` / raw bytes  |
| `writeTexture(t, x, y, w, h, data, bpr, layer)` | `writeTexture(t, x, y, w, h, data, bytesPerRow:, layer:)`; zero-fills use `clearTexture` |
| `rec.compute(p, bg, x, y, z, 'label')`      | `rec.compute(p, bg, x, y, z, timingLabel:)`                  |
| `rec.render(target, p, bg, n, clear)`       | `rec.render(.surface / .texture(t), p, bg, vertexCount:, clearColor:)` |
| `await rec.submit()`                        | `rec.submit()` (fire and forget) or `await rec.submitAndWait()` |
| `await backend.readBuffer(buf, size)`       | `await backend.readBuffer(buf, size)` → `[UInt8]`            |
| `bytesPerPixel[fmt]`                        | `fmt.bytesPerPixel`                                          |

Device loss does not happen on Metal the way it does in a browser tab; keep
`onLost`/`recover` but they may be no-ops.

## Naming and translation rules

- Same file names (`Pipeline.ts` → `Pipeline.swift`), same folder
  (`engine/src/stroke/` → `Engine/Stroke/`), same type, function, property and
  constant names. `export const MAX_LAYERS = 8` → `let MAX_LAYERS = 8`.
- TS classes → Swift `final class`. TS interfaces/object types of plain data →
  Swift `struct` with `var` fields of the same names.
- String-literal unions → `enum X: String, Codable, CaseIterable` whose raw
  values are the exact TS strings (`'km-lite'` → `case kmLite = "km-lite"`).
- `number` → `Double` for CPU maths (JS numbers are doubles; keep the precision
  so results match); `Float` only where the TS packs a `Float32Array` for the GPU.
  Integers that index (`tile`, `slot`, counts) → `Int`.
- `Float32Array`/`Uint32Array`/`Int32Array` → `[Float]`/`[UInt32]`/`[Int32]`.
- `Promise<T>` → `async` (callers `await`). Everything engine- and UI-side
  runs on the main thread; mark UI types `@MainActor`.
- `Partial<T>` patches → a dedicated struct of optionals or closures; keep the
  call sites readable.
- `Math.random()` only where the TS uses it; seeded maths uses `util/random`.
- Keep the TS doc comments (they explain the physics). Translate code, not ideas.

## Shared contracts between modules

- **Schema** (`Engine/Schema/Schema.swift`): `PaintingDocument`, `Stroke`,
  `StrokeSample`, `BrushLoad`, `CanvasSpec`, `StudioLight`, `Layer`,
  `SubstratePreset` enum, `BASE_LAYER_ID`, `TILE_SIZE`, `DEFAULT_GROUND`,
  `DEFAULT_LIGHT`, `SCHEMA_VERSION`, `createEmptyDocument(id:title:canvas:)`,
  `cryptoId()`, `migrateDocument(_ data: Data) throws -> PaintingDocument`.
  All `Codable` with the web JSON keys, so a document exported from the web
  decodes unchanged. `StrokeSample.azimuth` may be NaN: encode NaN as `null`.
- **Persistence** (`Library/Persistence.swift`, owned by the Library module):

  ```swift
  struct TilePlanes { var tile: Int; var layer: String?; var w: Int; var h: Int
                      var paint: Data; var height: Data; var phys: Data }
  struct DocumentSummary: Identifiable, Hashable { var id: String; var title: String
                      var modifiedAt: Double; var strokes: Int; var thumbnail: URL? }
  struct StorageFullError: Error {}
  final class Persistence {
    static func open() async throws -> Persistence
    func saveDocument(_ doc: PaintingDocument) async throws
    func loadDocument(_ id: String) async -> PaintingDocument?
    func listDocuments() async -> [DocumentSummary]
    func deleteDocument(_ id: String) async throws
    func saveTiles(_ docId: String, rev: Int, _ tiles: [TilePlanes], layer: String = BASE_LAYER_ID) async throws
    func loadTiles(_ docId: String) async -> [TilePlanes]
    func deleteLayerTiles(_ docId: String, _ layer: String) async throws
    func deleteTiles(_ docId: String) async throws
    func getMeta(_ key: String) async -> String?
    func setMeta(_ key: String, _ value: String?) async
    func saveThumbnail(_ docId: String, png: Data) async
  }
  ```
- **Engine facade** (`Engine/Engine.swift`): the public API of `Engine.ts`, same
  names. `Engine.create(options:) async throws -> Engine` with
  `EngineOptions(backend:persistence:document:historyBudgetTiles:pigmentModel:params:)`
  (no HTML canvas: the canvas view sets `backend.currentDrawable` and calls
  `engine.resizeSurface(w, h)` and `engine.frame(nowMs)` every display frame).
  Events: `engine.on(.change) { }` returns a cancel closure. Methods that are
  `async` in TS are `async` in Swift.
- **Data** (pigments, palettes, brushes): `PALETTES`, `BRUSHES`,
  `COLLECTIONS`, `brushById`, `pigmentById`, `pigmentHex`, `paletteById`,
  `withEdits`, … with the TS names.

## Bundle resources

`Resources/brushes/*.png` (tool previews), `Resources/textures/*.png` (scanned
grounds), `Resources/texture-thumbs/*.jpg` are folder references:
`Bundle.main.url(forResource: "scan-burlap", withExtension: "png", subdirectory: "textures")`.
The tool icons (`packages/app/public/tools/*.svg`) are vector image sets in
`Assets.xcassets` under the `Tools` namespace: `Image("Tools/hog-flat")`.

## Type-checking a module

```bash
xcrun -sdk iphonesimulator swiftc -typecheck -target arm64-apple-ios26.0-simulator \
  -swift-version 5 $(find apple/VerbenaStudio/Engine -name '*.swift')
```

Add the folders your module depends on. A full build:

```bash
cd apple && xcodegen && xcodebuild -project VerbenaStudio.xcodeproj -scheme VerbenaStudio \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath /tmp/vs-<you> build CODE_SIGNING_ALLOWED=NO
```

## UI

- `UI/Theme/Theme.swift` holds the `:root` tokens of `styles.css` (`Theme.glass`,
  `Theme.text2`, `Theme.rCard`, `Theme.control`, `Theme.spring`, `Theme.font(13)`, …),
  `.glassPill()` / `.glassCard()` / `.glass(shape)` surfaces, `PressScale` (the
  `.btn:active` scale) and `Color(hex:)`.
- `Icon(.undo)` draws any icon of `icons.tsx` (`IconName` has the same names).
- Each React component becomes a SwiftUI `View` of the same name in a file of
  the same name; its props become the view's stored properties with the same
  names (callbacks as closures, two-way values as `Binding`). Match the CSS
  pixel values as points: sizes, paddings, radii, font sizes, colours,
  opacities, transitions. The web app's look is the spec; it must be pixel-faithful.
- Phone widths (< 700 pt short side, as `useSheetGestures`/Studio decide)
  get the bottom-sheet layouts the CSS media queries define; iPad and Mac get
  the floating layouts.
- Mac: the same UI, plus menu-bar commands and keyboard shortcuts for every
  shortcut the web app handles in `Studio.tsx`.

## Not ported

`packages/app/src/lab` (the Paint Lab developer page) and
`engine/src/reference` (the CPU reference model used by unit tests).
