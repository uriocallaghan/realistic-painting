# Verbena Studio — iPhone, iPad and Mac

The native Apple app of the Linseed painting engine: SwiftUI for the interface,
Metal for the paint simulation and rendering. Minimum iOS / iPadOS / macOS 26.

```bash
npm run msl            # WGSL → MSL (after changing any shader in packages/engine/src/shaders)
cd apple && xcodegen   # generate VerbenaStudio.xcodeproj from project.yml
open VerbenaStudio.xcodeproj
```

- `VerbenaStudio/Engine` — the engine, a 1:1 port of `packages/engine` (see PORTING.md).
  Shaders are not hand-written: `Engine/Shaders/Generated` is emitted from the WGSL,
  so the web and native engines run identical maths.
- `VerbenaStudio/Canvas` — the Metal canvas view and Apple Pencil / touch / trackpad input.
- `VerbenaStudio/UI` — the studio interface (Theme, Studio, Panels).
- `VerbenaStudio/Library` — paintings as `.verbena` packages in iCloud Drive, and the gallery.

iCloud needs a signed build (team WAV6CC7W94) with the iCloud container
`iCloud.com.oriolocallaghan.VerbenaStudio` enabled in the developer account;
without it, paintings are kept on the device.
