This is a tool for turning a picture of wood into an STL (suitable for the PrusaSlicer ColorMix feature) and it is vibecoded, including the rest of this README, but I found it pretty usable. The two things to play around with are the mask extraction parameters (I found it more helpful to aim for a sparse mask with large patches of black and white, rather than a structured texture) and the slope in the STL generation step (here I believe sparse mask -> lower slope, structured mask -> higher slope). When printed with ColorMix, I particularly like using a 2:1 layer ratio (65% vs 35% of the two extruders) for a genuine woody look.

# Wood Grain Studio

**Live tool: [fojtikvit.github.io/Wood-grain-texture-to-STL](https://fojtikvit.github.io/Wood-grain-texture-to-STL/)**

[![Wood Grain Studio: grain mask on the left, ColorMix print preview on the right](docs/screenshot.png)](https://fojtikvit.github.io/Wood-grain-texture-to-STL/)

It exists in two forms that compute exactly the same thing:

- a **web app** that runs entirely in the browser, with live previews and one-click hand-off to Prusa's slicers;
- the original **Python command line tool**, `woodtex`.

## How it works

1. **Photo → mask.** Grayscale → illumination flattening → local contrast (CLAHE) → denoise → threshold →
   cleanup. The result is a black and white mask where black is dark grain.
2. **Mask → relief.** Every point's height depends only on its distance to the nearest grain contour, in
   millimetres:

   ```
   z = base + A + A · tanh(slope · d / A)
   ```

   `d` is the signed distance (positive inside the dark grain), `slope` the mm of height gained per mm of
   distance, `A` the saturation amplitude. Contours sit in the middle of the texture band, wide areas flatten
   into plateaus and valleys, and a thin line only becomes a shallow groove, never a fragile wall. Nothing is
   normalised per image, so the same local width always gives the same depth.
3. **Relief → wood.** ColorMix prints the layers of the slab alternately in two filaments. The sloping relief
   cuts through those layers, so they surface as contour lines that follow the grain.

## Web app

Open the [live tool](https://fojtikvit.github.io/Wood-grain-texture-to-STL/), drop in a photo of wood (or press
**New sample** for a generated one) and tune the four groups on the left:

| group | what to do |
|---|---|
| **Photo** | Choose, drop or paste an image; rotate it; pick the working resolution. |
| **Grain mask** | Pick a threshold method and clean the mask. *Drop thin features* is the most useful cleanup: it removes hairlines while thick bands keep their exact shape. Press and hold the mask to compare it with the photo. |
| **Relief** | Width, base thickness, relief amplitude, slope, which side is raised, and mesh detail. |
| **ColorMix** | The two filament colours, their ratio and the layer height. |

The **print preview** colours every layer with the filament that prints it. The layer order is computed with the
same algorithm PrusaSlicer uses to turn a ratio into a repeating layer cycle (65 : 35 becomes filament 1, 2, 1),
so the pattern on screen is the pattern you get, provided you slice with the previewed layer height.

### Export

| button | result |
|---|---|
| **Download STL** | Binary STL of the slab. Assign a ColorMix filament in the slicer yourself. |
| **Download 3MF** | The slab with both filaments and their mix already assigned (see below). |
| **Print with EasyPrint** | Uploads that 3MF to Prusa and opens it in [EasyPrint](https://www.printables.com/slice), from where it can go to a printer through Prusa Connect. |
| **Open in PrusaSlicer** | Uploads that 3MF and opens it in the installed desktop PrusaSlicer through its `prusaslicer://` link. Desktop only. |
| **More…** | Mask PNG, height map PNG, print preview PNG, 3MF without ColorMix. |

Everything is computed on your device. Nothing leaves it unless you press one of the two Prusa buttons, and then
only the generated 3MF is sent, to Prusa's anonymous
[import endpoint](https://slicer.printables.com/developers/import). No account, backend or API key is involved on
this side; EasyPrint may ask you to sign in. Uploads are limited to 100 MB and the hand-off links expire after 30
minutes. If the browser blocks the automatic hand-off, the dialog keeps a link you can click.

### The 3MF

The archive is printer-neutral: it contains no printer, print or filament presets.

- `3D/3dmodel.model` holds the mesh. Every triangle is painted with extruder 3 through
  `slic3rpe:mmu_segmentation`.
- `Metadata/Prusa_Slicer_full_spectrum.json` declares extruders 1 and 2 as the two physical filaments and
  extruder 3 as their ColorMix blend with the chosen ratio.
- `Metadata/thumbnail.png` is a small print preview.

Painting is used instead of a plain object extruder number because PrusaSlicer renumbers painted ColorMix
extruders when the printer has more tools than the file (on a five-tool XL the mix becomes extruder 6); a plain
extruder number would silently point at a physical tool. ColorMix needs a multi-tool or MMU printer and a slicer
that supports it (PrusaSlicer 2.9.6 or newer, or EasyPrint). Older PrusaSlicer versions open the file as ordinary
geometry.

### Run it locally

Requires Node.js 20.19+ (22.12+ or 24 recommended).

```bash
cd web
npm install
npm run dev        # development server
npm test           # unit tests
npm run build      # production build in web/dist
```

`npm run test:browser` drives the production build in headless Chromium (pipeline, 3D preview, downloads, a
mocked Prusa hand-off, phone layout). It needs a browser once: `npx playwright install chromium-headless-shell`.

### Publish on GitHub Pages

[.github/workflows/deploy.yml](.github/workflows/deploy.yml) tests, builds and publishes `web/` on every push to
`main`. One-time setup: in the repository open **Settings → Pages → Build and deployment** and set **Source** to
**GitHub Actions**, then push or run the workflow from the Actions tab. The build uses relative asset URLs, so it
works under `/<repository>/`, on a custom domain or in a fork without configuration.

For EasyPrint to show a clickable link back to the tool, Prusa has to allow-list the site's URL; see the
*Attribution link allow-list* section of their [import documentation](https://slicer.printables.com/developers/import).

### Layout

```
web/index.html           page markup
web/src/core/            the algorithms, plain JavaScript without DOM access
  filters.js             Gaussian blur, quantiles, resize
  clahe.js               contrast limited adaptive histogram equalisation
  threshold.js           Otsu, local, Sauvola
  morphology.js          distance transform, labelling, cleanup
  extract.js             step 1: photo -> mask
  relief.js              step 2: mask -> heights
  mesh.js                step 3: heights -> watertight slab, binary STL
  threemf.js             3MF with ColorMix metadata
  colormix.js            layer cycle and blend colour
  sample.js              procedural wood textures
web/src/pipeline.js      staged pipeline with caching, runs in a Web Worker
web/src/viewer.js        three.js preview with the per-layer colouring shader
web/src/prusa.js         EasyPrint / PrusaSlicer hand-off
web/src/main.js          application state and UI wiring
web/tests/               unit tests, Python parity fixtures, browser smoke test
```

The JavaScript in `web/src/core` is a port of the Python package below and is tested against it:
`web/tests/fixtures/make_fixtures.py` stores the Python results for a test image and `parity.test.js` requires the
port to reproduce them.

## Command line tool

```bash
uv sync            # numpy, scipy, scikit-image, pillow (+ pytest, trimesh for the tests)
uv run woodtex --help
uv run pytest
```

```bash
# step 1: photo -> mask (tweak the extraction, look at the PNG, repeat)
uv run woodtex extract plank.jpg -o output/plank_mask.png --method otsu --min-radius 5

# steps 2+3: mask -> STL (100 mm wide, 2 mm base, texture band of 2 x 1 mm)
uv run woodtex mesh output/plank_mask.png -o output/plank.stl --slope 0.5 --relief 1

# or everything at once
uv run woodtex run plank.jpg --out-dir output --min-radius 5 --slope 0.5 --relief 1
```

`mesh`/`run` also write `<name>_height.png` (16-bit height map) and `<name>_shade.png` (hill-shaded preview,
slopes exaggerated 4x) next to the STL.

### Step 1: texture extraction

| flag | default | web app | meaning |
|---|---|---|---|
| `--method otsu\|local\|sauvola\|quantile` | `otsu` | Threshold | global Otsu gives clean band-like regions; `local`/`sauvola` are adaptive and catch finer lines but are noisier; `quantile` keeps the darkest `--fill` fraction |
| `--flatten-sigma` | 5 % of short side | Even out lighting | subtract a very wide blur to remove vignetting / plank-to-plank brightness changes (0 = off) |
| `--no-clahe` | off | Boost local contrast | disable the local contrast enhancement |
| `--blur` | 1.0 | Denoise | denoising Gaussian sigma (px); raise to 2–3 for noisy, porous wood |
| `--min-area` | max(16, 1e-4·H·W) | Advanced → speck size | remove components and holes smaller than this many px |
| `--min-radius` | 0 (web: 5) | Drop thin features | remove components (ink and background gaps) that contain no disk of this radius, i.e. are narrow everywhere: long thin lines go, thick regions keep their exact shape |
| `--clean-radius` | 0 | Smooth edges | binary opening + closing radius; smooths ragged edges and trims thin protrusions off thick regions |
| `--min-fill` / `--max-fill` | 0.15 / 0.85 | fixed | safeguard: if the method leaves a dark fraction outside this range, fall back to a quantile threshold at `--fill` so the mask is never almost all black or all white |
| `--invert-mask` | off | Swap dark and light | swap ink and background |
| `--max-size` | – | Working resolution | downscale big photos before processing |

The log on stderr shows the threshold used and the final dark fraction (in the web app: hover the line under the
mask).

### Steps 2 + 3: relief and mesh

| flag | default | web app | meaning |
|---|---|---|---|
| `--width-mm` | 100 | Width | model width; the depth follows the image aspect ratio |
| `--base-mm` | 2 | Base thickness | flat slab under the texture |
| `--slope` | 0.5 | Slope | mm of height per mm of distance; higher = sharper, deeper lines |
| `--relief` | 1 | Relief amplitude | saturation amplitude in mm; the texture band is 2× this |
| `--invert` | off | Raised part | raise the light background instead of the dark grain |
| `--mesh-size` | 400 | Mesh detail | longest side of the mesh grid in vertices (0 = image resolution); triangles ≈ 2·W·H |

The STL is binary, watertight (top grid, four walls, fan-triangulated bottom, outward winding) and oriented so the
texture is not mirrored when viewed from above.

## Tuning tips

* Look at the mask before meshing; it is the whole texture. A *Drop thin features* / `--min-radius` of 5 is a
  good first cleanup for photos around 400–1000 px wide: it keeps the grain bands and drops hairlines and specks.
* The slope sets how sharply the surface rises away from a contour. Around 0.25 suits bold, knotty grain with
  wide bands; 0.75 suits dense, straight grain whose bands are only a few pixels wide and would otherwise barely
  leave the middle of the band.
* The relief amplitude sets the plateau depth; the base thickness only adds material underneath.
* Fine grain needs a wide print: at 100 mm width a 700 px photo has about 0.14 mm per pixel, so a 2 px line is
  thinner than a nozzle. The web app shows the printed size next to the pixel settings.
* The number of contour lines across a slope is the relief height divided by the layer height: a 2 mm texture
  band at 0.2 mm layers shows ten layers.

## Credits and license

The two halves of this repository have different licenses:

- The **Python command line tool** (`src/`, `tests/`, `pyproject.toml`) is public domain, see [LICENSE](LICENSE)
  (The Unlicense). Do whatever you like with it.
- The **web app** (everything under `web/`) is licensed under the GNU Affero General Public License, version 3,
  see [web/LICENSE](web/LICENSE). It has to be, because it contains code ported from PrusaSlicer. If you host a
  modified copy, publish your source and keep a link to it in the app.

Third-party parts of the web app; the full notices are in
[web/public/THIRD-PARTY-NOTICES.txt](web/public/THIRD-PARTY-NOTICES.txt) and ship with the site:

- The blend-colour prediction in `web/src/core/colormix.js` is ported from
  [prusa-fdm-mixer](https://github.com/prusa-research/prusa-fdm-mixer) (MIT, © Ondrej Bartas, Prusa Research
  s.r.o. and contributors).
- The two layer-cycle functions in the same file (`quantiseCounts`, `buildCycle`) are ported from
  [PrusaSlicer](https://github.com/prusa3d/PrusaSlicer) 2.9.6 (AGPL-3.0, © Prusa Research and contributors).
- The CLAHE code is a port of scikit-image's implementation (BSD-3-Clause), itself adapted from Karel
  Zuiderveld's Graphics Gems IV code.
- The EasyPrint and PrusaSlicer button artwork is Prusa's, taken from their import documentation. This project
  is not affiliated with Prusa Research.
- The 3MF layout and the hand-off flow were informed by Kryštof Kohout's ColorMix tools (MIT).
- The app bundles [three.js](https://threejs.org/) (MIT) and [fflate](https://github.com/101arrowz/fflate) (MIT).
