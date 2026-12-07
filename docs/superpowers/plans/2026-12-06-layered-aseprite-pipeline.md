# Layered Aseprite Asset Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local Aseprite (`1.3.18.6`) layered assembly and export pipeline with one canonical `1344×672` back-to-front master (`scenes/master/desk-scene.aseprite`) and depth-clipped painterly lightmaps, then rebuild and verify all 4 Autumn scenes (`autumn-dawn`, `autumn-day`, `autumn-dusk`, `autumn-night`) cleanly on the new pipeline.

**Architecture:** Isolated `1344×672` RGBA painterly layers (`01-sky-view` through `07-lighting`) are defined in `scenes/master/manifest.json` and assembled into a single 1-frame `.aseprite` master via `aseprite -b --script scripts/aseprite/assemble.lua`. Exporting runs `scripts/aseprite/export.lua` directly on `desk-scene.aseprite` to flatten each scene's rest frame and `{ show, hide }` animation poses *through* Aseprite's own blend-mode lighting stack, then Node/`sharp` encodes `studio.webp`, diff-crops tight transparent patches with canvas-space stationary keyboard masking, derives exact `#glass` clipPaths, and writes `scenes/bases/<season>-<tod>/` for the existing Phase 1 SVG compiler and Cloudflare Worker.

**Tech Stack:** TypeScript (`tsx`, `vitest`, `sharp`), Aseprite `1.3.18.6-arm64` CLI + Lua 5.4 scripting API, existing `scripts/slice-patches.ts` and `src/compiler.ts`.

**Spec:** [docs/superpowers/specs/2026-12-06-layered-aseprite-pipeline-design.md](../specs/2026-12-06-layered-aseprite-pipeline-design.md)

## Global Constraints

- Canvas is fixed at `1344×672` RGBA (`ColorMode.RGB`), `glassScale` is `0.7576099210822999` (`1774×887` vector space).
- Local Aseprite binary defaults to `/Applications/Aseprite.app/Contents/MacOS/aseprite` (overridable via `ASEPRITE_BIN`); on macOS CLI invocations require host filesystem access outside a restricted sandbox (`BypassSandbox: true`).
- CI (`npm run build:scenes`, `npm run typecheck`, `npm test`) must pass with **zero Aseprite binary dependency** and **zero external image-generation SDKs/API keys** in `package.json`.
- Exported `scenes/bases/<season>-<tod>/` files (`studio.webp` at WebP q82, `fingers-0..3.png`, `blink.png`, `cat-inhale.png`, `cat-exhale.png`, `meta.json`) are committed to Git; `scenes/master/desk-scene.aseprite` and `scenes/master/layers/` are gitignored; `scenes/master/manifest.json` and all scripts are committed.
- Every compiled SVG in `dist/scenes/` must remain self-contained (zero `<script>`, zero external URLs), `<= 614,400` bytes (600 KB), deterministic, with zero opaque stationary keyboard pixels in `fingers-0..3.png`.
- Do **not** modify `src/compiler.ts`, `src/schedule.ts`, `src/worker.ts`, `README.md`, or `assets/desk-loop.svg`.

## Review Focus

1. **Overwrite protection on `desk-scene.aseprite`:** Calling `assembleAseprite` when `desk-scene.aseprite` already exists without `force: true` or `layerPath` must reject without touching the file so manual Aseprite GUI edits are never silently overwritten. *(Pinned in Task 2.)*
2. **Invalid manifest references or blend modes:** Dangling layer paths in any scene's `show`/`hide` list, duplicate layer paths, wrong canvas dimensions, or unknown blend modes must throw a clear validation error naming the exact offending field/path. *(Pinned in Task 1.)*
3. **No ghosted resting pixels during pose export:** When exporting a pose that declares `hide: ["05-character/hands-rest"]` (or `04-cat/*/rest`), the rest layer must be hidden before flattening through `07-lighting` so shifted fingers/tails never show ghosted rest pixels underneath. *(Pinned in Task 2.)*
4. **Canvas-space keyboard masking with tight hand crops:** Masking `fingers-0..3.png` against `stationaryKeyboard` polygons in canvas space must zero out pixels inside the keyboard polygon while keeping fingertips outside it intact, even when the tightly diff-cropped patch is much smaller than legacy `165×66`. *(Pinned in Task 1 & Task 2.)*
5. **Foreground occluder subtraction in `#glass` clipPath:** `buildGlassClipPath` must subtract opaque pixels of foreground occluders (`03` plant, `04` desk cat, `05` character) from `02`'s glass mask so window vectors never draw over foreground subjects, and must throw if no visible glass remains. *(Pinned in Task 3.)*

---

## File Structure Map

| File | Action | Responsibility |
|---|---|---|
| `.gitignore` | Modify | Ignore local binary masters (`scenes/master/desk-scene.aseprite`, `scenes/master/layers/`) while tracking `scenes/master/manifest.json` |
| `package.json` | Modify | Add `assemble:aseprite` and `export:aseprite` scripts |
| `scripts/aseprite-manifest.ts` | Create | `MasterManifest` types, strict validator, layer-tree flattener, canvas-space polygon keyboard mask helper |
| `scripts/aseprite/assemble.lua` | Create | Aseprite Lua script to create/update `desk-scene.aseprite` groups, layers, blend modes, opacities, and RGBA images from a JSON job |
| `scripts/aseprite/export.lua` | Create | Aseprite Lua script to apply per-scene rest + `{ show, hide }` pose toggles and export flattened PNGs through `07-lighting` |
| `scripts/assemble-aseprite.ts` | Create | CLI wrapper + `assembleAseprite()` with overwrite guard and `--layer` targeted refresh |
| `scripts/export-aseprite.ts` | Create | CLI wrapper + `exportAseprite()` + CI-testable `exportFromFlattenedFrames()` (WebP q82, diff-crop, keyboard mask, `meta.json`) |
| `scripts/glass-clippath.ts` | Create | Derives simplified `1774×887` multi-pane `#glass` SVG `d` path from glass mask minus foreground occluder alphas |
| `scripts/aseprite/generate-blueprint.ts` | Create | Generates `1344×672` orthographic architectural guide locking symmetric window jambs on one back-wall plane + continuous sill |
| `scripts/aseprite/isolate-layers.ts` | Create | Chroma-key glass extraction + despill, foreground desk split, cat warp synthesis, character/hands separation |
| `scripts/aseprite/build-lightmaps.ts` | Create | Builds depth-clipped painterly `ambient-multiply`, `lamp-bounce-add`, `window-rim-screen` PNGs per time of day |
| `scenes/master/manifest.json` | Create | Declarative canonical layer stack, blend modes, `stationaryKeyboard` polygon, and 4 Autumn scene presets |
| `tests/aseprite-manifest.test.ts` | Create | Unit tests for manifest validation, flattening, and canvas-space polygon keyboard masking |
| `tests/aseprite-export.test.ts` | Create | CI-safe unit tests for overwrite protection + `exportFromFlattenedFrames()` + local Aseprite CLI integration test |
| `tests/glass-clippath.test.ts` | Create | Unit tests for `#glass` mask subtraction, contour tracing, simplification, and empty-mask rejection |
| `tests/extract-baseline.test.ts` | Modify | Upgrade Autumn scene stationary keyboard assertion to verify canvas-space `stationaryKeyboard` polygon when `scenes/master/manifest.json` exists |

---

### Task 1: Master Manifest Schema, Validator, and Canvas-Space Keyboard Masking

**Files:**
- Create: `scripts/aseprite-manifest.ts`
- Modify: `.gitignore`
- Modify: `package.json`
- Test: `tests/aseprite-manifest.test.ts`

**Interfaces:**
- Consumes: `Rect`, `Point`, `AmbientEffect`, `Season`, `TimeOfDay` from `../src/types.js`
- Produces:
  - `export const ASEPRITE_BLEND_MODES = ["normal", "multiply", "addition", "screen", "soft_light", "overlay"] as const;`
  - `export type AsepriteBlendMode = (typeof ASEPRITE_BLEND_MODES)[number];`
  - `export type Polygon = readonly Point[];`
  - `export interface MasterLayerNode { name: string; path: string; type: "group" | "layer"; file?: string; blendMode?: AsepriteBlendMode; opacity?: number; visibleByDefault?: boolean; children?: MasterLayerNode[]; }`
  - `export interface PoseToggle { name: string; show: string[]; hide: string[]; }`
  - `export interface AnimationGroupDef { roi: Rect; threshold?: number; padding?: number; poses: PoseToggle[]; }`
  - `export interface MasterScenePreset { season: Season; timeOfDay: TimeOfDay; show: string[]; hide?: string[]; animations: { fingers: AnimationGroupDef; blink: AnimationGroupDef; cat: AnimationGroupDef }; meta: { title: string; desc: string; steamEnabled: boolean; ambient: AmbientEffect[]; monitorMatrix: string; steamOrigin: Point; glassClipPath: string; glassScale?: number }; }`
  - `export interface MasterManifest { canvas: { width: number; height: number }; stationaryKeyboard: Polygon[]; layers: MasterLayerNode[]; scenes: Record<string, MasterScenePreset>; }`
  - `export function flattenLayerNodes(layers: readonly MasterLayerNode[]): Map<string, MasterLayerNode>`
  - `export function validateMasterManifest(raw: unknown): MasterManifest`
  - `export function loadMasterManifest(manifestPath: string): Promise<MasterManifest>`
  - `export function isPointInPolygons(x: number, y: number, polygons: readonly Polygon[]): boolean`
  - `export function maskStationaryKeyboardCanvas(pngPath: string, patchRect: Rect, polygons: readonly Polygon[]): Promise<number>`

- [ ] **Step 1: Write failing tests in `tests/aseprite-manifest.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  validateMasterManifest,
  flattenLayerNodes,
  isPointInPolygons,
  maskStationaryKeyboardCanvas,
} from "../scripts/aseprite-manifest.js";

function makeValidManifest() {
  return {
    canvas: { width: 1344, height: 672 },
    stationaryKeyboard: [
      [
        { x: 700, y: 400 },
        { x: 780, y: 400 },
        { x: 780, y: 430 },
        { x: 700, y: 430 },
      ],
    ],
    layers: [
      {
        name: "05-character",
        path: "05-character",
        type: "group",
        children: [
          {
            name: "hands-rest",
            path: "05-character/hands-rest",
            type: "layer",
            file: "layers/05-character/hands-rest.png",
            blendMode: "normal",
            opacity: 255,
            visibleByDefault: true,
          },
          {
            name: "anim-fingers-0",
            path: "05-character/anim-fingers-0",
            type: "layer",
            file: "layers/05-character/anim-fingers-0.png",
            blendMode: "normal",
            opacity: 255,
            visibleByDefault: false,
          },
        ],
      },
    ],
    scenes: {
      "autumn-dawn": {
        season: "autumn",
        timeOfDay: "dawn",
        show: ["05-character/hands-rest"],
        animations: {
          fingers: {
            roi: { x: 580, y: 360, width: 200, height: 80 },
            poses: [
              { name: "fingers-0", show: ["05-character/anim-fingers-0"], hide: ["05-character/hands-rest"] },
            ],
          },
          blink: { roi: { x: 600, y: 220, width: 20, height: 20 }, poses: [] },
          cat: { roi: { x: 340, y: 350, width: 60, height: 70 }, poses: [] },
        },
        meta: {
          title: "The window seat — Autumn Dawn",
          desc: "Test",
          steamEnabled: true,
          ambient: ["birds", "leaves"],
          monitorMatrix: "matrix(.29 -.035 0 .85 1108 376)",
          steamOrigin: { x: 1130, y: 538 },
          glassClipPath: "M63 207H286V418H63Z",
        },
      },
    },
  };
}

describe("aseprite-manifest", () => {
  it("validates a well-formed manifest and flattens layer paths", () => {
    const m = validateMasterManifest(makeValidManifest());
    const map = flattenLayerNodes(m.layers);
    expect(map.has("05-character")).toBe(true);
    expect(map.has("05-character/hands-rest")).toBe(true);
  });

  it("rejects dangling show/hide layer paths, invalid blend modes, duplicate paths, and wrong canvas size (Review Focus #2)", () => {
    const badShow = makeValidManifest();
    badShow.scenes["autumn-dawn"].show.push("05-character/does-not-exist");
    expect(() => validateMasterManifest(badShow)).toThrow(/05-character\/does-not-exist/);

    const badHide = makeValidManifest();
    badHide.scenes["autumn-dawn"].animations.fingers.poses[0].hide.push("05-character/ghost");
    expect(() => validateMasterManifest(badHide)).toThrow(/05-character\/ghost/);

    const badBlend = makeValidManifest();
    badBlend.layers[0].children![0].blendMode = "color_dodge" as never;
    expect(() => validateMasterManifest(badBlend)).toThrow(/color_dodge/);

    const badCanvas = makeValidManifest();
    badCanvas.canvas.width = 800;
    expect(() => validateMasterManifest(badCanvas)).toThrow(/1344x672/);
  });

  it("masks only canvas-space stationaryKeyboard pixels while preserving fingertips outside the polygon (Review Focus #4)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "kb-mask-"));
    const pngPath = path.join(dir, "fingers-0.png");
    // Patch rect at canvas (680, 390) size 60x30: left half (canvas x=680..699) is fingertips, right half (x=700..739, y=400..419) overlaps keyboard
    const buf = Buffer.alloc(60 * 30 * 4, 255);
    await sharp(buf, { raw: { width: 60, height: 30, channels: 4 } }).png().toFile(pngPath);

    const polygons = makeValidManifest().stationaryKeyboard;
    expect(isPointInPolygons(690, 410, polygons)).toBe(false);
    expect(isPointInPolygons(710, 410, polygons)).toBe(true);

    const masked = await maskStationaryKeyboardCanvas(pngPath, { x: 680, y: 390, width: 60, height: 30 }, polygons);
    expect(masked).toBeGreaterThan(0);

    const { data } = await sharp(pngPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    // Fingertip at patch (10, 20) -> canvas (690, 410) remains opaque
    expect(data[(20 * 60 + 10) * 4 + 3]).toBe(255);
    // Keyboard pixel at patch (30, 20) -> canvas (710, 410) is transparent
    expect(data[(20 * 60 + 30) * 4 + 3]).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/aseprite-manifest.test.ts`
Expected: FAIL (`Cannot find module '../scripts/aseprite-manifest.js'`)

- [ ] **Step 3: Implement `scripts/aseprite-manifest.ts`, update `.gitignore` and `package.json`**
  - Implement all exported types and functions listed in **Interfaces** above.
  - Use ray-casting point-in-polygon for `isPointInPolygons`.
  - Validate canvas is strictly `1344×672`, every leaf layer has `file` and valid `blendMode` in `ASEPRITE_BLEND_MODES`, `opacity` in `0..255`, no duplicate `path`, every `show`/`hide` path in every scene and pose resolves in `flattenLayerNodes(layers)`, and every polygon in `stationaryKeyboard` has `>= 3` finite points.
  - Append to `.gitignore`:
    ```gitignore
    scenes/master/desk-scene.aseprite
    scenes/master/layers/
    ```
  - Add to `package.json` `"scripts"`:
    - `"assemble:aseprite": "tsx scripts/assemble-aseprite.ts"`
    - `"export:aseprite": "tsx scripts/export-aseprite.ts"`

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/aseprite-manifest.test.ts && npm run typecheck`
Expected: PASS (3 tests passing, 0 type errors)

- [ ] **Step 5: Commit**

```bash
git add .gitignore package.json scripts/aseprite-manifest.ts tests/aseprite-manifest.test.ts
git commit -m "feat: add Aseprite master manifest schema, validator, and canvas keyboard masking"
```

---

### Task 2: Aseprite Assembly & Export Lua Scripts + TypeScript CLI Runners

**Files:**
- Create: `scripts/aseprite/assemble.lua`
- Create: `scripts/aseprite/export.lua`
- Create: `scripts/assemble-aseprite.ts`
- Create: `scripts/export-aseprite.ts`
- Test: `tests/aseprite-export.test.ts`

**Interfaces:**
- Consumes:
  - `MasterManifest`, `MasterLayerNode`, `AsepriteBlendMode`, `loadMasterManifest`, `validateMasterManifest`, `flattenLayerNodes`, `maskStationaryKeyboardCanvas` from `./aseprite-manifest.js`
  - `encodeBaseStudio`, `diffCropPatchGroup` from `./slice-patches.js`
  - `PatchLayout`, `SceneMeta` from `../src/types.js`
- Produces:
  - `export function resolveAsepriteBin(env?: NodeJS.ProcessEnv): string`
  - `export function assembleAseprite(opts: { manifestPath: string; outputPath: string; force?: boolean; layerPath?: string; asepriteBin?: string }): Promise<{ outputPath: string; layerCount: number }>`
  - `export function exportFromFlattenedFrames(opts: { manifest: MasterManifest; sceneKey: string; framesDir: string; outBaseDir: string }): Promise<{ studioBytes: number; patches: PatchLayout; metaPath: string }>`
  - `export function exportAseprite(opts: { manifestPath: string; asepritePath: string; basesDir: string; scene?: string; asepriteBin?: string }): Promise<string[]>`

- [ ] **Step 1: Write failing tests in `tests/aseprite-export.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { assembleAseprite, resolveAsepriteBin } from "../scripts/assemble-aseprite.js";
import { exportAseprite, exportFromFlattenedFrames } from "../scripts/export-aseprite.js";
import type { MasterManifest } from "../scripts/aseprite-manifest.js";

async function writeSolidPng(filePath: string, w: number, h: number, rgba: [number, number, number, number]) {
  const buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = rgba[0];
    buf[i * 4 + 1] = rgba[1];
    buf[i * 4 + 2] = rgba[2];
    buf[i * 4 + 3] = rgba[3];
  }
  await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toFile(filePath);
}

async function writeRectPng(
  filePath: string,
  w: number,
  h: number,
  bg: [number, number, number, number],
  rect: { x: number; y: number; width: number; height: number; rgba: [number, number, number, number] }
) {
  const buf = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
      const c = inside ? rect.rgba : bg;
      const i = (y * w + x) * 4;
      buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = c[3];
    }
  }
  await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toFile(filePath);
}

describe("aseprite assembly and export", () => {
  it("refuses to overwrite an existing .aseprite file without force or layerPath (Review Focus #1)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ase-guard-"));
    const outPath = path.join(dir, "desk-scene.aseprite");
    await writeFile(outPath, "manual-edit-sentinel", "utf8");
    const manifestPath = path.join(dir, "manifest.json");
    await writeFile(manifestPath, JSON.stringify({ canvas: { width: 1344, height: 672 }, stationaryKeyboard: [[{x:0,y:0},{x:1,y:0},{x:1,y:1}]], layers: [], scenes: {} }));

    await expect(assembleAseprite({ manifestPath, outputPath: outPath })).rejects.toThrow(/already exists/i);
    expect(await readFile(outPath, "utf8")).toBe("manual-edit-sentinel");
  });

  it("encodes studio.webp, diff-crops poses, masks canvas stationaryKeyboard, and writes meta.json without Aseprite (Review Focus #4)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ase-post-"));
    const framesDir = path.join(dir, "frames");
    const outBaseDir = path.join(dir, "bases/autumn-dawn");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(framesDir, { recursive: true });

    await writeSolidPng(path.join(framesDir, "rest.png"), 1344, 672, [40, 50, 60, 255]);
    // fingers-0..3 change a region spanning both fingertips (x=680..699) and keyboard (x=700..720)
    for (let i = 0; i < 4; i++) {
      await writeRectPng(path.join(framesDir, `fingers-${i}.png`), 1344, 672, [40, 50, 60, 255], {
        x: 680, y: 400, width: 40, height: 20, rgba: [200 + i * 10, 120, 90, 255],
      });
    }
    await writeRectPng(path.join(framesDir, "blink.png"), 1344, 672, [40, 50, 60, 255], {
      x: 618, y: 231, width: 8, height: 6, rgba: [180, 130, 100, 255],
    });
    await writeRectPng(path.join(framesDir, "cat-inhale.png"), 1344, 672, [40, 50, 60, 255], {
      x: 350, y: 370, width: 20, height: 20, rgba: [20, 20, 25, 255],
    });
    await writeRectPng(path.join(framesDir, "cat-exhale.png"), 1344, 672, [40, 50, 60, 255], {
      x: 352, y: 370, width: 20, height: 20, rgba: [15, 15, 20, 255],
    });

    const manifest: MasterManifest = {
      canvas: { width: 1344, height: 672 },
      stationaryKeyboard: [[{ x: 700, y: 395 }, { x: 750, y: 395 }, { x: 750, y: 430 }, { x: 700, y: 430 }]],
      layers: [],
      scenes: {
        "autumn-dawn": {
          season: "autumn",
          timeOfDay: "dawn",
          show: [],
          animations: {
            fingers: { roi: { x: 670, y: 390, width: 90, height: 45 }, poses: [0, 1, 2, 3].map((i) => ({ name: `fingers-${i}`, show: [], hide: [] })) },
            blink: { roi: { x: 610, y: 225, width: 25, height: 20 }, poses: [{ name: "blink", show: [], hide: [] }] },
            cat: { roi: { x: 340, y: 360, width: 50, height: 40 }, poses: [{ name: "cat-inhale", show: [], hide: [] }, { name: "cat-exhale", show: [], hide: [] }] },
          },
          meta: {
            title: "The window seat — Autumn Dawn",
            desc: "Test",
            steamEnabled: true,
            ambient: ["birds", "leaves"],
            monitorMatrix: "matrix(.29 -.035 0 .85 1108 376)",
            steamOrigin: { x: 1130, y: 538 },
            glassClipPath: "M63 207H286V418H63Z",
          },
        },
      },
    };

    const res = await exportFromFlattenedFrames({ manifest, sceneKey: "autumn-dawn", framesDir, outBaseDir });
    expect(res.studioBytes).toBeGreaterThan(0);
    expect(res.patches.fingers.width).toBeLessThan(60);

    // Verify keyboard pixels at canvas x=710, y=405 are masked to alpha=0 inside fingers-0.png
    const { data, info } = await sharp(path.join(outBaseDir, "fingers-0.png")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const kbPx = 710 - res.patches.fingers.x;
    const kbPy = 405 - res.patches.fingers.y;
    expect(data[(kbPy * info.width + kbPx) * 4 + 3]).toBe(0);
    // Verify fingertip pixel at canvas x=685, y=405 stays opaque
    const tipPx = 685 - res.patches.fingers.x;
    expect(data[(kbPy * info.width + tipPx) * 4 + 3]).toBe(255);
  });

  const bin = resolveAsepriteBin();
  it.skipIf(!existsSync(bin))(
    "round-trips assembleAseprite -> exportAseprite with MULTIPLY lighting and hidden hands-rest (Review Focus #3)",
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), "ase-e2e-"));
      const layersDir = path.join(dir, "layers");
      const { mkdir } = await import("node:fs/promises");
      await mkdir(layersDir, { recursive: true });
      await writeSolidPng(path.join(layersDir, "bg.png"), 1344, 672, [100, 120, 140, 255]);
      await writeRectPng(path.join(layersDir, "hands-rest.png"), 1344, 672, [0, 0, 0, 0], { x: 600, y: 380, width: 20, height: 20, rgba: [220, 160, 120, 255] });
      await writeRectPng(path.join(layersDir, "fingers-0.png"), 1344, 672, [0, 0, 0, 0], { x: 630, y: 380, width: 20, height: 20, rgba: [220, 160, 120, 255] });
      await writeRectPng(path.join(layersDir, "blink.png"), 1344, 672, [0, 0, 0, 0], { x: 618, y: 231, width: 8, height: 6, rgba: [200, 150, 110, 255] });
      await writeRectPng(path.join(layersDir, "cat-rest.png"), 1344, 672, [0, 0, 0, 0], { x: 350, y: 370, width: 20, height: 20, rgba: [30, 30, 35, 255] });
      await writeRectPng(path.join(layersDir, "cat-inhale.png"), 1344, 672, [0, 0, 0, 0], { x: 353, y: 370, width: 20, height: 20, rgba: [30, 30, 35, 255] });
      await writeSolidPng(path.join(layersDir, "mult.png"), 1344, 672, [128, 128, 128, 255]);

      const manifestPath = path.join(dir, "manifest.json");
      const asePath = path.join(dir, "desk-scene.aseprite");
      const basesDir = path.join(dir, "bases");
      // Build manifest with bg, hands-rest, fingers-0 (hiding hands-rest), blink, cat-rest/inhale, and mult (blendMode: "multiply")
      // Assemble -> Export -> Assert:
      // 1. studio.webp pixel at (10,10) is darkened by ~50% MULTIPLY (R in 42..58)
      // 2. fingers-0.png covers both canvas x=605 (restored darkened bg, R < 70 — no ghosted rest hand!) and canvas x=635 (darkened hand, R in 95..125)
      await assembleAseprite({ manifestPath, outputPath: asePath, force: true, asepriteBin: bin });
      const exported = await exportAseprite({ manifestPath, asepritePath: asePath, basesDir, asepriteBin: bin });
      expect(exported).toEqual(["autumn-dawn"]);
    }
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/aseprite-export.test.ts`
Expected: FAIL (`Cannot find module '../scripts/assemble-aseprite.js'`)

- [ ] **Step 3: Implement `scripts/aseprite/assemble.lua`, `scripts/aseprite/export.lua`, `scripts/assemble-aseprite.ts`, and `scripts/export-aseprite.ts`**
  - **Lua JSON communication:** Pass a temp JSON path via `--script-param job=/tmp/...json` and parse it using Aseprite 1.3's built-in `json.decode(...)` global (`app.params["job"]`).
  - **`assemble.lua`:**
    - If `job.layerPath` is set and `job.outputPath` exists, open the existing sprite, find the target layer by slash-delimited path, replace its cel image from `job.layerFile` (preserving all other layers & manual edits!), and save.
    - Otherwise create a new `Sprite(job.width, job.height, ColorMode.RGB)`, recursively create groups and leaf layers in bottom-to-top order matching `job.layers` (note: in Aseprite Lua, layer stack index 1 is bottom, `sprite.layers` grows upward — verify stack order explicitly in the integration test!), load each PNG via `Image{ fromFile = ... }`, assign `layer.blendMode` (`BlendMode.NORMAL`, `BlendMode.MULTIPLY`, `BlendMode.ADDITION`, `BlendMode.SCREEN`, `BlendMode.SOFT_LIGHT`, `BlendMode.OVERLAY`), `layer.opacity`, `layer.isVisible`, remove Aseprite's default empty `"Layer 1"`, and `sprite:saveAs(job.outputPath)`.
  - **`export.lua`:**
    - Open `job.asepritePath`. For each scene in `job.scenes`:
      1. Set every layer's visibility cleanly from `scene.baseVisibility` (recursive map of `path -> boolean`, ensuring parent groups of visible layers are visible).
      2. Export flattened rest frame (`sprite:saveCopyAs(scene.restOutPath)` — which composites all visible layers through Aseprite's exact blend-mode engine without mutating the source `.aseprite`!).
      3. For each pose in `scene.poses`, apply `pose.hide` (false) and `pose.show` (true) on top of rest visibility, `sprite:saveCopyAs(pose.outPath)`, then restore rest visibility.
  - **`assemble-aseprite.ts` & `export-aseprite.ts`:**
    - `assembleAseprite` checks `existsSync(outputPath)` before invoking Aseprite and throws if neither `force` nor `layerPath` is set.
    - `exportFromFlattenedFrames` calls `encodeBaseStudio` (WebP q82), calls `diffCropPatchGroup` on `fingers` (4 poses), `blink` (1 pose), and `cat` (2 poses), runs `maskStationaryKeyboardCanvas` on `fingers-0..3.png`, and writes formatted `meta.json` (`JSON.stringify(..., null, 2) + "\n"`).
    - Both scripts include a CLI entrypoint guarded by `fileURLToPath(import.meta.url) === path.resolve(process.argv[1])`.
    - Complete the body of the local Aseprite round-trip integration test in `tests/aseprite-export.test.ts` (and remember to run the test with `BypassSandbox: true` once to exercise the real Aseprite binary, plus sandboxed to confirm CI-safe tests pass without Aseprite!).

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/aseprite-export.test.ts && npm run typecheck` (sandboxed for CI-safe check, then `BypassSandbox: true` for the real Aseprite CLI round-trip integration test).
Expected: PASS (all unit + Aseprite round-trip tests green, 0 type errors)

- [ ] **Step 5: Commit**

```bash
git add scripts/aseprite/assemble.lua scripts/aseprite/export.lua scripts/assemble-aseprite.ts scripts/export-aseprite.ts tests/aseprite-export.test.ts
git commit -m "feat: add Aseprite Lua assembly/export scripts and CLI runners"
```

---

### Task 3: Automatic `#glass` SVG ClipPath Tracer & Canvas-Space Keyboard Test Upgrade

**Files:**
- Create: `scripts/glass-clippath.ts`
- Modify: `tests/extract-baseline.test.ts:99-123`
- Test: `tests/glass-clippath.test.ts`

**Interfaces:**
- Consumes:
  - `loadMasterManifest`, `isPointInPolygons` from `./aseprite-manifest.js`
  - `SceneMeta` from `../src/types.js`
- Produces:
  - `export function buildGlassClipPath(opts: { glassMaskPath: string; occluderPaths: string[]; glassScale?: number; simplifyEpsilon?: number }): Promise<{ pathD: string; visibleGlassPixels: number }>`

- [ ] **Step 1: Write failing tests in `tests/glass-clippath.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { buildGlassClipPath } from "../scripts/glass-clippath.js";

describe("buildGlassClipPath", () => {
  it("subtracts opaque foreground occluders from glass mask and emits scaled multi-pane SVG path (Review Focus #5)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "glass-clip-"));
    const glassPath = path.join(dir, "glass.png");
    const occPath = path.join(dir, "cat.png");

    // 200x100 binary glass mask with two panes: (20..80, 20..70) and (100..160, 20..70)
    const gBuf = Buffer.alloc(200 * 100 * 4, 0);
    for (let y = 20; y < 70; y++) {
      for (let x = 20; x < 80; x++) gBuf[(y * 200 + x) * 4 + 3] = 255;
      for (let x = 100; x < 160; x++) gBuf[(y * 200 + x) * 4 + 3] = 255;
    }
    await sharp(gBuf, { raw: { width: 200, height: 100, channels: 4 } }).png().toFile(glassPath);

    // Occluder covers bottom-right of pane 2: (130..160, 45..70)
    const oBuf = Buffer.alloc(200 * 100 * 4, 0);
    for (let y = 45; y < 70; y++) {
      for (let x = 130; x < 160; x++) oBuf[(y * 200 + x) * 4 + 3] = 255;
    }
    await sharp(oBuf, { raw: { width: 200, height: 100, channels: 4 } }).png().toFile(occPath);

    const res = await buildGlassClipPath({ glassMaskPath: glassPath, occluderPaths: [occPath], glassScale: 0.7576099210822999 });
    expect(res.visibleGlassPixels).toBe(60 * 50 + 60 * 50 - 30 * 25);
    expect(res.pathD).toMatch(/^M\d+ \d+/);
    // Two disconnected panes -> at least 2 closed subpaths
    expect((res.pathD.match(/Z/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("throws when all glass pixels are occluded (Review Focus #5)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "glass-empty-"));
    const p = path.join(dir, "empty.png");
    await sharp(Buffer.alloc(32 * 32 * 4, 0), { raw: { width: 32, height: 32, channels: 4 } }).png().toFile(p);
    await expect(buildGlassClipPath({ glassMaskPath: p, occluderPaths: [] })).rejects.toThrow(/no visible glass/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/glass-clippath.test.ts`
Expected: FAIL (`Cannot find module '../scripts/glass-clippath.js'`)

- [ ] **Step 3: Implement `scripts/glass-clippath.ts` and update `tests/extract-baseline.test.ts`**
  - In `scripts/glass-clippath.ts`:
    - Load `glassMaskPath` alpha (`>= 128` = glass), subtract every occluder's alpha (`>= 128`), count `visibleGlassPixels`, throw if `0`.
    - Trace outer boundary contours of each connected foreground component via Moore-neighbor / marching-squares boundary tracing, simplify each polygon with Ramer–Douglas–Peucker (`simplifyEpsilon`, default `1.8`), divide coordinates by `glassScale` (default `0.7576099210822999`), round to integers, and join as `M<x> <y>L...Z` subpaths.
  - In `tests/extract-baseline.test.ts:99-123`:
    - Check if `scenes/master/manifest.json` exists: if present, load `stationaryKeyboard` polygons and each scene's `meta.json` `patches.fingers` rect, asserting zero opaque pixels (`alpha > 0`) where `isPointInPolygons(rect.x + px, rect.y + py, manifest.stationaryKeyboard)` is true; otherwise fall back to the existing legacy `165×66` normalized `isStationaryKeyboardPixel` check (so tests remain green both before and after Task 5 creates `manifest.json`!).

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/glass-clippath.test.ts tests/extract-baseline.test.ts && npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add scripts/glass-clippath.ts tests/glass-clippath.test.ts tests/extract-baseline.test.ts
git commit -m "feat: add #glass clipPath tracer and canvas-space keyboard verification"
```

---

### Task 4: Orthographic Blueprint & Clean Isolated Structural Layers (`01`–`06`)

**Files:**
- Create: `scripts/aseprite/generate-blueprint.ts`
- Create: `scripts/aseprite/isolate-layers.ts`
- Local generated RGBA layers (gitignored): `scenes/master/layers/{01-sky-view,02-room-shell,03-midground-furniture,04-cat,05-character,06-foreground-desk}/*.png`

**Interfaces:**
- Consumes: Existing approved Autumn references in `scenes/bases/autumn-{dawn,day,dusk,night}/studio.webp` (mood/color scripts) and built-in `image-generator` subagent.
- Produces: Clean, visually verified `1344×672` RGBA layer PNGs under `scenes/master/layers/` + binary `scenes/master/layers/02-room-shell/glass-mask.png`.

- [ ] **Step 1: Implement `scripts/aseprite/generate-blueprint.ts` and render the `1344×672` orthographic plane guide**
  - Pin exact architectural coordinates in `generate-blueprint.ts`:
    - Window opening on ONE single back-wall plane: symmetric left vertical jamb (`x=28..64`) and right vertical jamb (`x=594..630`) both descending cleanly from the arched molding to **one continuous horizontal bottom window sill** (`y=342..358`, spanning `x=28..630` behind the credenza, plant, books, and programmer!).
    - 3×3 mullion grid cleanly dividing the glass panes.
    - Left credenza/bookshelf (`x=0..560, y=358..672`) sitting strictly *in front of* the back wall and window sill (with potted plant at `x=20..190` and sill books at `x=195..290`).
    - Extended walnut desk worktop (`x=600..940, y=358..435`) with open vertical back-right leg (`x=845..862`), front-left leg (`x=638..660`, overlapping in front of programmer's legs!), front-right leg (`x=888..910`), and **zero horizontal stretcher bars**.
    - Cognac armchair (`x=955..1344`), monitor (`x=800..900`), brass desk lamp (`x=675..785`), teal mug (`x=825..875`), stationary keyboard (`x=715..815, y=395..428`), wireless mouse (`x=770..815, y=428..444`).
    - Slim side-profile green office chair + programmer silhouette (`x=465..670`, face profile at `x=575..645`), desk-sitting cat slot (`x=285..385, y=280..375`), chair-sleeping cat slot (`x=1065..1215, y=355..440`).
  - Visually inspect the rendered blueprint with `read_file` to verify plane alignment before generating any art.

- [ ] **Step 2: Generate & isolate `02-room-shell` (empty study room with chroma-green `#00FF00` window glass)**
  - Invoke `image-generator` conditioned on the orthographic blueprint + neutral-daylight painterly study style (matching our existing artwork's wood grain, warm plaster wall, framed mountain print, upper shelf + books + radio + trailing plant, hardwood floor, Persian rug) with **no programmer, no chair, no cat, no front desk wing**, and flat `#00FF00` inside all 9 window glass panes.
  - Implement chroma-key extraction + green despill in `scripts/aseprite/isolate-layers.ts` to produce:
    - `scenes/master/layers/02-room-shell/room-wall-and-floor.png`
    - `scenes/master/layers/02-room-shell/window-frame-and-sill.png` (transparent 9 glass panes)
    - `scenes/master/layers/02-room-shell/glass-mask.png` (binary alpha mask of the 9 glass panes)
  - Visually inspect a zoomed check of BOTH left and right window jambs meeting the continuous horizontal bottom sill (`y=342..358`) to confirm they lie on ONE single architectural plane with zero chroma-green fringe.

- [ ] **Step 3: Generate & align `01-sky-view` (4 pure exterior Autumn backdrop plates)**
  - Invoke `image-generator` for `autumn-dawn`, `autumn-day`, `autumn-dusk`, and `autumn-night` (starless dark indigo sky + lit warm town windows) locked to one shared PNW mountain-town + water-tower horizon aligned to the window panes, zero interior wood or mullions.
  - Save to `scenes/master/layers/01-sky-view/autumn-{dawn,day,dusk,night}.png` and visually inspect composited behind `02-room-shell/window-frame-and-sill.png`.

- [ ] **Step 4: Isolate `03-midground-furniture` and `06-foreground-desk`**
  - Extract clean RGBA layers:
    - `scenes/master/layers/03-midground-furniture/armchair.png`
    - `scenes/master/layers/03-midground-furniture/desk-and-credenza.png`
    - `scenes/master/layers/03-midground-furniture/desk-props.png` (monitor, stationary keyboard, mouse, mug, brass lamp body, sill books, potted plant — cleanly in front of left jamb & sill!)
    - `scenes/master/layers/03-midground-furniture/lamp-bulb-on.png` (warm glowing bulb + inner brass shade highlight)
    - `scenes/master/layers/06-foreground-desk/desk-front-wing.png` (extended walnut front edge + front-left & front-right open legs, zero stretchers)
    - `scenes/master/layers/06-foreground-desk/desk-contact-shadow.png` (soft multiply contact shadow under front legs on rug)
  - Record exact canvas-space `stationaryKeyboard` polygon coordinates from `desk-props.png`.

- [ ] **Step 5: Isolate `05-character` (with separate `hands-rest` + `anim-fingers-0..3` + `anim-blink`) and `04-cat` (sitting + sleeping)**
  - Generate/isolate slim side-profile green office chair + programmer matching the approved `autumn-dusk` sculpted face profile onto `05-character/chair-and-body.png` (forearms ending cleanly at sweater cuffs/wrists) and `05-character/hands-rest.png`.
  - Align & isolate `05-character/anim-blink.png` and `05-character/anim-fingers-0..3.png` (clean transparent hand sprites, zero overlap with `stationaryKeyboard`).
  - Isolate `04-cat/desk-sitting/rest.png` (facing window) + `04-cat/chair-sleeping/rest.png` (curled on armchair cushion), and synthesize seamless inverse-mapped `anim-inhale.png` and `anim-exhale.png` for both variants via `isolate-layers.ts`.
  - Visually inspect a stacked preview of `01`–`06` (unlit neutral daylight composite) confirming zero depth-plane bugs, zero halos, clean desk-over-legs overlap, and crisp window frame symmetry.

- [ ] **Step 6: Commit blueprint and isolation scripts**

```bash
git add scripts/aseprite/generate-blueprint.ts scripts/aseprite/isolate-layers.ts
git commit -m "feat: add orthographic blueprint generator and layer isolation utilities"
```

---

### Task 5: Depth-Clipped Painterly Lightmaps (`07-lighting`) & Canonical Master Assembly

**Files:**
- Create: `scripts/aseprite/build-lightmaps.ts`
- Create: `scenes/master/manifest.json`
- Local generated assets (gitignored): `scenes/master/layers/07-lighting/{dawn,day,dusk,night}/*.png`, `scenes/master/desk-scene.aseprite`

**Interfaces:**
- Consumes:
  - `buildGlassClipPath` from `../glass-clippath.js`
  - `assembleAseprite` from `../assemble-aseprite.js`
  - `validateMasterManifest` from `../aseprite-manifest.js`
  - Isolated layers from Task 4 (`scenes/master/layers/01..06/`)
- Produces:
  - Committed `scenes/master/manifest.json` (validates cleanly via `loadMasterManifest`)
  - Local `scenes/master/desk-scene.aseprite` containing the full 7-group layer stack ready for Aseprite GUI inspection and batch export

- [ ] **Step 1: Implement `scripts/aseprite/build-lightmaps.ts` and generate depth-clipped lightmaps for `dawn`, `day`, `dusk`, `night`**
  - Compute the interior alpha mask (`02`–`06`, strictly zero over `01-sky-view` exposed through `glass-mask.png`) and lamp-facing surface masks (back wall + right window jamb, desktop + keyboard + monitor bezel, programmer front/face/sweater, armchair inner edge).
  - Generate per-time-of-day painterly lightmaps calibrated to the approved Autumn mood targets:
    - `07-lighting/dawn/{ambient-multiply,lamp-bounce-add,window-rim-screen}.png`
    - `07-lighting/day/{ambient-multiply,window-rim-screen}.png` (lamp OFF)
    - `07-lighting/dusk/{ambient-multiply,lamp-bounce-add,window-rim-screen}.png`
    - `07-lighting/night/{ambient-multiply,lamp-bounce-add,window-rim-screen}.png`

- [ ] **Step 2: Derive exact `#glass` SVG clipPaths for both cat variants and author `scenes/master/manifest.json`**
  - Run `buildGlassClipPath` twice:
    1. `dawn`/`dusk` (`occluderPaths`: `03-midground-furniture/desk-props.png`, `04-cat/desk-sitting/rest.png`, `05-character/chair-and-body.png`).
    2. `day`/`night` (`occluderPaths`: `03-midground-furniture/desk-props.png`, `05-character/chair-and-body.png`).
  - Write `scenes/master/manifest.json` with exact `canvas`, `stationaryKeyboard` polygon, complete `01`–`07` layer tree (blend modes + opacities), and all 4 Autumn scene presets (`autumn-dawn`, `autumn-day`, `autumn-dusk`, `autumn-night`) with calibrated `monitorMatrix`, `steamOrigin`, `ambient`, and `glassClipPath`.
  - Validate `scenes/master/manifest.json` via `loadMasterManifest`.

- [ ] **Step 3: Assemble `scenes/master/desk-scene.aseprite`**

Run (with `BypassSandbox: true`): `npm run assemble:aseprite -- --force`
Expected: Writes `scenes/master/desk-scene.aseprite` with all groups, layers, blend modes, and opacities populated cleanly.

- [ ] **Step 4: Commit lightmap script and master manifest**

```bash
git add scripts/aseprite/build-lightmaps.ts scenes/master/manifest.json
git commit -m "feat: add depth-clipped lightmap builder and Aseprite master manifest"
```

---

### Task 6: Export Autumn Quartet from `desk-scene.aseprite`, Visual Audit, and Full Verification

**Files:**
- Modify (exported): `scenes/bases/autumn-{dawn,day,dusk,night}/{studio.webp,fingers-0..3.png,blink.png,cat-inhale.png,cat-exhale.png,meta.json}`
- Verify: `dist/scenes/autumn-{dawn,day,dusk,night}.svg`, `dist/preview/index.html`

**Interfaces:**
- Consumes: `npm run export:aseprite`, `npm run build:scenes`, `npm run typecheck`, `npm test`
- Produces: Production-ready Autumn quartet in `scenes/bases/autumn-*/` and verified preview gallery in `dist/preview/index.html`.

- [ ] **Step 1: Export all 4 Autumn scenes from `scenes/master/desk-scene.aseprite`**

Run (with `BypassSandbox: true`): `npm run export:aseprite`
Expected: Exports `studio.webp`, `fingers-0..3.png`, `blink.png`, `cat-inhale.png`, `cat-exhale.png`, and `meta.json` for `autumn-dawn`, `autumn-day`, `autumn-dusk`, and `autumn-night`.

- [ ] **Step 2: Visual Quality Audit across all 4 exported Autumn scenes**
  - Render zoomed verification strips and inspect every single one via `read_file`:
    1. Full 4-up comparison of `autumn-{dawn,day,dusk,night}/studio.webp` (verify cohesive painterly mood, zero cutout halos, zero sky bleed).
    2. Zoomed window-frame plane check on BOTH left jamb + sill AND right jamb + sill across all 4 scenes (confirm symmetric back-wall plane and continuous horizontal sill behind plant/desk/programmer).
    3. Zoomed desk legs + foreground wing check across all 4 scenes (zero stretchers, crisp desk-in-front-of-legs overlap).
    4. Zoomed face + blink + typing hands (`fingers-0..3`, zero ghosted resting hands, zero moving keyboard pixels) + cat animation (`desk-sitting` tail sway on `dawn`/`dusk`, `chair-sleeping` breath on `day`/`night`).
    5. `#glass` clipPath, `monitorMatrix`, and `steamOrigin` overlay check on all 4 scenes.
  - If any visual seam, halo, lighting imbalance, or alignment issue appears, tune the offending layer/lightmap, re-run `npm run assemble:aseprite -- --layer <path>` (or `--force`) + `npm run export:aseprite`, and re-inspect until spotless.

- [ ] **Step 3: Verify determinism, build, types, and full test suite**

Run:
```bash
npm run build:scenes && npm run typecheck && npm test
```
Expected:
- All 4 compiled SVGs in `dist/scenes/` are `<= 614,400` bytes.
- `tsc --noEmit` exits `0`.
- `vitest run` passes 100% of test files (including `aseprite-manifest.test.ts`, `aseprite-export.test.ts`, `glass-clippath.test.ts`, `extract-baseline.test.ts`, `compiler.test.ts`, `preview-gallery.test.ts`, `schedule.test.ts`, `worker.test.ts`).
- Re-running `npm run export:aseprite` (unsandboxed) followed by `npm run build:scenes` produces the exact same `buildHash`.
- `git status -s` confirms `README.md` and `assets/` remain untouched and `scenes/master/desk-scene.aseprite` / `scenes/master/layers/` are ignored.

- [ ] **Step 4: Present `dist/preview/index.html` and `scenes/master/desk-scene.aseprite` to Edward for visual review before final commit/PR**
  - Commit exported `scenes/bases/autumn-*/` assets only after Edward approves the rendered preview in `dist/preview/index.html` (or commit on `feat/autumn-dawn-day` right before PR if requested).
