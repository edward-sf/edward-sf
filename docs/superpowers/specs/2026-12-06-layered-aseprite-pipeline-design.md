# Layered Aseprite Asset Pipeline — Design Specification

**Date:** 2026-12-06 (Updated 2026-12-07)
**Status:** Implemented — Approved
**Scope:** Upstream layered asset authoring, lighting, and export pipeline using local Aseprite (`1.3.18.6-arm64`), plus rebuilding the 4 Autumn scenes (`autumn-dawn`, `autumn-day`, `autumn-dusk`, `autumn-night`) on the new pipeline.
**Implementation Note (2026-12-07):** During visual review, procedural blend lightmaps (`build-lightmaps.ts`) and flattened-render slicing (`isolate-layers.ts`) were retired in favor of **Locked Layered Geometry + Bespoke Painterly Time-of-Day Lighting**: clean chroma-keyed source plates (`00-geometry-plates`, using `chroma-key.ts`) establish locked single-plane window geometry, grounded 5-caster/sneaker shadows, and a seamless full-height 2-tier built-in left bookcase (with the left potted plant removed to open up the water-tower window view), followed by 16:9 letterboxed structure-locked relighting passes (`02-relit-interior`, verified via `qa-tools.ts`), pure pixel-aligned exterior skies (`01-sky-view`), cleanly isolated/occluded cat layers (`03-cat`), and natively lit per-mood blink/typing layers (`04-character-anim`).
**Related Spec:** [2026-12-04-seasonal-desk-animation-design.md](./2026-12-04-seasonal-desk-animation-design.md)

---

## 1. Intent & Why

Generating and editing flattened full-room illustrations per time of day repeatedly introduced architectural and continuity defects that are expensive to patch after the fact:
- **Window depth-plane conflict:** the left wooden window jamb met the front edge of the desk while the right jamb sat behind the desk and disappeared halfway down before reaching the sill.
- **Furniture & character drift:** desk-leg stretcher bars appeared inconsistently across times of day, and the programmer's side-profile silhouette drifted between renders.
- **Patch relighting fragility:** typing hands, eye blink, and cat motion patches required manual coordinate re-measurement and approximate color transfer for each flattened render.

Moving to a **single canonical layered `1344×672` Aseprite master** ordered strictly back-to-front solves all three failure modes structurally:
- Every architectural plane (exterior view → back wall & window frame/sill → midground furniture/props → cat → character & chair → foreground desk wing & front legs) exists once on its true physical plane.
- Seasonal and time-of-day variations swap exterior view layers, toggle props/cat poses, and apply depth-clipped painterly lighting passes rather than regenerating the room.
- Animation patches are flattened *through* the active scene lighting inside Aseprite and diff-cropped automatically, guaranteeing pixel-exact alignment and lighting parity.
- Edward stays primarily hands-off: agents and scripts assemble, light, touch up, and export `.aseprite` masters, while Edward reviews rendered previews (and can open the `.aseprite` file directly in Aseprite anytime if he wants to inspect layers or make manual edits).

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
1. Preserve the **`1344×672` painterly art style** and all approved Autumn mood & composition choices (slim true side-profile green office chair, extended walnut desk worktop with open foreground leg and zero bottom stretcher bars, `autumn-dusk`-style sculpted programmer profile, desk-sitting cat for `dawn`/`dusk`, armchair-sleeping cat for `day`/`night`).
2. Fix the **window frame depth-plane bug permanently**: both left and right vertical wooden jambs sit on the same back-wall plane and meet one continuous horizontal window sill behind the desk, credenza, plant, and programmer.
3. Author one canonical master file (`scenes/master/desk-scene.aseprite`) driven by a declarative manifest (`scenes/master/manifest.json`) and local Aseprite batch Lua scripts (`assemble.lua`, `export.lua`).
4. Export deterministic, ready-to-compile scene assets directly into the existing `scenes/bases/<season>-<tod>/` contract (`studio.webp`, `fingers-0..3.png`, `blink.png`, `cat-inhale.png`, `cat-exhale.png`, `meta.json`) with **zero changes required** to the SVG compiler, Cloudflare Worker, or GitHub Actions CI.
5. Rebuild and visually verify all **4 Autumn scenes** (`autumn-dawn`, `autumn-day`, `autumn-dusk`, `autumn-night`) through the new pipeline.

### Non-Goals
- Generating Winter, Spring, Summer, or Holiday artwork in this milestone (this architecture makes them drop-in layer additions in follow-up phases).
- Running Aseprite in GitHub Actions CI (GitHub-hosted Ubuntu runners do not have Aseprite; Aseprite runs locally on macOS and exports committed assets into `scenes/bases/`).
- Changing `src/compiler.ts`, `src/schedule.ts`, `src/worker.ts`, `README.md`, or `assets/desk-loop.svg`.

### Anti-Goals (Failure Modes to Avoid)
- **Paper-cutout look:** isolated layers pasted onto a room with mismatched lighting, harsh halo fringes, or flat uniform tinting instead of cohesive painterly light and contact shadows.
- **Silent overwrite of manual edits:** running export must never clobber edits made directly inside `desk-scene.aseprite`.
- **Bloated git history:** committing dozens of multi-megabyte intermediate binary files unnecessarily.
- **Breaking existing invariants:** compiled SVGs must remain self-contained (zero `<script>`, zero external URLs), `<= 614,400` bytes (600 KB), deterministic, with stationary keyboard transparency on `fingers-0..3.png` and full accessibility/reduced-motion support.

---

## 3. Approaches Considered

| Approach | Summary | Trade-offs |
|---|---|---|
| **1. Single Master + Procedural Blend Lighting** | One neutral-lit `.aseprite` master; time-of-day moods done with simple `MULTIPLY` flat tints + radial `ADD` lamp cones. | Fastest to build and 100% geometry-locked, but risks looking flat or "tinted" compared to rich painterly bounce lighting. |
| **2. Per-Scene Multi-Layer `.aseprite` Files** | Shared structural blueprint, but separately AI-relit interior layers assembled into separate `.aseprite` files per time of day. | Bespoke painted global illumination per time of day, but re-introduces edge/contour drift, 4×–16× cleanup effort, and large binary bloat. |
| **3. Hybrid — Single Master + Per-Depth Painterly Lightmaps *(Selected)*** | One canonical `.aseprite` master (`01`–`06`) for all geometry, paired with per-time-of-day **depth-clipped painterly lighting passes** (`MULTIPLY` ambient/shadow + `ADD`/`SCREEN` lamp bounce and window rim highlights) in `07-lighting`. | Slightly more upfront setup for depth-clipped lightmaps, but delivers rich painterly atmosphere, zero geometry drift, one inspectable master file, and fast seasonal/holiday expansion. |

**Selected:** Approach 3 (Hybrid), chosen by Edward on 2026-12-06.

---

## 4. Constraints

1. **Local Aseprite Binary:** `/Applications/Aseprite.app/Contents/MacOS/aseprite` (verified `Aseprite 1.3.18.6-arm64`). Overridable via `ASEPRITE_BIN` environment variable.
   - Note: On macOS, Aseprite initializes its app support directory (`~/Library/Application Support/Aseprite`) even in `--batch` mode, so CLI invocations from automation require host filesystem access outside a restricted sandbox.
2. **Downstream Pipeline Contract:** `scenes/bases/<season>-<tod>/` must contain:
   - `studio.webp` (`1344×672`, WebP quality 82)
   - `fingers-0.png`..`fingers-3.png` (tight transparent PNGs, stationary keyboard keybed & front bezel masked to alpha `0` in canvas space against `scenes/master/manifest.json`'s `stationaryKeyboard` region)
   - `blink.png`, `cat-inhale.png`, `cat-exhale.png` (tight transparent PNGs matching `meta.json` `patches` rects)
   - `meta.json` (`title`, `desc`, `steamEnabled`, `ambient`, `glassClipPath`, `glassScale`, `monitorMatrix`, `steamOrigin`, `patches`)
3. **SVG Budget:** Every compiled SVG in `dist/scenes/` must remain `<= 614,400` bytes (600 KB) and pass `npm run build:scenes`, `npm run typecheck`, and `npm test`.
4. **Canvas & Coordinate Space:**
   - Master canvas: `1344×672` RGBA (`ColorMode.RGB`).
   - `glassScale`: `0.7576099210822999` (preserving compatibility with `src/ambient.ts` star/bird/leaf/cloud/steam coordinates in `1774×887` vector space).

---

## 5. Layer Architecture & Depth Planes (`desk-scene.aseprite`)

Layers are strictly ordered back-to-front inside `scenes/master/desk-scene.aseprite`. Every group and layer name is stable and referenced by `scenes/master/manifest.json`.

```text
TOP (rendered last / closest to viewer)
├── 07-lighting/                        [Group — one time-of-day subgroup active per preset]
│   ├── dawn/
│   │   ├── ambient-multiply            [MULTIPLY — interior-masked cool misty morning shadow]
│   │   ├── lamp-bounce-add             [ADDITION/SCREEN — warm brass lamp cone & bounce on desk/wall/jamb/character]
│   │   └── window-rim-screen           [SCREEN — peach-lavender sunrise rim on arch, plant, hair, sweater back]
│   ├── day/
│   │   ├── ambient-multiply            [MULTIPLY — light crisp interior shadow]
│   │   └── window-rim-screen           [SCREEN — bright daylight bounce on arch, plant, desk, hair]
│   ├── dusk/
│   │   ├── ambient-multiply            [MULTIPLY — deep cozy sunset interior shadow]
│   │   ├── lamp-bounce-add             [ADDITION/SCREEN — warm golden lamp cone & bounce]
│   │   └── window-rim-screen           [SCREEN — amber sunset rim on arch, plant, hair, chair]
│   └── night/
│       ├── ambient-multiply            [MULTIPLY — deep slate-indigo night interior shadow]
│       ├── lamp-bounce-add             [ADDITION/SCREEN — strong warm tungsten lamp pool & bounce]
│       └── window-rim-screen           [SCREEN — subtle cool moonlight rim on arch & plant]
├── 06-foreground-desk/                 [Group — physically IN FRONT of programmer's lap/legs]
│   ├── desk-front-wing                 [extended walnut worktop front edge + front-left & front-right open vertical legs; zero stretcher bars]
│   └── desk-contact-shadow             [MULTIPLY — soft shadow cast onto rug/floor beneath front legs]
├── 05-character/                       [Group — programmer & chair, locked once]
│   ├── chair-and-body                  [slim true side-profile green office chair + programmer body/head/forearms to wrists, dusk-locked sculpted face profile, jeans, sneakers]
│   ├── hands-rest                      [enabled at rest; resting hands on keyboard; hidden when exporting anim-fingers-0..3 so lifted fingers never leave ghosted resting fingers underneath]
│   ├── anim-blink                      [hidden at rest; closed eyelid cel]
│   ├── anim-fingers-0                  [hidden at rest; typing hand pose 0]
│   ├── anim-fingers-1                  [hidden at rest; typing hand pose 1]
│   ├── anim-fingers-2                  [hidden at rest; typing hand pose 2]
│   └── anim-fingers-3                  [hidden at rest; typing hand pose 3]
├── 04-cat/                             [Group — one variant subgroup active per preset]
│   ├── desk-sitting/                   [enabled for dawn & dusk]
│   │   ├── rest                        [tuxedo cat sitting on left credenza wing facing window]
│   │   ├── anim-inhale                 [hidden at rest; gentle mid tail sway]
│   │   └── anim-exhale                 [hidden at rest; peak tail sway]
│   └── chair-sleeping/                 [enabled for day & night]
│       ├── rest                        [tuxedo cat curled asleep on cognac armchair]
│       ├── anim-inhale                 [hidden at rest; gentle mid chest/back rise]
│       └── anim-exhale                 [hidden at rest; peak chest/back rise]
├── 03-midground-furniture/             [Group — rests IN FRONT of window sill & back wall]
│   ├── armchair                        [cognac tufted leather armchair]
│   ├── desk-and-credenza               [left built-in credenza/bookshelf/drawers + main desk back surface + back-right open leg]
│   ├── desk-props                      [monitor + stand, stationary keyboard, wireless mouse, teal mug, brass lamp body, sill books, potted plant]
│   └── lamp-bulb-on                    [enabled for dawn, dusk, night; glowing warm filament bulb + inner shade reflection]
├── 02-room-shell/                      [Group — ONE single back-wall architectural plane]
│   ├── room-wall-and-floor             [back plaster wall, baseboard, hardwood floor, Persian rug, wall print, upper shelf + books + radio + shelf plant]
│   └── window-frame-and-sill           [arched wooden window casing, 3×3 mullions, symmetric left & right vertical jambs meeting ONE continuous horizontal bottom sill; transparent glass cutouts]
└── 01-sky-view/                        [Group — one exterior plate active per preset; visible through transparent glass cutouts]
    ├── autumn-dawn                     [soft misty peach-and-lavender sunrise over snow-capped peak, evergreens, water tower, town]
    ├── autumn-day                      [crisp sunny blue sky + soft clouds over PNW autumn mountains & town]
    ├── autumn-dusk                     [warm amber-coral sunset over PNW mountains & town]
    └── autumn-night                    [deep slate-indigo starless night sky + lit warm town windows; SVG stars/moon layered in compiler]
BOTTOM (rendered first / farthest from viewer)
```

### Architectural Invariants Enforced by This Stack
1. **Single Window Plane:** Both the left jamb and right jamb live inside `02-room-shell/window-frame-and-sill` and terminate identically on the continuous horizontal window sill behind the credenza (`y_sill`).
2. **Correct Overlap Order:** The potted plant and sill books (`03-midground-furniture`) sit *in front of* the left window jamb and sill; the programmer (`05-character`) sits *in front of* the right window jamb and sill; the extended walnut desk front wing and front-left leg (`06-foreground-desk`) sit *in front of* the programmer's lap, knees, and legs.
3. **Depth-Clipped Lighting:** Every layer in `07-lighting/<tod>/` is pre-masked against the combined interior alpha of `02`–`06` (excluding the 9 window glass cutouts), and lamp-bounce passes are additionally masked to surfaces actually facing the brass lamp (back wall, right jamb, desktop, keyboard, monitor bevel, programmer front/face, armchair edge) so light never bleeds into the sky outside or through solid occluders.

---

## 6. Layer Production & Isolation Strategy

Asset production runs interactively in the authoring session using the built-in `image-generator` subagent (no external image-generation SDKs or API credentials are added to the repository or `package.json`) paired with local Node/`sharp` scripts for orthographic blueprint rendering, chroma-key/background isolation, edge despill, and lightmap generation. The 4 existing Autumn bases currently in the working tree (`scenes/bases/autumn-{dawn,day,dusk,night}/studio.webp`) serve as the approved mood and color-script references for `dawn`, `day`, `dusk`, and `night`.

Because image generation produces opaque rasters rather than native RGBA layers, layers are created through a controlled blueprint-and-isolation workflow before assembly into Aseprite:

1. **Orthographic Architectural Blueprint (`1344×672`):**
   - Generate a clean programmatic guide image fixing exact coordinates for the window arch, symmetric left/right jambs, continuous horizontal sill (`y_sill`), 3×3 mullions, left credenza, desk worktop, open legs (no stretchers), armchair, monitor, lamp, mug, keyboard, and character/cat placements.
   - All generated plates reference this single blueprint so scale, horizon line, and perspective match across layers.
2. **`02-room-shell` (Empty Room Plate with Chroma-Key Glass):**
   - Generate the empty study room (no programmer, chair, cat, or front desk wing) via `image-generator` conditioned on the blueprint, with a flat bright chroma-green (`#00FF00`) fill strictly inside the 9 window panes.
   - Extract the 9 glass cutouts via chroma-key + green edge despill, yielding crisp transparent glass openings AND a binary `glass-mask.png` used for both lightmap masking and `#glass` SVG clipPath generation.
   - Verify visually that left and right vertical jambs are symmetric and meet the continuous bottom sill cleanly on the same back-wall plane.
3. **`01-sky-view` (4 Exterior Backdrop Plates):**
   - Generate pure exterior landscapes via `image-generator` for `autumn-dawn`, `autumn-day`, `autumn-dusk`, and `autumn-night` locked to one shared mountain/town/water-tower composition (zero interior wood or mullions).
4. **`03-midground-furniture` & `06-foreground-desk`:**
   - Separate the left credenza, potted plant, desk props, and armchair cleanly from the empty-room plate (plus clean isolated prop plates where needed), and isolate the foreground desk edge + front-left/front-right vertical legs onto `06-foreground-desk` along crisp walnut edges with soft rug contact shadows.
   - Record the exact canvas-space stationary keyboard region (`stationaryKeyboardBounds` / mask from `03-midground-furniture/desk-props`) in `scenes/master/manifest.json` so hand-pose exports and tests enforce zero keyboard movement without coupling to legacy `165×66` patch dimensions.
5. **`05-character` & `04-cat`:**
   - Generate the slim-backrest green office chair + programmer (matching the approved `autumn-dusk` sculpted face profile) via `image-generator` on a clean contrasting backdrop; isolate with alpha extraction + edge despill.
   - Separate resting hands cleanly onto `05-character/hands-rest` (with `chair-and-body` ending cleanly at the sweater cuffs/wrists) so `anim-fingers-0..3` are clean transparent hand sprites that replace `hands-rest` without leaving ghosted resting fingers underneath.
   - Isolate both tuxedo cat variants (`desk-sitting` facing window; `chair-sleeping` curled on cushion) as clean RGBA sprites (`rest`), and synthesize `anim-inhale` and `anim-exhale` via seamless inverse-mapped warps directly from each cat's own `rest` sprite.
   - Align `anim-blink` directly on `05-character`, and mask `anim-fingers-0..3` against the canvas-space stationary keyboard region so the keyboard remains 100% motionless.
6. **`07-lighting` (Per-Time-of-Day Painterly Lightmaps):**
   - For each of `dawn`, `day`, `dusk`, and `night`, derive depth-clipped `ambient-multiply`, `lamp-bounce-add` (omitted on `day`), and `window-rim-screen` RGBA PNGs via local Node/`sharp` scripts guided by the color/luminance ratios of our 4 approved Autumn mood references (`scenes/bases/autumn-*/studio.webp`), masked per layer silhouette (`02`–`06`) so contact shadows, rim lights, and warm desk-lamp bounce feel cohesive and hand-painted.
   - Every layer plate is visually inspected before assembly, and each flattened time-of-day render is visually inspected after Aseprite export.

---

## 7. Aseprite Tooling & Export Pipeline

### Directory Layout
```text
scenes/
├── master/
│   ├── manifest.json                 # Committed: layer hierarchy, blend modes, presets, meta/patch config
│   ├── desk-scene.aseprite           # Master layered Aseprite file (local/gitignored — see Section 8)
│   └── layers/                       # Source RGBA layer PNGs (local/gitignored — see Section 8)
│       ├── 01-sky-view/*.png
│       ├── 02-room-shell/*.png
│       ├── 03-midground-furniture/*.png
│       ├── 04-cat/{desk-sitting,chair-sleeping}/*.png
│       ├── 05-character/*.png
│       ├── 06-foreground-desk/*.png
│       └── 07-lighting/{dawn,day,dusk,night}/*.png
└── bases/
    └── autumn-{dawn,day,dusk,night}/ # Committed: exported by `npm run export:aseprite` for CI & compiler
scripts/
├── aseprite/
│   ├── assemble.lua                  # Builds/updates desk-scene.aseprite from manifest.json + layers/*.png
│   └── export.lua                    # Applies scene preset toggles & exports flattened rest + pose PNGs
├── assemble-aseprite.ts              # CLI wrapper (`npm run assemble:aseprite`)
└── export-aseprite.ts                # CLI wrapper (`npm run export:aseprite`): WebP encode, diff-crop patches, meta.json
```

### Manifest Schema (`scenes/master/manifest.json`)
Declares:
- `canvas`: `{ width: 1344, height: 672 }`
- `stationaryKeyboard`: canvas-space polygon/rect (or region list) identifying the stationary keyboard keybed & front bezel on `03-midground-furniture/desk-props`, used by both `export-aseprite.ts` and tests to enforce zero opaque keyboard pixels in `fingers-0..3.png`.
- `layers`: ordered tree of groups and leaf layers, each with `{ path, file, blendMode, opacity, visibleByDefault }` (blend modes mapped to Aseprite `BlendMode`: `normal`, `multiply`, `addition`, `screen`, `soft_light`, `overlay`).
- `scenes`: map keyed by `<season>-<timeOfDay>` (e.g. `autumn-dawn`), specifying:
  - `show`: list of layer paths to enable for the rest frame (e.g., `01-sky-view/autumn-dawn`, `04-cat/desk-sitting/rest`, `05-character/hands-rest`, `03-midground-furniture/lamp-bulb-on`, `07-lighting/dawn`).
  - `animations`: map of patch groups (`fingers`, `blink`, `cat`), each declaring a shared ROI (`roi`) and an array of poses where every pose has a uniform `{ name, show: string[], hide: string[] }` toggle contract (e.g., `fingers-0` sets `hide: ["05-character/hands-rest"]`, `show: ["05-character/anim-fingers-0"]`; `cat-inhale` sets `hide: ["04-cat/desk-sitting/rest"]`, `show: ["04-cat/desk-sitting/anim-inhale"]`; `blink` sets `hide: []`, `show: ["05-character/anim-blink"]`).
  - `meta`: `title`, `desc`, `ambient`, `steamEnabled`, `monitorMatrix`, `steamOrigin`, `glassClipPath` (or reference to auto-traced glass mask polygon per cat variant).

### Two Distinct Commands (Preserving Manual Edits)
1. **`npm run assemble:aseprite`** (`scripts/assemble-aseprite.ts` → `aseprite -b --script scripts/aseprite/assemble.lua`):
   - Creates `scenes/master/desk-scene.aseprite` from `manifest.json` and `scenes/master/layers/*.png`.
   - Refuses to overwrite an existing `desk-scene.aseprite` unless `--force` is passed (or updates only specified `--layer <path>`), protecting any manual tweaks made in the Aseprite GUI.
2. **`npm run export:aseprite [-- --scene <key>]`** (`scripts/export-aseprite.ts` → `aseprite -b --script scripts/aseprite/export.lua`):
   - Reads directly from `scenes/master/desk-scene.aseprite` (the single source of truth — manual GUI tweaks flow straight into export!).
   - For each requested scene preset:
     1. In Aseprite Lua (`export.lua`), hides all variant/animation layers, enables the preset's `show` layers, and saves the flattened rest frame PNG to a temp directory.
     2. For each animation pose (`fingers-0..3`, `blink`, `cat-inhale`, `cat-exhale`), applies the pose's general `hide` and `show` layer lists on top of the scene's rest visibility state, flattens **through `07-lighting`**, and saves the flattened pose PNG to the temp directory.
     3. In Node (`export-aseprite.ts`), using `sharp` and existing diff-crop logic (`scripts/slice-patches.ts`):
        - Encodes the flattened rest frame → `scenes/bases/<key>/studio.webp` (WebP q82).
        - Diff-crops each flattened pose frame against the rest frame within its declared `roi` → tight transparent PNGs (`fingers-0..3.png`, `blink.png`, `cat-inhale.png`, `cat-exhale.png`), zeroing any alpha inside the canvas-space `stationaryKeyboard` region on `fingers-0..3.png`.
        - Writes `scenes/bases/<key>/meta.json` with exact exported patch rectangles and verified metadata.
   - Deterministic output: identical `.aseprite` input produces byte-identical `studio.webp`, patch PNGs, and `meta.json`.

### `#glass` ClipPath Generation
- Because `02-room-shell/window-frame-and-sill` has true transparent glass cutouts and all foreground occluders (`03` plant leaves, `04` desk-sitting cat, `05` programmer + chair) live on separate RGBA layers, the exact unobstructed glass mask for each preset (`cat-on-desk` vs `cat-in-chair`) is computed directly by subtracting the alpha of `03`+`04`+`05` from `02`'s glass alpha mask!
- A helper utility traces/simplifies that mask into `1774×887` (`1 / glassScale`) SVG path commands and validates zero overlap with mullions or foreground occluders.

---

## 8. Engineering Calls Made in This Spec

The following technical choices are settled here (flag any you'd like changed):
1. **Git hygiene for binary master assets:** Keep `scenes/master/manifest.json` and all scripts committed in Git, while adding `scenes/master/desk-scene.aseprite` and `scenes/master/layers/` to `.gitignore` so ~20–30 MB of binary layer churn stays out of Git history (with `scenes/bases/<season>-<tod>/` remaining committed for CI). *(Alternative: commit `desk-scene.aseprite` if you prefer Git backup of the master file.)*
2. **Patch extraction via Aseprite flatten + Node diff-crop:** Rather than exporting raw unlit animation layers and trying to re-apply blend modes in Node, `export.lua` flattens each pose through Aseprite's own rendering engine (including `07-lighting`) and Node diff-crops against the rest frame. This guarantees 100% blend-mode accuracy and reuses our tested `slice-patches` diff-crop pipeline alongside canvas-space `stationaryKeyboard` masking.
3. **Single-frame sprite + layer visibility presets (rather than multi-frame timeline for seasons):** Keep `desk-scene.aseprite` as a 1-frame sprite with named layer groups for scenes/variants/poses rather than packing 16 scenes × 8 poses into timeline frames. This makes opening the file in Aseprite intuitive (toggle eyes in the layer tree to preview any scene or animation pose).
4. **Separate `hands-rest` layer + uniform per-pose `show`/`hide` toggles:** Split resting hands off `05-character/chair-and-body` into `05-character/hands-rest` and give every animation pose in `manifest.json` a uniform `{ show, hide }` list. That avoids ghosted resting fingers when a pose lifts a hand and keeps `export.lua` free of layer-specific special cases.
5. **Canvas-space stationary keyboard check:** Update `tests/extract-baseline.test.ts` so legacy `165×66` `extractBaseline` unit tests keep testing `isStationaryKeyboardPixel`, while the Autumn scene assertion verifies zero opaque keyboard pixels in **canvas space** against `scenes/master/manifest.json`'s `stationaryKeyboard` region + each scene's `meta.json` `patches.fingers` rect — letting `fingers-0..3.png` be genuinely tight diff-crops without cropping off fingertips.

---

## 9. Verification & Acceptance Criteria

Before completing the Autumn quartet milestone:
1. **Unit & Contract Tests (`npm test`):**
   - Manifest validation tests (valid layer paths, valid blend modes, valid scene presets).
   - Export pipeline tests (using a synthetic lightweight fixture or dry-run diff-crop unit tests that run in CI *without* requiring Aseprite installed, plus an optional local integration check skipped when `ASEPRITE_BIN` is unavailable).
   - Existing `compiler.test.ts`, `extract-baseline.test.ts` (including stationary keyboard check across all 4 Autumn scenes), `preview-gallery.test.ts`, `schedule.test.ts`, and `worker.test.ts` all pass.
2. **Visual Verification (Reviewed by Both Agent & Edward):**
   - Both left and right wooden window jambs sit cleanly on the back-wall plane and meet the continuous horizontal window sill behind the desk, plant, and programmer across all 4 Autumn scenes.
   - Zero bottom desk-leg stretcher bars across all 4 scenes; extended foreground desk wing overlaps cleanly in front of the programmer's legs.
   - Face profile, chair silhouette, and desk geometry are 100% identical across `dawn`, `day`, `dusk`, and `night`.
   - Painterly lighting matches each time-of-day mood (lamp ON + desk cat on `dawn`/`dusk`; lamp OFF + sleeping cat on `day`; lamp ON + sleeping cat + lit town windows on `night`) with zero cutout halos or sky bleed.
   - Animations (`fingers-0..3`, `blink`, `cat-inhale/exhale`, monitor typing, mug steam, window ambient vectors clipped cleanly to `#glass`) look smooth and seam-free in `dist/preview/index.html`.
3. **Full Build & Budget Check:** `npm run build:scenes && npm run typecheck && npm test` passes with every compiled SVG `<= 614,400` bytes.

---

## 10. Left to the Builder (Implementation Plan Details)
- Exact Lua API helper idioms for `Aseprite 1.3.18.6` (recursive group lookup, `app.params` parsing, temp file cleanup).
- Exact diff-crop threshold and padding tuning for `fingers`, `blink`, and `cat` poses so patch dimensions stay tight and well under the 600 KB SVG budget.
- Exact contour simplification tolerance when deriving `#glass` SVG paths from the layered alpha mask.
- Exact chroma-key despill parameters and lighting-pass opacity/blend-mode tuning during visual iteration on the 4 Autumn scenes.
