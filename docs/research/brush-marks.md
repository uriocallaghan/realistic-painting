# Oil-paint brush marks: what they look like and how to reproduce them

Research notes for Linseed (WebGPU, bristle-based oil simulator). Researched 2026-10-25.

**How to read this.** Every number has a source tag like [S3]. The sources are listed at the end.

- A **[obs]** tag marks a description synthesised from painting practice and tutorials. No paper measured it, so treat it as a visual target, not data.
- An **[est]** tag marks my own engineering estimate where I found no source. Change these if you measure better values.

---

## 0. Reference numbers

| Quantity                            | Value                                                                                                                                                                          | Source                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| Fine-detail scale of a real stroke  | about one bristle wide. A typical hair is **~80 µm**, so you need **≥250 DPI, ideally ≥500 DPI**, to resolve bristle striations                                                | [S1] IMPaSTo §1, fn. 2           |
| Hog bristle diameter                | No source found. Hog bristle is clearly coarser than sable: assume **~0.10–0.25 mm** **[est]**                                                                                 | —                                |
| Bristles per brush head             | "a few thousand hairs". Motion is highly coherent: fewer than 10 simulated spines can drive hundreds of rendered bristles                                                      | [S4] Baxter dissertation §3.5.2  |
| Brush head sizes (hog)              | Round #0 is 3.1 mm wide. Round #12 is 12.6 mm wide and 39 mm long. Flat #12 is 23.4 mm wide and 37.5 mm long. Bright #1 is 6 mm wide and 7 mm long                             | [S12] Jerry's/Princeton listings |
| Canvas weave                        | **~9 to 36 threads/cm** (historical French canvases measured 14–32/cm; supplier "medium" is 15×9, "fine" 15×15, "extra-fine" 17×17). That is a thread pitch of **~0.3–1.1 mm** | [S13] JAIC 1980, [S14] MITRA     |
| Impasto relief, measured            | Maximum height variation **1.1 mm** across scans of two Van Gogh-style oil paintings, scanned at 25 µm XY                                                                      | [S6] Elkhuizen et al. 2019       |
| Impasto relief, artist description  | "a few millimetres" for thick layers                                                                                                                                           | [S15]                            |
| Thin vs thick paint ratio           | In IMPaSTo, thin paint is ~0.001 units and thick paint ~0.1 units, a **~100×** dynamic range in thickness                                                                      | [S1]                             |
| Refractive index of oil and varnish | **1.47–1.52** (mean 1.495)                                                                                                                                                     | [S6]                             |
| Fresnel F0 of a linseed surface     | n = 1.5 gives **~4 %** reflectance at normal incidence. The highlight takes the light's colour, not the paint's                                                                | [S4] §7.8.2                      |
| Steep areas in an impasto scan      | 13–30 % of the surface was too steep or shadowed for the gloss scanner. Normals on real impasto really are that steep                                                          | [S6]                             |

Implication: on a 4K-wide canvas showing about 30 cm of painting, one pixel is ~75 µm. That is about one bristle, the minimum IMPaSTo argues for. Coarser than this, striations alias into mush.

---

## A. How the marks look, tool by tool

The same vocabulary applies to every tool:

- **Touch-down**: the start of the stroke.
- **Body**: the middle of the stroke.
- **Lift-off**: the end of the stroke.
- **Edges**.
- **Run-dry**: how the deposit changes as the load runs out.
- **Relief**: the height profile.
- **Wet-in-wet**: what happens when the stroke passes through wet paint already on the canvas.
- **Pressure**: what changes when the painter presses harder.

### A1. Hog bristle flat (long flat) [obs + S4, S11]

- **Touch-down:** a square-ended deposit, as wide as the brush, with a slightly heavier band 1–3 mm long. The loaded tip squashes, so the start is the thickest and most opaque part. A light touch-down shows a "comb" start: separate bristle tips hit first.
- **Body:**
  - Strong parallel striations along the stroke direction.
  - On a hog brush the visible grooves come from **clumps (tufts) of about 5–20 bristles**, not single hairs. Expect roughly **8–25 visible grooves across a 10 mm flat** **[est]**.
  - Groove spacing is irregular, about 0.3–1.5 mm. Grooves are continuous along the stroke but wander slightly, merge, and split.
  - Flagged (split) hog tips hold paint in clusters, so tufts deposit unevenly [S12].
- **Lift-off:**
  - A quick flick gives a ragged, comb-like taper: individual tufts drag out further than others.
  - A slow, controlled lift gives a squarish end with a small **ridge of paint piled at the end**: the bulldozed paint is left where the brush stops.
- **Edges:** fairly crisp, with a small raised lip on both long edges. The flat pushes paint sideways ("ploughs" it), so the edges stand higher than the centre. On a rough canvas the edges break up into a sawtooth pattern following the weave.
- **Run-dry:** coverage breaks up first in the centre and the trailing part of the stroke. The paint then sits only on the **tops of the canvas weave threads** and on the crests of earlier dry paint (scumble or dry brush [S4 fig. 6.2, S16]). The striations become dashed lines.
- **Relief:** a cross-section shows grooves in the paint plus two edge ridges. Groove depth is roughly 20–40 % of the local paint thickness **[est]**.
- **Pressure:**
  - Width barely changes, because a flat is defined by its ferrule.
  - The bristles bend and **splay**: striations spread wider apart, the stroke gets slightly wider (+10–30 % **[est]**), and the deposit gets thinner and more even.
  - Using the brush on edge gives a thin line about the thickness of the brush (1–3 mm) [S11].

### A2. Bright (short flat) [obs + S4, S11]

- Same square geometry as the flat. The head is about as wide as it is long and much stiffer [S4 §3.2].
- **Marks:** short, chunky, heavier deposits ("controlled heavier paint application" [S11]). The ploughed edge ridges and the end ridge are **more pronounced** than with a flat. The marks are shorter because the load is released faster.
- **Striations:** coarser and deeper. Stiff bristles **cut grooves** into the existing paint instead of gliding over it, so impasto texture is strong.
- **Pressure:** almost no splay. Pressure mostly increases groove depth and the push of paint to the edges and end.

### A3. Filbert [obs + S4, S11]

- **Geometry:** a flat, oval head. The outer bristles curve inward, which resists splaying [S4 §3.2]. Filberts carry more paint than flats.
- **Touch-down:** a **rounded, petal- or leaf-shaped** deposit, not a square one.
- **Body:** striations as on a flat, but they **fade towards the edges**, because the edge bristles are shorter and curved. The edges are softer, slightly tapered, and less ridged.
- **Lift-off:** a rounded, tapering end. A twist at lift gives a comma or leaf shape.
- **Pressure:** a light touch gives a narrow mark (only the centre of the dome makes contact). A hard press gives the full width. Width therefore varies with pressure much more than with a flat.

### A4. Round (hog or synthetic) [obs + S4, S11]

- **Touch-down:** a round or teardrop blob, often the thickest and most opaque part of the stroke.
- **Body:** width follows pressure closely, from a thin line at the tip to a full belly width [S11]. Striations converge toward the tip.
- **Lift-off:** a tapered point, made by lifting while still moving.
- **Splitting:** under heavy pressure or with a dry load, the round **splits into 2–4 sub-tufts**. You see parallel separate tracks with bare canvas between them [S10, Girshick poster: "dry hairs separate, wet hairs clump"].

### A5. Rigger / liner [obs + S11]

- **Shape:** very long, thin hair (sable or synthetic) with a large paint reservoir. Uniform, continuous fine lines, 0.5–2 mm wide, which can run for tens of centimetres [S11].
- **Striations:** essentially none. The line is smooth, with soft, slightly rounded edges and low relief.
- **Pressure and speed:** the line wobbles with hand speed. A hard press swells it into a short belly, then it snaps back.
- **Ends:** a small dot where the brush touches down. Lift-off is a hairline taper.
- **Run-dry:** the line skips and breaks into dashes that catch on the weave peaks.

### A6. Fan [obs + S4, S11]

- **Shape:** a thin, single-layer arc of bristles.
- **Marks:** a row of **separate, fine, parallel hairlines** with gaps between them. It is used dry for grass, fur, foliage, and tree texture [S11].
- **Touch-down:** a curved, comb-like arc of points.
- **Lift-off:** flicked, so each line tapers independently and lines end at different points. The ends form a curved envelope.
- **As a blender** [S4]: dragged lightly through wet paint, it makes **wispy, feathery streaks**. It softens edges by breaking the boundary into many fine teeth rather than blurring it.
- **Relief:** negligible. A fan deposits little paint and mostly displaces it.

### A7. Sable or synthetic soft flat [obs + S4]

- **Body:** a smooth, even film with **very fine, shallow striations** at single-hair scale, around 80 µm [S1]. They often disappear entirely as the paint levels.
- **Edges:** crisp and clean, with a smaller ridge than a hog brush leaves.
- **Ends:** a clean square start and a smooth fade at lift.
- **Use:** glazes and thin paint. Little or no impasto, and the canvas weave shows through, which matters for thin films.
- **Wet-in-wet:** soft blending with few streaks. The flexible hairs ride over wet paint instead of furrowing it.

### A8. Dry brush technique [S4 fig. 6.2, S16, obs]

- **Load:** a near-empty brush, or stiff paint with no medium, dragged with light pressure.
- **Result:** paint deposits **only where the brush touches high points**: the weave crests of the canvas and the ridges of underlying dry paint. The lower layer shows through the gaps, so the eye mixes the colours optically ("broken colour") [S16]. IMPaSTo's scumble demo shows white "catching just the peaks of the previous layer" [S4].
- **Body:** strongly striated and dashed. Each bristle tuft leaves a broken, skipping track. The pattern is **anisotropic**: streaky along the stroke, and gated by the weave across it.
- **Pressure:** more pressure lowers the contact threshold, so paint starts to fill the weave valleys.

### A9. Palette knife [S17, S18, obs]

- **Flat of the blade:**
  - **Smooth, flat plateaus** with mirror-like specular highlights, the glossiest areas of any painting.
  - **Sharp, raised edges.** A crisp ridge forms where the blade's edge leaves the paint.
  - **Fine parallel "knife lines"** across the plateau. These are drag marks from blade nicks or from paint shearing.
  - **Pulled peaks** where the knife lifts straight off: small upward points, mainly on the trailing edge.
- **Edge of the blade:** crisp thin lines and **cuts or scratches into thick paint** (sgraffito) [S17].
- **Angled scraping:** a thin, translucent film that fills the weave valleys and leaves the weave crests bare or light. This is the **inverse of dry brush** [S17].
- **Colour:** knife-mixed colours on the canvas show **marbled, unmixed streaks** of each colour with sharp boundaries. There are no bristle striations.
- **Lift:** a knife lifted off thick wet paint leaves a ragged, torn texture: suction pulls the paint up.
- **Prior work:** the virtual painting knife paper by Okaichi et al. 2008 (DOI 10.1007/s00371-008-0257-5) [S19].

### A10. Blender (soft clean brush, badger or soft synthetic) [S4, obs]

- **Shape:** the head flares out rather than tapering. Mainly used to smooth colour transitions [S4 §3.2].
- **Effect on wet paint:**
  - Removes striations by levelling the height field.
  - Softens hard boundaries into a **gradient a few mm wide**.
  - A clean brush **picks up** paint, so lightly brushed areas get slightly thinner and more transparent.
- **Over-blending** gives a flat, featureless "airbrushed" look. Real blended passages keep faint residual streaks, which is why Chu et al. [S3] matter (see §A12).

### A11. Rag wiping [S20, obs]

- **Subtractive:** it lifts wet paint off.
- **Marks:** **soft, wide lifts** with irregular edges [S20]. Paint is removed from the weave crests first. The valleys keep pigment, so a wiped area shows the **weave as a dark grid** over lighter ground. This is the inverse of the dry-brush pattern.
- **Twisted or folded rag:** a crumpled, irregular cloth imprint. A dabbed rag leaves a mottled texture.
- **With solvent:** cleaner lifts and more ground showing through, with soft halos at the edges.

### A12. Behaviour shared by all brushes

**Wet-in-wet pickup creates streaks, not blurs**

- Real oil smearing produces **fine coloured streaks** that survive along the stroke direction (Chu et al. figs. 2, 19 [S3]).
- The naïve approach (re-pick-up paint every dab) applies an N-iterated blur for an N-pixel brush. That turns streaks into mud. This is the #1 tell of fake digital oil [S3].
- In broken colour, traces of the underlying colour **peek through** the new stroke [S3].

**Stroke start**

- The load is highest at touch-down, so the first 5–15 % of the stroke is the most opaque and thickest.
- With a multi-colour load (ArtRage, Rebelle "MultiColored Brush" [S9]), the start shows all colours as separate bands that **merge along the stroke**.

**Stroke end**

- Paint carried in front of the brush (ploughed paint) is dumped at lift-off as an end ridge.
- Fast flicks leave a tapered comb instead.

**Pressure**

- Pressure increases penetration into the paint. Paint is "squished" outward following the pressure gradient (IMPaSTo velocity term **v = −c∇p** [S1]).
- Under pressure, paint therefore piles at the edges and ahead of the brush.

---

## A13. What the academic work actually does (implementation notes)

### IMPaSTo — Baxter, Wendt, Lin, NPAR 2004 [S1, S2]

**Representation**

- One **wet** height-field layer plus any number of **dry** layers. Each cell stores pigment concentrations and volume.
- Drying is fractional: drying 25 % moves the bottom quarter of the wet layer into dry.
- Storage is half-float. The canvas uses **64×64 tiles** with dirty-tile redraw.

**Transfer per contacting cell**

- Direction is `sign(ab − ac)`, where `ac` = canvas volume × **penetration fraction**. So a light touch can deposit paint on thick paint without dredging it.
- Base transfer amount is `XFER_FRACTION = 0.1`. It is multiplied by:
  - `equalPaintCutoff = clamp((ab−ac)/(1/30),0,1)`
  - `velocityCutoff = smoothstep(0.2,0.3,|v|)`, so **no transfer without sliding**
- The result is clamped to `MAX_XFER = 0.001`.

**Motion**

- Paint velocity is half the brush's tangential velocity, plus the pressure term `−c∇p`.
- Advection is conservative, and a minimum residue always stays (absorption).
- This combination produces the edge ridges and the end ridge naturally.

**Optics**

- Kubelka-Munk at 8 wavelengths chosen by Gaussian quadrature. Layers composite with `R_tot = R + T²R_prev/(1−R·R_prev)`.
- **Errata:** in Eq. 8, tanh should be coth. In Eq. 9, sinh should be csch [S2].
- Diffuse colour comes from K-M. **Bump mapping plus Blinn-Phong specular** are added on top, with the specular in the light's colour [S1, S4 §7.8.2].

### DAB — Baxter et al., SIGGRAPH 2001; vBRUSH — Baxter & Lin 2004 [S4, S5]

- A 3D deformable brush with a 2-layer bidirectional paint model.
- vBRUSH: fewer than 10 spines are simulated, and **hundreds of bristle strips** are interpolated from them. The model includes anisotropic friction, plasticity, and tip spreading.
- Brush models built: round, flat, bright, filbert, badger blender, fan, fude [S4 §3.2].

### Chu, Baxter, Wei, Govindaraju, NPAR 2010 — _Detail-preserving paint modeling for 3D brushes_ [S3]

This is the most directly useful paper for Linseed's look.

**Pickup map**

- A 2D map at **canvas resolution** sits under the brush, anchored at the bristle centroid. It is sized from the diagonal of the brush's bounding box and rotated with the brush.
- Do not store picked-up paint on the 3D bristles: that causes resampling blur.

**Canvas snapshot buffer Ω**

- Pickup reads from Ω, not from the live canvas.
- Ω is refreshed every dab **except under the current pickup-map footprint**. This prevents re-picking paint you just laid down.
- Refresh Ω fully on a sharp direction change to handle acute corners.
- Updating Ω only at stroke start gives "no self-overlap" behaviour.

**Deposit**

- Deposited colour = lerp(brush load colour, pickup colour, f(pickup thickness)).
- It is blended with the canvas according to **footprint height**: the deeper the bristle penetrates, the more paint it deposits.

**Artistic knob**

- Interpolating between the canvas and Ω as the pickup source gives a "wetter, more blended" ↔ "crisp streaks" control.

**Streaks and ridges**

- A **bump texture modulates the footprint**, which gives colour streaks.
- A **separate texture drives thickness accumulation and removal**, which gives ridges.
- Only shallow ridges are modelled; impasto is listed as future work.

**Other figures**

- Dab spacing ≤ 1 px is needed for clean edges.
- 60×60 px brush at 145 FPS on a 2008 laptop GPU. Footprint imprinting was 70–78 % of the cost.

### Wetbrush — Chen, Kim, Ito, Wang, SIGGRAPH Asia 2015 [S7]

- Bristle-level 3D simulation in CUDA.
- **Hybrid paint representation**: particles near the brush, a density/height field further away.
- Uses a fixed-point accelerated Jacobi solve for stability at large time steps.
- Its visible hallmarks are deep 3D grooves and paint squeezed between bristles. These are the reference look for "real impasto from bristles".

### Chu & Tai — PG 2002 brush; CG&A 2004 _Expressive Virtual Chinese Brush_; MoXi 2005 [S8]

- The brush is a skeleton plus surface, deformed by constrained energy minimisation.
- It models flattening and **bristle spreading** from bending and friction, plus wet-brush plasticity.
- Useful for splay and tip splitting. MoXi is ink diffusion and does not apply to oil.

### Stuyck, Da, Hadap, Dutré — _Real-Time Oil Painting on Mobile Hardware_, CGF 2017 [S21]

- Shallow-water equations adapted to oil paint, with multi-layer pigment.
- Paint ranges from thick, shape-retaining strokes to runny paint that flows under gravity, depending on tablet tilt.
- Lighting follows device orientation, or the front camera.

### Procedural height and lighting recipe — arXiv 2604.02752 (2026) [S22]

- **Canvas height:**
  - `C = C0 + ΔC·fbm(x) + w·sin(20·x·dx)·sin(20·x·dy)` with `w_weave = 0.45`.
  - Height comes from the luminance of C.
- **Ridges along the stroke:** two harmonics, amplitude `0.1·r`, weights (0.65, 0.35), frequency ratios (1.0, 1.8), random phase per stroke.
- **Thickness-aware canvas show-through:**
  - `h' = h·(1 + (1−γ)·h_canvas)`, with `γ = 0.8·min(h/40, 1)`.
  - Thin paint inherits the weave. Thick paint overrides it.
- **Lighting:** normals `n = normalize(−s∇H, 1)`, GGX with roughness 0.3 and F0 0.08. F0 = 0.04 is the physically correct value for oil [S4].

### Measured gloss, colour and topography — Elkhuizen et al., ACM JOCCH 2019 [S6]

- Real paintings have **spatially varying gloss**: thick, smooth, oily passages are glossy, while thin and lean passages are more matte.
- Roughness of the surface micro-structure is the main predictor of perceived gloss. The refractive index barely changes.
- Flat reproductions with uniform gloss look "plastic" and artificial.
- Heights are up to 1.1 mm, scanned at 25 µm.

---

## B. Commercial apps: what each one exposes

### B1. Rebelle 8 (Escape Motions)

**Visual Settings panel** [S9a: Rebelle 8.2 manual, Visual Settings panel]

| Group             | Control                                                                                                                                                                                                         | Range                                                | What it does                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Rendering         | **RealShader**                                                                                                                                                                                                  | on/off                                               | Environment-map lighting from real photos on thick oil and acrylic paint. Runs on OpenGL; turn it off to render on the CPU. |
| Rendering         | **NanoPixel**                                                                                                                                                                                                   | on/off                                               | Extra-sharp detail when zoomed in. NanoPixel 2 allows up to 2000 % zoom export.                                             |
| Rendering         | **SoftShadows**                                                                                                                                                                                                 | on/off                                               | Ray-traced shadows cast by oil strokes (Pro).                                                                               |
| Rendering         | **Smooth Scaling**                                                                                                                                                                                              | automatic                                            | Anti-aliased display from 0 to 100 % zoom (Pro, with RealShader on).                                                        |
| Oils & Acrylics   | **Impasto Depth**                                                                                                                                                                                               | 0–10                                                 | How visible the 3D structure of the strokes is. In effect, height-to-normal scale.                                          |
| Oils & Acrylics   | **Gloss**                                                                                                                                                                                                       | 0–10                                                 | How strongly the paint structure is illuminated (specular).                                                                 |
| Oils & Acrylics   | **SoftShadows** strength                                                                                                                                                                                        | 0–10                                                 | Strength of the shadows cast by strokes (Pro).                                                                              |
| Oils & Acrylics   | **Shadow Altitude**                                                                                                                                                                                             | 0–10                                                 | Light altitude for cast shadows. Higher values give more pronounced shadows (Pro).                                          |
| Oils & Acrylics   | **Environment**                                                                                                                                                                                                 | Environment 1 / **Environment 2 (default)** / Legacy | Env 1 reflects the most light. Env 2 gives a subtler shine. Legacy is Rebelle 7 lighting without NanoPixel (Pro).           |
| Metallic (Pro)    | Reflectivity                                                                                                                                                                                                    | 0–10                                                 | How reflective metallic paint is.                                                                                           |
| Metallic (Pro)    | Reflection Map                                                                                                                                                                                                  | custom image                                         | Custom reflection texture for metallic strokes.                                                                             |
| Metallic (Pro)    | Scale / Strength                                                                                                                                                                                                | 1–10                                                 | Scale and strength of the metallic effect.                                                                                  |
| Metallic (Pro)    | Lock Reflectivity                                                                                                                                                                                               | on/off                                               | Freezes the reflection while panning.                                                                                       |
| Canvas Visibility | **Paper Texture**                                                                                                                                                                                               | 0–10                                                 | How visible the canvas texture is on bare canvas.                                                                           |
| Canvas Visibility | **Paint Texture**                                                                                                                                                                                               | 0–10                                                 | How visible the canvas texture is _through painted strokes_. This is a separate knob from Paper Texture.                    |
| Watercolor        | Absorbency 0–10, Re-wet 1–10, Texture Influence 0–10, Edge Darkening 0–10, Diffusion Speed 1–10, Drips (size and length 1–10), Granulation (built-in textures or a custom 1024² PNG, strength and density 1–10) |                                                      | Watercolour-only controls.                                                                                                  |

**Light direction is not user-adjustable.** Lighting comes from the chosen environment map. An Escape Motions representative said adjustable light direction "would be not possible at the moment" [S9b]. Shadow Altitude is the only light-angle-like control.

**Effect of tone on relief** [S9b, S9c]: lighter strokes reflect more and look brighter, while darker strokes cast deeper shadows. In other words, albedo modulates how readable the relief is.

**Per-layer override:** Impasto Depth and Gloss are global, but can be overridden per layer in Layer Settings [S9d].

**Oil & acrylic brush properties** [S9d]

| Property     | Range | What it does                                                                            |
| ------------ | ----- | --------------------------------------------------------------------------------------- |
| **Size**     | 1–100 | Brush size as a percentage of the brush's maximum.                                      |
| **Loading**  | 1–100 | How much paint the brush applies.                                                       |
| **Oiliness** | 1–100 | Dry ↔ oily/smudgy.                                                                      |
| **Pressure** | 1–100 | Simulated pressure for devices without pressure (hidden by default).                    |
| **Length**   | 1–100 | How far the brush runs before running out of paint. 100 = infinite (hidden by default). |

Paint modes [S9d]:

- MultiColored Brush, Dirty Brush.
- Paint (1), Paint & Mix (2), Paint & Blend (3), Blend (4), Erase (5).
- In Blend mode, blending decreases and smudging increases with pressure.

**Canvas selection** [S9e]:

- Canvas Color.
- **Texture Scale 25–400 %**.
- Use Deckled Edges.
- Import Canvas (custom texture).
- Canvas texture affects how the tools behave, not only how the canvas looks.

**Wet and dry** [S9f]: the Dry tool (Y) has Size and Absorbency 1–100 and a "Keep Layer Wet" option. "Show wet mode" switches on automatically with the Water and Dry tools.

### B2. Corel Painter — Impasto [S23, S24]

- **Canvas > Surface Lighting**, Appearance of Depth:
  - **Amount**: visibility of brush striations and depth.
  - **Picture**: how much colour shows. At the minimum, only highlights remain.
  - **Shine**: highlight strength. High values look metallic.
  - **Reflection**: maps a clone source or pattern as a reflection.
- **Light controls:**
  - A **lighting sphere**: click to add lights, drag to aim them, Delete to remove.
  - **Simple lighting**: 8 preset lights.
  - Per-light **Brightness**, **Concentration** (spread) and **Color**.
  - Global **Exposure** and an ambient **Brightness**.
  - **Enable Impasto** checkbox.
  - All of these are global, across all layers.
- **Per-brush Impasto panel:**
  - **Draw To**: Color, Depth, or Depth & Color.
  - **Depth Method**: source of depth, e.g. paper texture or the original luminance.
  - **Depth** amount, **Smoothing** (higher means less texture).
  - **Plow**: how much a stroke ploughs through existing impasto. This is the edge-ridge and displacement behaviour from §A.
  - **Negative Depth** (carves into the paint) and **Invert**.

### B3. ArtRage [S25, S26, S27]

- **Canvas Settings** (View menu):
  - **Canvas Lighting** toggle. When off, all texture lighting disappears and the paint looks flat.
  - Canvas Color, Opacity, and **Metallic** (makes the texture more visible).
  - **Grain**: image, **Grain Size**, **Roughness −100…+100 %**. Negative values invert peaks and valleys.
  - Pattern: Opacity and Scale.
  - ArtRage 6 added **lighting intensity and angle** adjustments [S26].
- **Oil Brush:**
  - Pressure, Rotation.
  - Aspect, Square Head, Stiffness.
  - **Thinners**: thinner paint goes further and is more transparent.
  - **Loading**: how much paint, and so how long the stroke lasts.
  - Insta-Dry, Auto-Clean (when off, the brush stays dirty).
  - ArtRage 6 adds **Gloss** on the Oil Brush.
  - Custom Brushes can paint "with Depth" [S26].

### B4. Procreate [S28]

- **No impasto height or lighting model** on the 2D canvas.
- "Depth" in Procreate means grain contrast, not relief.
- Painterly behaviour comes from **Wet Mix**:
  - **Dilution**: transparency.
  - **Charge**: load at stroke start, which runs out along the stroke.
  - **Attack**: how much paint sticks.
  - **Pull**: how strongly the brush drags canvas paint.
  - **Grade**: texture contrast.
  - **Blur**, Blur Jitter, Wetness Jitter.
- Rendering modes run from Light Glaze to Intense Blending.
- Thick-paint brush packs fake relief with baked shading in grain or shape textures, so the light cannot move.
- Metallic and Roughness exist only for 3D-model painting.

### What this means for Linseed

Rebelle has the best realism of these apps. It uses fixed environment lighting with no direction control, a depth slider, gloss, cast shadows with altitude, and separate canvas-texture visibility for bare and painted areas.

Two places Linseed can do better:

- A user-adjustable **raking light angle**. Raking light is how relief is judged on real paintings [S27].
- **Spatially varying gloss** that follows thickness and oil content [S6].

---

## C. Top 10 visual cues a simulator must reproduce (prioritised)

1. **Streaks that survive wet-in-wet, not blur.**
   - Pickup into a canvas-resolution 2D pickup map under the brush.
   - Read pickup from a snapshot buffer Ω that excludes the current footprint.
   - Never re-pick paint deposited in the same dab [S3].
   - Expose a lerp between canvas and Ω as the "wetness" knob.

2. **Bristle-tuft striations along the stroke.**
   - Rasterise the footprint as a height map made of tufts (clumps of bristles), not as a smooth disc.
   - Per-tuft deposit noise is constant along the stroke: hash by tuft ID, not by pixel, so striations are continuous.
   - Use 8–25 tufts per 10 mm hog flat **[est]**, with slow lateral wander.
   - Modulate deposit by load. Chu et al. use a bump texture on the footprint for streaks [S3].

3. **Load depletion leads to broken colour on weave peaks.**
   - Deposit amount = load × contact, where contact = `saturate((footprintDepth − (canvasHeight_peak − H)) / k)`.
   - As load drops, the effective footprint depth shrinks, so only weave crests and dry-paint crests receive paint [S1, S4, S16].
   - Use one function for both dry brush and scumble.

4. **Ploughed edge ridges and an end-of-stroke ridge.**
   - Treat the brush as a bulldozer: move displaced wet volume to the footprint boundary, biased toward the leading edge.
   - At lift-off, dump the accumulated "carried" volume as a ridge.
   - IMPaSTo's `v = ½·v_brush − c∇p` plus conservative advection gives this behaviour [S1]. Corel's "Plow" is the same idea as a single knob [S24].

5. **Heavier, more opaque touch-down.**
   - Front-load the deposit: `deposit *= 1 + a·exp(−s/s0)` over the first few mm of the stroke.
   - Model the load as a reservoir that drains with distance travelled (Procreate's "Charge", Rebelle's "Length", ArtRage's "Loading" [S9, S26, S28]).

6. **Height-field relief lit by a movable raking light with linseed-correct specular.**
   - Normals `n = normalize(−s∇H, 1)`.
   - GGX (or Blinn-Phong) with **F0 ≈ 0.04** (n ≈ 1.5) and **white, light-coloured** specular [S4].
   - Add a light-angle control and a depth-scale control (Rebelle "Impasto Depth", Painter "Amount").
   - Real relief is up to about 1–3 mm [S6, S15], so let the maximum relief reach that scale.

7. **Spatially varying gloss.**
   - Roughness per texel = f(wet oil fraction, thickness, smoothness of the last tool).
   - Knife plateaus and fresh thick paint: low roughness. Dry-brushed areas, thin lean paint, and rag-wiped areas: high roughness.
   - Uniform gloss reads as "plastic" [S6].

8. **Canvas weave showing through thin paint, and hidden by thick paint.**
   - Model a procedural or scanned weave height map with a pitch of **0.3–1.1 mm** (9–36 threads/cm) [S13, S14].
   - Blend the weave into the paint surface with `h·(1+(1−γ(h))·h_canvas)` [S22], so thin paint inherits the weave and thick paint hides it.
   - Keep separate visibility knobs for bare canvas and painted areas, like Rebelle's Paper Texture and Paint Texture [S9a].

9. **Stroke-end shape follows lift speed.**
   - Fast lift: taper per tuft, with each tuft's length jittered, giving a comb or flicked taper.
   - Slow lift: a square or rounded end with an end ridge (cue 4).
   - Round brushes: a tapered point. Filberts: a leaf shape.
   - Drive this from the velocity at lift and the pressure-decay rate.

10. **Pressure-dependent splay and split.**
    - Pressure widens round and filbert marks a lot, flats a little (+10–30 % **[est]**).
    - Pressure increases tuft spacing (splay) and penetration (thinner, more even deposit).
    - With a low load and high pressure, rounds **split into 2–4 sub-tufts** with gaps between them (dry hairs separate, wet hairs clump [S10]).
    - Implement it as tuft offsets driven by bend magnitude, plus clumping strength = wetness.

**Honourable mentions**

- **Palette knife:** a flat plateau with a sharp edge ridge, scraped weave-valley fill (the inverse contact function), and marbled unmixed colour.
- **Rag:** subtractive pickup that is strongest at weave crests.
- **Blender:** levels height and slightly lowers volume, without making striations disappear completely.
- **Kubelka-Munk mixing:** linear RGB predicts brown where real paint makes green [S4 fig. 7.9].

---

## Sources

- **[S1]** Baxter, Wendt, Lin. _IMPaSTo: A Realistic, Interactive Model for Paint_. NPAR 2004.
  - https://gamma.cs.unc.edu/IMPASTO/publications/Baxter-IMPaSTo_Print-NPAR04.pdf
  - HTML version: https://math.vu.nl/~eliens/demo/local/documents/impasto.htm
- **[S2]** IMPaSTo project page, with errata for Eqs. 8–9. https://gamma.cs.unc.edu/IMPASTO/
- **[S3]** Chu, Baxter, Wei, Govindaraju. _Detail-Preserving Paint Modeling for 3D Brushes_. NPAR 2010. https://microsoft.com/en-us/research/wp-content/uploads/2010/06/PaintModel_NPAR_2010.pdf
- **[S4]** Baxter. _Physically-based modeling techniques for interactive digital painting_. PhD dissertation, UNC 2004. https://www.billbaxter.com/dissertation/Baxter-dissertation.pdf
- **[S5]** Baxter, Scheib, Lin, Manocha. _DAB: Interactive Haptic Painting with 3D Virtual Brushes_. SIGGRAPH 2001. https://research.google/pubs/dab-interactive-haptic-painting-with-3d-virtual-brushes/
  - vBRUSH (Baxter & Lin 2004): https://gamma.cs.unc.edu/BRUSH
- **[S6]** Elkhuizen et al. _Gloss, Color and Topography Scanning for Reproducing a Painting's Appearance using 3D printing_. ACM JOCCH 2019. https://arxiv.org/pdf/1910.10836
- **[S7]** Chen, Kim, Ito, Wang. _Wetbrush: GPU-based 3D painting simulation at the bristle level_. SIGGRAPH Asia 2015.
  - https://history.siggraph.org/?p=210425
  - https://developer.nvidia.com/blog/worlds-first-real-time-3d-oil-painting-simulator/
- **[S8]** Chu & Tai. _An Efficient Brush Model for Physically-Based 3D Painting_ (PG 2002), https://cse.hkust.edu.hk/VCB/PG02.pdf
  - _Real-Time Painting with an Expressive Virtual Chinese Brush_ (IEEE CG&A 2004): https://cse.hkust.edu.hk/VCB/
- **[S9a]** Rebelle 8.2 manual, Visual Settings panel. https://escapemotions.com/products/rebelle/manual/8.2/interface/panel-visual-settings/
- **[S9b]** Escape Motions blog, _Rebelle 8 realistic oil shader with soft shadows_, including the comment reply on light direction. https://www.escapemotions.com/blog/rebelle-8-realistic-oil-shader-with-soft-shadows
- **[S9c]** Digital Production, Rebelle 8 RealShader/SoftShadows. https://digitalproduction.com/2025/07/11/oil-gets-real-rebelle-8s-realshader-and-softshadows-put-ray-tracing-on-the-canvas/
- **[S9d]** Rebelle manual, Oil & Acrylic properties. https://escapemotions.com/products/rebelle/manual/8.2/interface/panel-properties/oil/
- **[S9e]** Rebelle manual, Art canvases. https://escapemotions.com/products/rebelle/manual/8.2/starting-painting/art-canvases/
- **[S9f]** Rebelle manual, Dry tool. https://escapemotions.com/products/rebelle/manual/8.2/interface/panel-properties/dry/
- **[S10]** Girshick. _Simulating Chinese Brush Painting: The Parametric Hairy Brush_. SIGGRAPH 2004 poster (dry hairs separate, wet hairs clump). https://history.siggraph.org/wp-content/uploads/2023/01/2004-Poster-022-Girshick_Simulating-Chinese-Brush-Painting-The-Parametric-Hairy-Brush.pdf
- **[S11]** Brush-shape guides.
  - Blick: https://www.dickblick.com/info/brushshape/
  - Opus: https://opusartsupplies.com/blogs/resource-library/a-brush-with-purpose-understanding-brush-shapes-and-the-marks-they-make
  - Artweb: https://blog.artweb.com/how-to/artist-paintbrushes/
- **[S12]** Princeton hog brush listings (head dimensions, flagged and interlocked bristles).
  - https://www.jerrysartarama.com/princeton-snap-9700-natural-bristle-brush-flat-long-handle-sz12
  - https://www.jerrysartarama.com/princeton-ashley-5200-natural-bristle-brush-bright-long-handle-size-1
- **[S13]** _A Study of French Painting Canvases_. JAIC 20(1), 1980. https://cool.culturalheritage.org/jaic/articles/jaic20-01-001_3.html
- **[S14]** MITRA conservation forum, linen thread counts. https://mitra.artcons.artsci.udel.edu/mitra-board/mitra-qa-forum/Linen-used-in-the-19th-century-20240917194853
- **[S15]** Konieczny, _Impasto: painting with texture and thick oil paint_. https://www.martakonieczny.art.pl/text-en-impasto-painting-with-texture-and-thick-oil-paint_2_10_48.html
- **[S16]** Draw Paint Academy, scumbling and dry brush. https://drawpaintacademy.com/scumbling-v2/
  - University of Delaware, paint application: https://www1.udel.edu/artfoundations/beg_painting/techniques.html
- **[S17]** Artweb, palette and painting knives. https://blog.artweb.com/how-to/artists-palette-painting-knives/
- **[S18]** Montcarta, impasto vs palette knife. https://montcarta.com/blogs/art-guide-inspiration/impasto-vs-palette-knife-painting
- **[S19]** Okaichi et al. _A virtual painting knife_. The Visual Computer 24(7), 2008. https://doi.org/10.1007/s00371-008-0257-5
- **[S20]** Wipe-out / subtractive method.
  - https://www.seattleartistleague.com/2016/08/15/the-wipe-out-method/
  - https://blog.milanartinstitute.com/subtractive-underpainting/
- **[S21]** Stuyck, Da, Hadap, Dutré. _Real-Time Oil Painting on Mobile Hardware_. CGF 2017. https://diglib.eg.org/items/d37a6d8c-1ea9-47f0-a39c-49bddbd67e5f/full
- **[S22]** _Differentiable Stroke Planning with Dual Parameterization…_ arXiv 2604.02752 (2026), supplementary §7. https://arxiv.org/pdf/2604.02752
- **[S23]** Corel Painter, Impasto lighting and depth. https://product.corel.com/help/Painter/540215550/Main/EN/Win-Documentation/Corel-Painter-Impasto-lighting-and-depth.html
  - Surface lighting: https://product.corel.com/help/Painter/540235477/707000/EN/Doc/Adjusting_Surface_Lighting.html
- **[S24]** Corel Painter, Adjusting and creating Impasto brushes. https://product.corel.com/help/Painter/540111162/Corel-Painter-en/Corel-Painter-Adjust-and-create-Impasto-brush.html
- **[S25]** ArtRage manual, The Canvas. https://www.artrage.com/manuals/the-canvas/
- **[S26]** ArtRage 6 features. https://www.artrage.com/artrage-6/
  - Oil paint settings: https://www.artrage.com/manuals/natural-media-tools/oil-paint-settings/
- **[S27]** Raking light. https://en.wikipedia.org/wiki/Raking_light
- **[S28]** Procreate Handbook, Brush Studio settings. https://help.procreate.com/procreate/handbook/brushes/brush-studio-settings
