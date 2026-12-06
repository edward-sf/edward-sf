# Seasonal & Holiday Animated Desk Pipeline (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the complete Phase 1 asset extraction, deterministic SVG compiler, local workshop preview & patch-slicing toolchain, Pacific Time schedule resolver, Cloudflare Worker + Static Assets endpoint, and push-to-`main` deploy workflow—bootstrapped from `assets/desk-loop.svg` without modifying `README.md` yet.

**Architecture:** Modular source assets under `scenes/` (bootstrapped with `autumn-dusk` and `autumn-night` extracted from `assets/desk-loop.svg`) compile deterministically into self-contained single-time-of-day SVGs and a `manifest.json` in gitignored `dist/scenes/`. A Cloudflare Worker with `assets` (`run_worker_first: true`, `binding: "ASSETS"`) resolves current `America/Los_Angeles` time into `(season, timeOfDay, holiday?)`, applies the manifest fallback chain, and serves the matching SVG from `env.ASSETS` with short proxy cache headers. Local workshop scripts provide an HTML preview gallery (outside `dist/scenes/`) and a diff-cropping helper for in-session generated frames.

**Tech Stack:** TypeScript (ESM, Node 22+), Vitest, `tsx`, `sharp` (WebP/PNG diff-cropping), Cloudflare Workers + Wrangler (`wrangler.jsonc`), GitHub Actions.

**Spec:** [docs/superpowers/specs/2026-12-04-seasonal-desk-animation-design.md](file:///Users/fooli/Documents/GitHub/edward-sf/docs/superpowers/specs/2026-12-04-seasonal-desk-animation-design.md)

## Global Constraints

- **Self-contained SVGs only:** Inline all raster layers as base64 `data:` URIs; zero external image URLs and zero `<script>` tags.
- **Per-SVG size budget:** Every compiled SVG must be `<= 600 KB` (614,400 bytes), well under GitHub Camo's 5 MiB limit.
- **Deterministic builds:** Identical source inputs must produce byte-for-byte identical SVG output and content hashes (no timestamps or random IDs).
- **Accessibility:** Every compiled SVG must include `<title>`, `<desc>`, and `@media (prefers-reduced-motion: reduce)` disabling animations cleanly.
- **Geometry & compositing:** Canvas viewBox is `0 0 1344 672` (rendered `1152×576`); within a season all 4 times of day share pixel-locked geometry; holiday overlays are strictly additive with optional per-time-of-day raster asset variants.
- **Preserved files in Phase 1:** Do **not** modify `README.md` or `assets/desk-loop.svg`.
- **Zero scheduled crons:** No `schedule:` triggers in GitHub Actions; deploy only on push to `main` and `workflow_dispatch`.
- **Cloudflare Workers defaults:** Current `compatibility_date` (`2026-12-04`), `observability.enabled: true`, `observability.traces.enabled: true`, `assets.run_worker_first: true`, and `wrangler types` kept in sync.

## Review Focus

1. **Pacific DST transitions & UTC date rollover:** Dates around spring-forward (`2026-03-08`), fall-back (`2026-11-01`), and late Pacific evening (`2026-10-31T21:00:00-07:00`, which is Nov 1 in UTC) must resolve using `America/Los_Angeles` local calendar dates and clock minutes—never UTC. *(Pinned in Task 1)*
2. **Malformed or path-traversal preview query parameters on `/desk.svg`:** Inputs like `?season=../../etc`, `?holiday=unknown`, or `?at=not-a-date` must return `400 Bad Request` and never construct unvalidated `ASSETS` paths. *(Pinned in Task 6)*
3. **`HEAD /desk.svg` and conditional `If-None-Match` requests:** `HEAD` must return `200` with identical headers and an empty body; a matching `If-None-Match` ETag must return `304 Not Modified` preserving `Cache-Control` and `ETag`. *(Pinned in Task 6)*
4. **Noisy or zero-diff raw pose renders in `slice-patches.ts`:** Subtle per-pixel AI-generation jitter must not produce a full-canvas patch (handled via per-channel diff threshold + optional ROI bounds), and a pose identical to base must throw a clear error rather than writing a broken 0×0 PNG. *(Pinned in Task 5)*
5. **Broken or oversized holiday overlays at build time:** Missing per-time-of-day raster files or compiled SVGs exceeding `614,400` bytes must fail compilation loudly with an actionable error instead of shipping broken or oversized SVGs. *(Pinned in Task 3)*

---

## File Structure

| Path | Responsibility |
|---|---|
| `package.json`, `tsconfig.json`, `.gitignore` | Node/TS project config, dependencies (`sharp`, `vitest`, `tsx`, `wrangler`, `@cloudflare/workers-types`), scripts, gitignored `dist/` |
| `src/types.ts` | Canonical domain types (`Season`, `TimeOfDay`, `Holiday`, `SceneKey`, `Rect`, `AnchorSlots`, `SceneMeta`, `Registry`, `OverlayDef`, `Manifest`) |
| `src/schedule.ts` | Pure `America/Los_Angeles` calendar, seasonal daylight windows, US Thanksgiving calculation, and manifest fallback selection |
| `src/ambient.ts` | Pure CSS/SVG generators for window-clipped ambient motion (stars/moon, birds, snow, leaves, petals, fireflies, clouds) and interior motion (monitor typing, mug steam) |
| `src/compiler.ts` | Deterministic SVG compiler combining base WebP, patches, ambient vectors, and additive holiday overlays; validates XML, size budget, and writes `manifest.json` |
| `scripts/extract-baseline.ts` | One-time/idempotent extractor turning `assets/desk-loop.svg` into `scenes/bases/autumn-dusk/`, `scenes/bases/autumn-night/`, and `scenes/registry.json` |
| `scripts/build-scenes.ts` | CLI that compiles `dist/scenes/*.svg`, `dist/scenes/manifest.json`, and local `dist/preview/index.html` |
| `scripts/preview-gallery.ts` | Generates local-only `dist/preview/index.html` with size toggles, holiday toggles, alignment debug overlay, and reduced-motion toggle |
| `scripts/slice-patches.ts` | Workshop CLI using `sharp` to encode `1344×672` `studio.webp` and diff-crop transparent PNG patches with threshold + ROI support |
| `wrangler.jsonc`, `worker/index.ts` | Cloudflare Worker (`GET /desk.svg`, `GET /`, `GET /health`), preview query params, `env.ASSETS.fetch()`, cache/ETag/debug headers, structured JSON logging |
| `.github/workflows/deploy.yml` | Push-to-`main` + `workflow_dispatch` workflow: install, typecheck, test, build scenes, deploy Worker |

---

### Task 1: Project Setup, Domain Types & Pacific Schedule Resolver

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`
- Create: `src/types.ts`
- Create: `src/schedule.ts`
- Test: `tests/schedule.test.ts`

**Interfaces:**
- Consumes: none (first task)
- Produces:
  - `src/types.ts`:
    - `export const SEASONS = ["spring", "summer", "autumn", "winter"] as const; export type Season = (typeof SEASONS)[number];`
    - `export const TIMES_OF_DAY = ["dawn", "day", "dusk", "night"] as const; export type TimeOfDay = (typeof TIMES_OF_DAY)[number];`
    - `export const HOLIDAYS = ["halloween", "thanksgiving", "christmas"] as const; export type Holiday = (typeof HOLIDAYS)[number];`
    - `export type SceneKey = `${Season}-${TimeOfDay}` | `${Season}-${TimeOfDay}-${Holiday}`;`
    - `export type SceneStatus = "draft" | "workshopped" | "ready";`
    - `export interface Rect { x: number; y: number; width: number; height: number; }`
    - `export interface Point { x: number; y: number; }`
    - `export interface AnchorSlots { windowArch: Point; windowsill: Point; shelf: Point; deskProp: Point; catCorner: Point; }`
    - `export interface PatchLayout { fingers: Rect; blink: Rect; cat: Rect; }`
    - `export type AmbientEffect = "stars" | "birds" | "snow" | "leaves" | "petals" | "fireflies" | "clouds";`
    - `export interface SceneDefaults { width: number; height: number; viewBox: string; glassClipPath: string; glassScale: number; patches: PatchLayout; monitorMatrix: string; steamOrigin: Point; anchors: AnchorSlots; }`
    - `export interface SceneMeta { title?: string; desc?: string; steamEnabled?: boolean; ambient?: AmbientEffect[]; patches?: Partial<PatchLayout>; glassClipPath?: string; glassScale?: number; monitorMatrix?: string; steamOrigin?: Point; anchors?: Partial<AnchorSlots>; }`
    - `export interface RegistryEntry { season: Season; timeOfDay: TimeOfDay; status: SceneStatus; }`
    - `export interface Registry { defaults: SceneDefaults; scenes: RegistryEntry[]; holidays: Holiday[]; }`
    - `export interface OverlayAssetRef { anchor: keyof AnchorSlots; offset?: Point; width: number; height: number; files: Partial<Record<TimeOfDay, string>> & { default?: string }; }`
    - `export interface OverlayDef { holiday: Holiday; seasons: Season[]; windowSvg?: string; interiorSvg?: string; css?: string; rasterProps?: OverlayAssetRef[]; }`
    - `export interface ManifestEntry { key: SceneKey; file: string; bytes: number; hash: string; }`
    - `export interface Manifest { buildHash: string; scenes: Record<string, ManifestEntry>; }`
  - `src/schedule.ts`:
    - `export interface PacificDateTime { year: number; month: number; day: number; hour: number; minute: number; isoDate: string; }`
    - `export interface ScheduleResolution { pacific: PacificDateTime; season: Season; timeOfDay: TimeOfDay; holiday: Holiday | null; idealKey: SceneKey; }`
    - `export interface SelectedScene { key: SceneKey; fallback: boolean; idealKey: SceneKey; }`
    - `export function getPacificDateTime(date: Date): PacificDateTime`
    - `export function resolveSeason(month: number): Season`
    - `export function resolveTimeOfDay(season: Season, hour: number, minute: number): TimeOfDay`
    - `export function resolveHoliday(year: number, month: number, day: number): Holiday | null`
    - `export function resolveSchedule(date: Date): ScheduleResolution`
    - `export function selectSceneWithFallback(ideal: { season: Season; timeOfDay: TimeOfDay; holiday: Holiday | null }, availableKeys: ReadonlySet<string>): SelectedScene`

- [ ] **Step 1: Scaffold `package.json`, `tsconfig.json`, `.gitignore`, and install dependencies**

Create `package.json` (`"type": "module"`, scripts: `test: "vitest run"`, `typecheck: "tsc --noEmit"`, `extract-baseline: "tsx scripts/extract-baseline.ts"`, `build:scenes: "tsx scripts/build-scenes.ts"`, `slice-patches: "tsx scripts/slice-patches.ts"`), `tsconfig.json` (`strict: true`, `moduleResolution: "bundler"`, `target: "ES2022"`), and `.gitignore` (`node_modules/`, `dist/`, `.wrangler/`). Install `vitest`, `tsx`, `typescript`, `sharp`, `@types/node`, `wrangler`, `@cloudflare/workers-types` as devDependencies.

Run: `npm install`
Expected: Exit 0, `node_modules/` populated.

- [ ] **Step 2: Create `src/types.ts` with all exported types listed in Interfaces**

- [ ] **Step 3: Write failing tests in `tests/schedule.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import {
  getPacificDateTime,
  resolveSeason,
  resolveTimeOfDay,
  resolveHoliday,
  resolveSchedule,
  selectSceneWithFallback,
} from "../src/schedule.js";

describe("schedule", () => {
  it("maps meteorological months to seasons", () => {
    expect(resolveSeason(3)).toBe("spring");
    expect(resolveSeason(5)).toBe("spring");
    expect(resolveSeason(6)).toBe("summer");
    expect(resolveSeason(9)).toBe("autumn");
    expect(resolveSeason(12)).toBe("winter");
    expect(resolveSeason(2)).toBe("winter");
  });

  it("applies exact seasonal time-of-day cutoffs from spec", () => {
    // Winter: Dawn 06:30-08:30, Day 08:30-16:00, Dusk 16:00-18:00, Night 18:00-06:30
    expect(resolveTimeOfDay("winter", 6, 29)).toBe("night");
    expect(resolveTimeOfDay("winter", 6, 30)).toBe("dawn");
    expect(resolveTimeOfDay("winter", 8, 30)).toBe("day");
    expect(resolveTimeOfDay("winter", 16, 0)).toBe("dusk");
    expect(resolveTimeOfDay("winter", 18, 0)).toBe("night");
    // Summer: Dawn 05:00-07:00, Day 07:00-20:00, Dusk 20:00-21:30, Night 21:30-05:00
    expect(resolveTimeOfDay("summer", 5, 0)).toBe("dawn");
    expect(resolveTimeOfDay("summer", 7, 0)).toBe("day");
    expect(resolveTimeOfDay("summer", 20, 0)).toBe("dusk");
    expect(resolveTimeOfDay("summer", 21, 30)).toBe("night");
    // Spring & Autumn boundaries
    expect(resolveTimeOfDay("spring", 5, 30)).toBe("dawn");
    expect(resolveTimeOfDay("spring", 19, 0)).toBe("dusk");
    expect(resolveTimeOfDay("spring", 21, 0)).toBe("night");
    expect(resolveTimeOfDay("autumn", 6, 30)).toBe("dawn");
    expect(resolveTimeOfDay("autumn", 17, 30)).toBe("dusk");
    expect(resolveTimeOfDay("autumn", 19, 30)).toBe("night");
  });

  it("resolves Halloween, dynamic US Thanksgiving week (Mon-Sun), and Christmas", () => {
    expect(resolveHoliday(2026, 10, 23)).toBeNull();
    expect(resolveHoliday(2026, 10, 24)).toBe("halloween");
    expect(resolveHoliday(2026, 10, 31)).toBe("halloween");
    // 2026 Thanksgiving is Thu Nov 26 -> Mon Nov 23 through Sun Nov 29
    expect(resolveHoliday(2026, 11, 22)).toBeNull();
    expect(resolveHoliday(2026, 11, 23)).toBe("thanksgiving");
    expect(resolveHoliday(2026, 11, 26)).toBe("thanksgiving");
    expect(resolveHoliday(2026, 11, 29)).toBe("thanksgiving");
    expect(resolveHoliday(2026, 11, 30)).toBeNull();
    // 2024 Thanksgiving is Thu Nov 28 (leap year, Nov 1 = Fri) -> Mon Nov 25 - Dec 1? Check Sun Nov 30 / Dec 1:
    // 2024 Thu Nov 28 -> Mon Nov 25 through Sun Dec 1 (if Dec 1 is within Mon-Sun window)
    expect(resolveHoliday(2024, 11, 25)).toBe("thanksgiving");
    expect(resolveHoliday(2024, 12, 1)).toBe("thanksgiving");
    expect(resolveHoliday(2026, 12, 11)).toBeNull();
    expect(resolveHoliday(2026, 12, 12)).toBe("christmas");
    expect(resolveHoliday(2026, 12, 26)).toBe("christmas");
    expect(resolveHoliday(2026, 12, 27)).toBeNull();
  });

  it("handles America/Los_Angeles DST transitions and UTC date rollover (Review Focus #1)", () => {
    // Oct 31 2026 21:00 PDT = Nov 1 2026 04:00 UTC -> must still be Oct 31 (halloween, autumn, night)
    const lateHalloween = resolveSchedule(new Date("2026-11-01T04:00:00Z"));
    expect(lateHalloween.pacific.isoDate).toBe("2026-10-31");
    expect(lateHalloween.season).toBe("autumn");
    expect(lateHalloween.timeOfDay).toBe("night");
    expect(lateHalloween.holiday).toBe("halloween");
    expect(lateHalloween.idealKey).toBe("autumn-night-halloween");

    // Spring-forward 2026-03-08: 06:30 PDT = 13:30 UTC -> spring dawn
    const springForward = resolveSchedule(new Date("2026-03-08T13:30:00Z"));
    expect(springForward.pacific.hour).toBe(6);
    expect(springForward.pacific.minute).toBe(30);
    expect(springForward.timeOfDay).toBe("dawn");

    // Fall-back 2026-11-01: 06:30 PST = 14:30 UTC -> autumn dawn
    const fallBack = resolveSchedule(new Date("2026-11-01T14:30:00Z"));
    expect(fallBack.pacific.hour).toBe(6);
    expect(fallBack.pacific.minute).toBe(30);
    expect(fallBack.timeOfDay).toBe("dawn");
    expect(getPacificDateTime(new Date("2026-11-01T14:30:00Z")).isoDate).toBe("2026-11-01");
  });

  it("applies the 4-tier fallback chain cleanly", () => {
    const onlyBaseline = new Set(["autumn-dusk", "autumn-night"]);
    expect(
      selectSceneWithFallback({ season: "winter", timeOfDay: "night", holiday: "christmas" }, onlyBaseline)
    ).toEqual({ key: "autumn-night", fallback: true, idealKey: "winter-night-christmas" });
    expect(
      selectSceneWithFallback({ season: "winter", timeOfDay: "day", holiday: null }, onlyBaseline)
    ).toEqual({ key: "autumn-dusk", fallback: true, idealKey: "winter-day" });

    const withWinterBase = new Set(["autumn-dusk", "autumn-night", "winter-night"]);
    expect(
      selectSceneWithFallback({ season: "winter", timeOfDay: "night", holiday: "christmas" }, withWinterBase)
    ).toEqual({ key: "winter-night", fallback: true, idealKey: "winter-night-christmas" });

    const withChristmas = new Set(["autumn-dusk", "winter-night", "winter-night-christmas"]);
    expect(
      selectSceneWithFallback({ season: "winter", timeOfDay: "night", holiday: "christmas" }, withChristmas)
    ).toEqual({ key: "winter-night-christmas", fallback: false, idealKey: "winter-night-christmas" });
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run tests/schedule.test.ts`
Expected: FAIL because `src/schedule.ts` does not exist yet.

- [ ] **Step 5: Implement `src/schedule.ts`**

Implement all exported functions in `src/schedule.ts` using `Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", ... })` (note: normalize `hour === 24` to `0` if `hourCycle: "h23"` isn't honored in older runtimes). For Thanksgiving, compute the 4th Thursday of November using UTC noon arithmetic (`Date.UTC(year, 10, 1)` -> offset to 4th Thursday) and match any `(year, month, day)` falling within `[thu - 3 days, thu + 3 days]` (correctly spanning into Dec 1 in years like 2024). Implement the 4-tier fallback chain in `selectSceneWithFallback`: (1) exact `<season>-<tod>-<holiday>`, (2) `<season>-<tod>`, (3) `autumn-<tod>` then any other ready `<otherSeason>-<tod>`, (4) `autumn-dusk` then first sorted available key.

- [ ] **Step 6: Run tests and typecheck to verify they pass**

Run: `npx vitest run tests/schedule.test.ts && npm run typecheck`
Expected: All tests PASS, zero type errors.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json tsconfig.json .gitignore src/types.ts src/schedule.ts tests/schedule.test.ts
git commit -m "feat: scaffold TypeScript project and Pacific schedule resolver"
```

---

### Task 2: Baseline Asset Extraction from `assets/desk-loop.svg`

**Files:**
- Create: `scripts/extract-baseline.ts`
- Create (generated by script): `scenes/registry.json`, `scenes/bases/autumn-dusk/*`, `scenes/bases/autumn-night/*`
- Test: `tests/extract-baseline.test.ts`

**Interfaces:**
- Consumes: `src/types.ts` (`Registry`, `SceneMeta`, `SEASONS`, `TIMES_OF_DAY`, `HOLIDAYS`)
- Produces:
  - `scripts/extract-baseline.ts`:
    - `export async function extractBaseline(svgPath: string, scenesDir: string): Promise<{ extracted: string[]; registryPath: string }>`
    - CLI execution when invoked directly (`npm run extract-baseline`) using `assets/desk-loop.svg` -> `scenes/`
  - Generated `scenes/registry.json` containing:
    - `defaults` extracted directly from `assets/desk-loop.svg` (`width: 1152`, `height: 576`, `viewBox: "0 0 1344 672"`, exact `#glass` path, `glassScale: 0.7576099210822999`, exact `fingers` `{ x: 578, y: 376, width: 165, height: 66 }`, `blink` `{ x: 585, y: 242, width: 10, height: 8 }`, `cat` `{ x: 1071, y: 373, width: 109, height: 71 }`, `monitorMatrix: "matrix(.29 -.035 0 .85 1049 387)"`, `steamOrigin: { x: 1071, y: 544 }`, and sensible default `anchors`: `windowArch: { x: 300, y: 52 }`, `windowsill: { x: 185, y: 315 }`, `shelf: { x: 1040, y: 170 }`, `deskProp: { x: 865, y: 420 }`, `catCorner: { x: 1040, y: 400 }`)
    - All 16 `(season, timeOfDay)` entries (`autumn-dusk` and `autumn-night` marked `"ready"`, the remaining 14 marked `"draft"`)
    - `holidays: ["halloween", "thanksgiving", "christmas"]`
  - Generated `scenes/bases/autumn-dusk/` and `scenes/bases/autumn-night/`, each with `studio.webp`, `fingers-0..3.png`, `blink.png`, `cat-inhale.png`, `cat-exhale.png`, and `meta.json` (`autumn-dusk` ambient: `["birds", "leaves"]`; `autumn-night` ambient: `["stars"]`).

- [ ] **Step 1: Write failing test in `tests/extract-baseline.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { extractBaseline } from "../scripts/extract-baseline.js";
import type { Registry, SceneMeta } from "../src/types.js";

describe("extractBaseline", () => {
  it("extracts autumn-dusk and autumn-night rasters and seeds registry.json without modifying desk-loop.svg", async () => {
    const outDir = await mkdtemp(path.join(tmpdir(), "desk-extract-"));
    const srcSvg = path.resolve("assets/desk-loop.svg");
    const before = await readFile(srcSvg);

    const res = await extractBaseline(srcSvg, outDir);
    expect(res.extracted).toEqual(["autumn-dusk", "autumn-night"]);

    const registry = JSON.parse(await readFile(res.registryPath, "utf8")) as Registry;
    expect(registry.scenes).toHaveLength(16);
    expect(registry.scenes.filter((s) => s.status === "ready").map((s) => `${s.season}-${s.timeOfDay}`)).toEqual([
      "autumn-dusk",
      "autumn-night",
    ]);
    expect(registry.defaults.patches.fingers).toEqual({ x: 578, y: 376, width: 165, height: 66 });
    expect(registry.defaults.glassClipPath).toMatch(/^M60 226/);

    const expectedFiles = [
      "studio.webp",
      "fingers-0.png",
      "fingers-1.png",
      "fingers-2.png",
      "fingers-3.png",
      "blink.png",
      "cat-inhale.png",
      "cat-exhale.png",
      "meta.json",
    ];
    for (const scene of ["autumn-dusk", "autumn-night"]) {
      for (const file of expectedFiles) {
        const st = await stat(path.join(outDir, "bases", scene, file));
        expect(st.size).toBeGreaterThan(0);
      }
    }

    const nightMeta = JSON.parse(
      await readFile(path.join(outDir, "bases/autumn-night/meta.json"), "utf8")
    ) as SceneMeta;
    expect(nightMeta.ambient).toContain("stars");
    expect(await readFile(srcSvg)).toEqual(before);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/extract-baseline.test.ts`
Expected: FAIL because `scripts/extract-baseline.ts` does not exist yet.

- [ ] **Step 3: Implement `scripts/extract-baseline.ts`**

Parse `<clipPath id="glass"><path d="..."/></clipPath>` and each `<image id="..." x="..." y="..." width="..." height="..." href="data:image/...;base64,..."/>` from `assets/desk-loop.svg`. Map `evening-*` -> `scenes/bases/autumn-dusk/` and `night-*` -> `scenes/bases/autumn-night/`, decoding base64 payloads directly to `studio.webp`, `fingers-0..3.png`, `blink.png`, `cat-inhale.png`, `cat-exhale.png`. Write `meta.json` for both and `scenes/registry.json` (preserving any existing non-draft statuses if re-run idempotently).

- [ ] **Step 4: Run test and execute `npm run extract-baseline`**

Run: `npx vitest run tests/extract-baseline.test.ts && npm run extract-baseline`
Expected: Test PASSES; `scenes/registry.json`, `scenes/bases/autumn-dusk/`, and `scenes/bases/autumn-night/` are created.

- [ ] **Step 5: Commit**

```bash
git add scripts/extract-baseline.ts tests/extract-baseline.test.ts scenes/
git commit -m "feat: extract autumn-dusk and autumn-night baseline scenes from desk-loop.svg"
```

---

### Task 3: Deterministic SVG Compiler & Ambient/Holiday Layering

**Files:**
- Create: `src/ambient.ts`
- Create: `src/compiler.ts`
- Create: `scripts/build-scenes.ts`
- Test: `tests/compiler.test.ts`

**Interfaces:**
- Consumes: `src/types.ts` (`Registry`, `SceneMeta`, `OverlayDef`, `Manifest`, `SceneKey`, `Season`, `TimeOfDay`, `AmbientEffect`)
- Produces:
  - `src/ambient.ts`:
    - `export function getBaseMotionCss(): string` (typing `p0`–`p3`, `eyelid`, `breath1`–`breath2`, `line1`–`line3`, `caret`, `carriage`, `vapor`, plus `@media(prefers-reduced-motion:reduce)`)
    - `export function renderAmbientWindowLayer(effects: readonly AmbientEffect[]): { css: string; svg: string }` (supports `stars` + arcing moon & `birds` carried over faithfully from `desk-loop.svg`, plus deterministic CSS-animated `snow`, `leaves`, `petals`, `fireflies`, `clouds`)
    - `export function renderInteriorMotionLayer(monitorMatrix: string, steamOrigin: { x: number; y: number }, steamEnabled: boolean): string`
  - `src/compiler.ts`:
    - `export const MAX_SVG_BYTES = 614_400;` (600 KB)
    - `export interface CompiledScene { key: SceneKey; svg: string; bytes: number; hash: string; }`
    - `export async function compileScene(params: { scenesDir: string; registry: Registry; season: Season; timeOfDay: TimeOfDay; holiday?: Holiday }): Promise<CompiledScene>`
    - `export async function buildAllScenes(scenesDir: string, outDir: string): Promise<Manifest>`
  - `scripts/build-scenes.ts`: CLI calling `buildAllScenes("scenes", "dist/scenes")` and printing compiled scene keys + byte sizes.

- [ ] **Step 1: Write failing tests in `tests/compiler.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildAllScenes, compileScene, MAX_SVG_BYTES } from "../src/compiler.js";
import type { OverlayDef, Registry } from "../src/types.js";

describe("SVG compiler", () => {
  it("compiles autumn-dusk and autumn-night deterministically under 600 KB with self-contained URIs and reduced-motion CSS", async () => {
    const out1 = await mkdtemp(path.join(tmpdir(), "desk-build-1-"));
    const out2 = await mkdtemp(path.join(tmpdir(), "desk-build-2-"));

    const m1 = await buildAllScenes(path.resolve("scenes"), out1);
    const m2 = await buildAllScenes(path.resolve("scenes"), out2);

    expect(Object.keys(m1.scenes).sort()).toEqual(["autumn-dusk", "autumn-night"]);
    expect(m1.buildHash).toBe(m2.buildHash);

    for (const key of ["autumn-dusk", "autumn-night"]) {
      const svg1 = await readFile(path.join(out1, `${key}.svg`), "utf8");
      const svg2 = await readFile(path.join(out2, `${key}.svg`), "utf8");
      expect(svg1).toBe(svg2);
      expect(Buffer.byteLength(svg1, "utf8")).toBeLessThanOrEqual(MAX_SVG_BYTES);
      expect(svg1).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg1).toContain("<title id=\"title\">");
      expect(svg1).toContain("<desc id=\"desc\">");
      expect(svg1).toContain("prefers-reduced-motion:reduce");
      expect(svg1).not.toContain("<script");
      expect(svg1).not.toMatch(/href="https?:\/\//);
      expect(svg1).toContain("data:image/webp;base64,");
      expect(svg1).toContain("data:image/png;base64,");
    }

    // Single time-of-day mood: autumn-dusk must not embed nightfall crossfade
    const duskSvg = await readFile(path.join(out1, "autumn-dusk.svg"), "utf8");
    expect(duskSvg).not.toContain("@keyframes nightfall");
    const nightSvg = await readFile(path.join(out1, "autumn-night.svg"), "utf8");
    expect(nightSvg).toContain('class="stars"');
  });

  it("layers additive holiday overlays with per-time-of-day raster asset selection and fails on missing asset or >600KB SVG (Review Focus #5)", async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), "desk-holiday-"));
    await cp(path.resolve("scenes"), workDir, { recursive: true });
    const holidayDir = path.join(workDir, "holidays/halloween");
    await mkdir(path.join(holidayDir, "assets"), { recursive: true });

    // 1x1 transparent PNG fixture
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64"
    );
    await writeFile(path.join(holidayDir, "assets/pumpkin-dusk.png"), tinyPng);
    await writeFile(path.join(holidayDir, "assets/pumpkin-night.png"), tinyPng);

    const overlay: OverlayDef = {
      holiday: "halloween",
      seasons: ["autumn"],
      windowSvg: `<g class="holiday-window"><circle cx="120" cy="120" r="3" fill="#222"/></g>`,
      interiorSvg: `<g class="holiday-interior" data-tod="{{tod}}"></g>`,
      rasterProps: [
        {
          anchor: "windowsill",
          width: 40,
          height: 40,
          files: { dusk: "assets/pumpkin-dusk.png", night: "assets/pumpkin-night.png" },
        },
      ],
    };
    await writeFile(path.join(holidayDir, "overlay.json"), JSON.stringify(overlay, null, 2));

    const outDir = await mkdtemp(path.join(tmpdir(), "desk-holiday-out-"));
    const manifest = await buildAllScenes(workDir, outDir);
    expect(manifest.scenes["autumn-dusk-halloween"]).toBeDefined();
    expect(manifest.scenes["autumn-night-halloween"]).toBeDefined();

    const halloweenSvg = await readFile(path.join(outDir, "autumn-night-halloween.svg"), "utf8");
    expect(halloweenSvg).toContain('class="holiday-window"');
    expect(halloweenSvg).toContain('data-tod="night"');

    // Missing asset file must fail loudly
    const brokenOverlay: OverlayDef = {
      ...overlay,
      rasterProps: [{ anchor: "windowsill", width: 40, height: 40, files: { night: "assets/does-not-exist.png" } }],
    };
    await writeFile(path.join(holidayDir, "overlay.json"), JSON.stringify(brokenOverlay));
    const registry = JSON.parse(await readFile(path.join(workDir, "registry.json"), "utf8")) as Registry;
    await expect(
      compileScene({ scenesDir: workDir, registry, season: "autumn", timeOfDay: "night", holiday: "halloween" })
    ).rejects.toThrow(/missing overlay asset/i);

    // Oversized SVG (>600KB) must fail loudly
    const hugeOverlay: OverlayDef = {
      holiday: "halloween",
      seasons: ["autumn"],
      interiorSvg: `<g>${"a".repeat(MAX_SVG_BYTES)}</g>`,
    };
    await writeFile(path.join(holidayDir, "overlay.json"), JSON.stringify(hugeOverlay));
    await expect(
      compileScene({ scenesDir: workDir, registry, season: "autumn", timeOfDay: "night", holiday: "halloween" })
    ).rejects.toThrow(/exceeds 600 KB budget/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/compiler.test.ts`
Expected: FAIL because `src/ambient.ts` and `src/compiler.ts` do not exist yet.

- [ ] **Step 3: Implement `src/ambient.ts`, `src/compiler.ts`, and `scripts/build-scenes.ts`**

- In `src/ambient.ts`: preserve the exact typing/blink/cat/caret/vapor keyframes and starfield/moon/bird geometry from `assets/desk-loop.svg` (dropping the 180s `nightfall`/`star-rise` fade so `stars` are steady-visible in night scenes while twinkling via `.mica` and arcing the moon). Add deterministic pure-SVG CSS animations for `snow`, `leaves`, `petals`, `fireflies`, and `clouds`, and ensure `@media(prefers-reduced-motion:reduce)` disables all animations cleanly.
- In `src/compiler.ts`: merge `registry.defaults` with per-scene `meta.json` overrides; inline `studio.webp` and the 7 patches as base64 data URIs; assemble the exact 5-layer stack from Section 4.4 of the spec; scan `scenes/holidays/*/overlay.json` (treating a missing `scenes/holidays/` directory as zero overlays); when a holiday overlay exists for `(season, holiday)`, resolve `files[timeOfDay] ?? files.default` (throwing `Missing overlay asset: ...` if referenced file doesn't exist), place each raster prop at `anchor + offset`, substitute `{{tod}}` in overlay SVG/CSS; enforce `bytes <= MAX_SVG_BYTES` (throwing `... exceeds 600 KB budget`); hash each SVG with SHA-256 (12 hex chars) and emit deterministic `manifest.json` sorted by scene key.
- In `scripts/build-scenes.ts`: run `buildAllScenes("scenes", "dist/scenes")`.

- [ ] **Step 4: Run tests and `npm run build:scenes`**

Run: `npx vitest run tests/compiler.test.ts && npm run build:scenes && npm run typecheck`
Expected: All tests PASS; `dist/scenes/autumn-dusk.svg`, `dist/scenes/autumn-night.svg`, and `dist/scenes/manifest.json` created cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/ambient.ts src/compiler.ts scripts/build-scenes.ts tests/compiler.test.ts
git commit -m "feat: add deterministic SVG compiler with ambient and holiday layering"
```

---

### Task 4: Local Workshop Preview Gallery

**Files:**
- Create: `scripts/preview-gallery.ts`
- Modify: `scripts/build-scenes.ts` (call `generatePreviewGallery` after `buildAllScenes`)
- Test: `tests/preview-gallery.test.ts`

**Interfaces:**
- Consumes: `src/types.ts` (`Manifest`, `Registry`), `src/compiler.ts` (`buildAllScenes`)
- Produces:
  - `scripts/preview-gallery.ts`:
    - `export async function generatePreviewGallery(params: { scenesDir: string; scenesOutDir: string; previewOutDir: string; manifest: Manifest }): Promise<string>` (returns path to `dist/preview/index.html`)

- [ ] **Step 1: Write failing test in `tests/preview-gallery.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildAllScenes } from "../src/compiler.js";
import { generatePreviewGallery } from "../scripts/preview-gallery.js";

describe("generatePreviewGallery", () => {
  it("writes a standalone preview gallery outside dist/scenes with debug, size, holiday, and reduced-motion controls", async () => {
    const tmp = await mkdtemp(path.join(tmpdir(), "desk-preview-"));
    const scenesOutDir = path.join(tmp, "scenes");
    const previewOutDir = path.join(tmp, "preview");

    const manifest = await buildAllScenes(path.resolve("scenes"), scenesOutDir);
    const htmlPath = await generatePreviewGallery({
      scenesDir: path.resolve("scenes"),
      scenesOutDir,
      previewOutDir,
      manifest,
    });

    expect(htmlPath).toBe(path.join(previewOutDir, "index.html"));
    const html = await readFile(htmlPath, "utf8");
    expect(html).toContain("autumn-dusk");
    expect(html).toContain("autumn-night");
    expect(html).toContain("1152");
    expect(html).toContain("1344");
    expect(html).toContain("data-toggle=\"debug\"");
    expect(html).toContain("data-toggle=\"reduced-motion\"");
    expect(html).toContain("data-filter=\"holiday\"");
    // Ensure preview HTML is NOT inside scenesOutDir (which gets deployed to Cloudflare ASSETS)
    await expect(stat(path.join(scenesOutDir, "index.html"))).rejects.toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/preview-gallery.test.ts`
Expected: FAIL because `scripts/preview-gallery.ts` does not exist yet.

- [ ] **Step 3: Implement `scripts/preview-gallery.ts` and wire into `scripts/build-scenes.ts`**

Generate a self-contained local HTML gallery at `dist/preview/index.html` referencing `../scenes/<key>.svg` (so opening via any static server or `file://` works cleanly). Include:
- Size switcher (`1152×576` README display size vs. `1344×672` native canvas)
- Side-by-side grid of all built scenes + byte-size badges + status indicators for draft slots from `scenes/registry.json`
- Holiday filter (`base` / `halloween` / `thanksgiving` / `christmas` / `all`)
- Alignment debug SVG overlay drawing the `#glass` clip path, sprite patch rects (`fingers`, `blink`, `cat`), named holiday anchor dots (`windowArch`, `windowsill`, `shelf`, `deskProp`, `catCorner`), monitor origin, and steam origin
- Reduced-motion toggle (injects a preview class/attribute or renders a paused snapshot note)

Wire `generatePreviewGallery` into `scripts/build-scenes.ts` writing to `dist/preview/`.

- [ ] **Step 4: Run tests and verify `npm run build:scenes`**

Run: `npx vitest run tests/preview-gallery.test.ts && npm run build:scenes`
Expected: Test PASSES; `dist/preview/index.html` generated outside `dist/scenes/`.

- [ ] **Step 5: Commit**

```bash
git add scripts/preview-gallery.ts scripts/build-scenes.ts tests/preview-gallery.test.ts
git commit -m "feat: add local workshop preview gallery with alignment debug overlay"
```

---

### Task 5: Raw-to-Patch Workshop Diff-Cropping Helper

**Files:**
- Create: `scripts/slice-patches.ts`
- Test: `tests/slice-patches.test.ts`

**Interfaces:**
- Consumes: `src/types.ts` (`Rect`)
- Produces:
  - `scripts/slice-patches.ts`:
    - `export interface SlicePatchOptions { threshold?: number; padding?: number; roi?: Rect; }`
    - `export interface SlicedPatchResult { rect: Rect; pngPath: string; changedPixels: number; }`
    - `export async function encodeBaseStudio(inputPath: string, outputWebpPath: string, width?: number, height?: number): Promise<{ width: number; height: number; bytes: number }>`
    - `export async function diffCropPatch(baseImagePath: string, poseImagePath: string, outputPngPath: string, options?: SlicePatchOptions): Promise<SlicedPatchResult>`
    - CLI support (`npm run slice-patches -- --base ... --pose ... --out ... [--threshold 18] [--padding 2] [--roi x,y,w,h]`)

- [ ] **Step 1: Write failing tests in `tests/slice-patches.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { diffCropPatch, encodeBaseStudio } from "../scripts/slice-patches.js";

describe("slice-patches workshop helper", () => {
  it("encodes base image to 1344x672 WebP and diff-crops a transparent PNG patch ignoring sub-threshold jitter (Review Focus #4)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "desk-slice-"));
    const W = 120;
    const H = 80;
    const baseBuf = Buffer.alloc(W * H * 4);
    const poseBuf = Buffer.alloc(W * H * 4);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        baseBuf[i] = 40; baseBuf[i + 1] = 60; baseBuf[i + 2] = 80; baseBuf[i + 3] = 255;
        // Inject +-3 LSB noise across the entire frame to simulate AI render jitter
        const jitter = (x + y) % 2 === 0 ? 3 : -3;
        poseBuf[i] = 40 + jitter; poseBuf[i + 1] = 60; poseBuf[i + 2] = 80; poseBuf[i + 3] = 255;
        // Real motion region: (30..44, 20..29)
        if (x >= 30 && x < 45 && y >= 20 && y < 30) {
          poseBuf[i] = 220; poseBuf[i + 1] = 140; poseBuf[i + 2] = 90; poseBuf[i + 3] = 255;
        }
      }
    }

    const basePath = path.join(dir, "base.png");
    const posePath = path.join(dir, "pose.png");
    await sharp(baseBuf, { raw: { width: W, height: H, channels: 4 } }).png().toFile(basePath);
    await sharp(poseBuf, { raw: { width: W, height: H, channels: 4 } }).png().toFile(posePath);

    const webpPath = path.join(dir, "studio.webp");
    const encoded = await encodeBaseStudio(basePath, webpPath, 1344, 672);
    expect(encoded.width).toBe(1344);
    expect(encoded.height).toBe(672);
    expect(encoded.bytes).toBeGreaterThan(0);

    const patchPath = path.join(dir, "patch.png");
    const sliced = await diffCropPatch(basePath, posePath, patchPath, { threshold: 16, padding: 2 });
    expect(sliced.rect).toEqual({ x: 28, y: 18, width: 19, height: 14 });
    expect(sliced.changedPixels).toBe(150);

    const meta = await sharp(patchPath).metadata();
    expect(meta.width).toBe(19);
    expect(meta.height).toBe(14);
    expect(meta.channels).toBe(4);
  });

  it("throws a clear error when pose frame has zero pixels exceeding diff threshold (Review Focus #4)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "desk-slice-empty-"));
    const basePath = path.join(dir, "base.png");
    await sharp({ create: { width: 40, height: 40, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 1 } } })
      .png()
      .toFile(basePath);

    await expect(
      diffCropPatch(basePath, basePath, path.join(dir, "empty.png"), { threshold: 16 })
    ).rejects.toThrow(/no differing pixels/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/slice-patches.test.ts`
Expected: FAIL because `scripts/slice-patches.ts` does not exist yet.

- [ ] **Step 3: Implement `scripts/slice-patches.ts`**

Use `sharp` to decode raw RGBA buffers for `baseImagePath` and `poseImagePath` (validating identical dimensions). Restrict comparison to `roi` if supplied; compute max per-channel RGB difference `>= threshold` (default `18`) to build a tight bounding box expanded by `padding` (default `2`, clamped to image bounds). Throw `No differing pixels found above threshold ...` if count is `0`. Write only the changed pixels (preserving alpha = 255 on changed pixels and 0 on unchanged pixels within the crop) to a lossless PNG at `outputPngPath`. Implement `encodeBaseStudio` resizing to `1344×672` and encoding WebP (`quality: 82`). Add thin CLI parsing when run directly.

- [ ] **Step 4: Run test and typecheck**

Run: `npx vitest run tests/slice-patches.test.ts && npm run typecheck`
Expected: PASS, zero type errors.

- [ ] **Step 5: Commit**

```bash
git add scripts/slice-patches.ts tests/slice-patches.test.ts
git commit -m "feat: add raw-to-patch diff-cropping helper for scene workshopping"
```

---

### Task 6: Cloudflare Worker & Static Assets Serving

**Files:**
- Create: `wrangler.jsonc`
- Create: `worker/index.ts`
- Modify: `package.json` (add `"cf:types": "wrangler types"`, `"dev": "wrangler dev"`, `"deploy": "wrangler deploy"`)
- Test: `tests/worker.test.ts`

**Interfaces:**
- Consumes: `src/types.ts` (`SEASONS`, `TIMES_OF_DAY`, `HOLIDAYS`, `Manifest`, `Season`, `TimeOfDay`, `Holiday`), `src/schedule.ts` (`resolveSchedule`, `selectSceneWithFallback`)
- Produces:
  - `wrangler.jsonc`:
    - `name: "edward-desk-scene"`, `main: "./worker/index.ts"`, `compatibility_date: "2026-12-04"`
    - `observability: { enabled: true, traces: { enabled: true } }`
    - `assets: { directory: "./dist/scenes", binding: "ASSETS", run_worker_first: true }`
  - `worker/index.ts`:
    - `export interface Env { ASSETS: Fetcher; }`
    - `export default { async fetch(request: Request, env: Env): Promise<Response> }`
    - Routes:
      - `GET`/`HEAD` `/` and `/desk.svg`: resolves schedule (with optional validated `?at=<ISO>` or `?season=<s>&time=<t>&holiday=<h|none>`), fetches `/manifest.json` and `/<resolvedKey>.svg` via `env.ASSETS.fetch(new Request("https://assets.local/..."))`, returns `Content-Type: image/svg+xml; charset=utf-8`, `Cache-Control: public, max-age=0, s-maxage=60, stale-while-revalidate=30`, `ETag: "<key>-<hash>"`, `X-Desk-Scene: <key>`, `X-Desk-Fallback: <true|false>`, `304` on matching `If-None-Match`, empty body on `HEAD`, and emits one structured JSON log line per request.
      - `GET` `/health`: returns `200` JSON `{ pacific, idealKey, resolvedKey, fallback, availableScenes }` with `Cache-Control: no-store`.
      - Invalid query params -> `400` JSON `{ error }`; unknown routes -> `404` JSON `{ error }`; unsupported methods -> `405`.

- [ ] **Step 1: Write failing tests in `tests/worker.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import worker, { type Env } from "../worker/index.js";
import type { Manifest } from "../src/types.js";

function createMockEnv(files: Record<string, string>): Env {
  return {
    ASSETS: {
      fetch: async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
        const body = files[url.pathname];
        if (body === undefined) return new Response("Not Found", { status: 404 });
        const ct = url.pathname.endsWith(".json") ? "application/json" : "image/svg+xml; charset=utf-8";
        return new Response(body, { status: 200, headers: { "Content-Type": ct } });
      },
    } as unknown as Fetcher,
  };
}

const manifest: Manifest = {
  buildHash: "abc123def456",
  scenes: {
    "autumn-dusk": { key: "autumn-dusk", file: "autumn-dusk.svg", bytes: 42, hash: "111111111111" },
    "autumn-night": { key: "autumn-night", file: "autumn-night.svg", bytes: 44, hash: "222222222222" },
  },
};

const env = createMockEnv({
  "/manifest.json": JSON.stringify(manifest),
  "/autumn-dusk.svg": "<svg id='dusk'/>",
  "/autumn-night.svg": "<svg id='night'/>",
});

describe("Cloudflare Worker", () => {
  it("serves resolved SVG with cache, ETag, and debug headers for GET /desk.svg, GET /, and ?at= override", async () => {
    const res = await worker.fetch(new Request("https://desk.workers.dev/desk.svg?at=2026-10-15T21:00:00-07:00"), env);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=60, stale-while-revalidate=30");
    expect(res.headers.get("ETag")).toBe('"autumn-night-222222222222"');
    expect(res.headers.get("X-Desk-Scene")).toBe("autumn-night");
    expect(res.headers.get("X-Desk-Fallback")).toBe("false");
    expect(await res.text()).toBe("<svg id='night'/>");

    const rootRes = await worker.fetch(new Request("https://desk.workers.dev/?at=2026-10-15T18:00:00-07:00"), env);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("X-Desk-Scene")).toBe("autumn-dusk");
  });

  it("supports season/time/holiday overrides and reports fallback accurately", async () => {
    const res = await worker.fetch(
      new Request("https://desk.workers.dev/desk.svg?season=winter&time=night&holiday=christmas"),
      env
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Desk-Scene")).toBe("autumn-night");
    expect(res.headers.get("X-Desk-Fallback")).toBe("true");
  });

  it("handles HEAD and If-None-Match 304 responses (Review Focus #3)", async () => {
    const headRes = await worker.fetch(
      new Request("https://desk.workers.dev/desk.svg?season=autumn&time=dusk", { method: "HEAD" }),
      env
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("ETag")).toBe('"autumn-dusk-111111111111"');
    expect(await headRes.text()).toBe("");

    const notMod = await worker.fetch(
      new Request("https://desk.workers.dev/desk.svg?season=autumn&time=dusk", {
        headers: { "If-None-Match": '"autumn-dusk-111111111111"' },
      }),
      env
    );
    expect(notMod.status).toBe(304);
    expect(notMod.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=60, stale-while-revalidate=30");
    expect(notMod.headers.get("ETag")).toBe('"autumn-dusk-111111111111"');
  });

  it("rejects malformed or path-traversal preview parameters with 400 (Review Focus #2)", async () => {
    for (const q of [
      "?season=../../etc&time=night",
      "?season=autumn&time=midnight",
      "?season=autumn&time=dusk&holiday=bogus",
      "?at=not-a-date",
    ]) {
      const res = await worker.fetch(new Request(`https://desk.workers.dev/desk.svg${q}`), env);
      expect(res.status).toBe(400);
    }
  });

  it("returns structured JSON on GET /health and 404 on unknown routes", async () => {
    const health = await worker.fetch(new Request("https://desk.workers.dev/health?at=2026-12-20T12:00:00-08:00"), env);
    expect(health.status).toBe(200);
    const body = (await health.json()) as Record<string, unknown>;
    expect(body.idealKey).toBe("winter-day-christmas");
    expect(body.resolvedKey).toBe("autumn-dusk");
    expect(body.fallback).toBe(true);

    const missing = await worker.fetch(new Request("https://desk.workers.dev/unknown"), env);
    expect(missing.status).toBe(404);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/worker.test.ts`
Expected: FAIL because `worker/index.ts` does not exist yet.

- [ ] **Step 3: Create `wrangler.jsonc`, implement `worker/index.ts`, update `package.json`, and run `wrangler types`**

Create `wrangler.jsonc` with exact config from Interfaces (including `observability.enabled: true`, `observability.traces.enabled: true`, `assets.directory: "./dist/scenes"`, `assets.binding: "ASSETS"`, `assets.run_worker_first: true`). Implement `worker/index.ts` strictly validating query params against `SEASONS`, `TIMES_OF_DAY`, and `HOLIDAYS` (`"none"` clears holiday), fetching `"/manifest.json"` and `"/${entry.file}"` from `env.ASSETS` (since `dist/scenes/` is the `ASSETS` root, compiled SVGs live at `/<key>.svg`), supporting `GET`/`HEAD` on `/` and `/desk.svg`, `If-None-Match` `304`, `GET /health`, and structured JSON `console.log(JSON.stringify({ route, idealKey, resolvedKey, fallback, status }))`. Run `npm run cf:types` to generate `worker-configuration.d.ts` and include it in `tsconfig.json`.

- [ ] **Step 4: Run full test suite and typecheck**

Run: `npx vitest run && npm run typecheck`
Expected: All tests PASS, zero type errors.

- [ ] **Step 5: Commit**

```bash
git add wrangler.jsonc worker/index.ts worker-configuration.d.ts package.json tsconfig.json tests/worker.test.ts
git commit -m "feat: add Cloudflare Worker endpoint with Static Assets and preview overrides"
```

---

### Task 7: GitHub Actions Push-to-`main` Deploy Workflow & End-to-End Phase 1 Verification

**Files:**
- Create: `.github/workflows/deploy.yml`

**Interfaces:**
- Consumes: `package.json` scripts (`typecheck`, `test`, `build:scenes`), `wrangler.jsonc`
- Produces: `.github/workflows/deploy.yml` deploying on `push` to `main` and `workflow_dispatch` using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets (zero `schedule:` triggers)

- [ ] **Step 1: Create `.github/workflows/deploy.yml`**

Triggers: `on: { push: { branches: [main] }, workflow_dispatch: {} }`. Single job `build-and-deploy` on `ubuntu-latest`:
1. `actions/checkout@v4`
2. `actions/setup-node@v4` (`node-version: "22"`, `cache: "npm"`)
3. `npm ci`
4. `npm run typecheck`
5. `npm test`
6. `npm run build:scenes`
7. `npx wrangler deploy` with `CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}` and `CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`

- [ ] **Step 2: Run full end-to-end Phase 1 verification**

Run:
```bash
npm run typecheck && npm test && npm run build:scenes && npx wrangler deploy --dry-run --outdir /tmp/desk-worker-dryrun
```
And verify `README.md` and `assets/desk-loop.svg` were not modified by Phase 1 tasks:
```bash
git diff --name-only HEAD -- README.md assets/desk-loop.svg
```
Expected: Typecheck passes, all Vitest suites pass, `dist/scenes/autumn-dusk.svg` and `dist/scenes/autumn-night.svg` and `dist/scenes/manifest.json` and `dist/preview/index.html` exist, `wrangler deploy --dry-run` succeeds, and neither `README.md` nor `assets/desk-loop.svg` has Phase 1 changes.

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/deploy.yml
git commit -m "ci: add push-to-main Cloudflare Worker deploy workflow"
```

---

## Phase 2 Handoff (After This Plan)

Once Phase 1 is implemented and deployed to `*.workers.dev`:
1. Workshop the remaining 14 seasonal bases (`winter`, `spring`, `summer`, plus `autumn-dawn`/`autumn-day`) and 3 holiday overlays (`halloween`, `thanksgiving`, `christmas`) one scene at a time in-session, slicing patches with `npm run slice-patches` and inspecting each in `dist/preview/index.html` and live `?season=&time=&holiday=` preview URLs.
2. When Edward is happy with the initial settled scenes, embed `https://<worker-url>/desk.svg` in `README.md` and verify GitHub Camo cache refresh across a time-of-day boundary.
