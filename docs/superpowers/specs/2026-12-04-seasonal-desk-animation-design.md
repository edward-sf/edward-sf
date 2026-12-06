# Seasonal & Holiday Animated Desk Scene — Design Spec

**Date:** 2026-12-04  
**Repository:** `edward-sf/edward-sf` (GitHub profile README)  
**Status:** Ready for user approval (builder-checked)

---

## 1. Intent & Why

This project expands Edward's existing animated desk illustration (`assets/desk-loop.svg`, *"The window seat"*) into a living header for his GitHub profile `README.md`.

While Edward's portfolio website remains formal and authoritative, his GitHub profile README is a space for personality and whimsy. Having the cozy desk scene shift across the time of day, seasons, and major holidays makes the profile feel alive and personal—a fun craft project with no hard deadline, built in a repo whose sole purpose is hosting this profile.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **16 full seasonal studio scenes:** Spring, Summer, Autumn, and Winter × Dawn, Day, Dusk, and Night, each anchored to the painterly style and `1344×672` geometry of `assets/desk-loop.svg` while allowing seasonal outfits, room details, and natural indoor/outdoor lighting shifts.
- **Modular holiday overlays:** Starting with **Halloween**, **Thanksgiving**, and **Christmas**, layered cleanly over the active seasonal scene across all 4 times of day—structured so adding new holidays later requires only adding an overlay pack and a calendar entry.
- **Single time-of-day mood per SVG:** Each served SVG stays anchored to its current time-of-day lighting (rather than cross-fading sunset into night inside a single file), while preserving and extending ambient CSS loops (typing hands, eye blink, sleeping cat breathing, monitor typing + blinking caret, steaming mug / seasonal drink, plus period- and season-appropriate window motion).
- **Zero-maintenance dynamic delivery:** Embed a single stable URL in `README.md` served by a tiny dynamic endpoint that resolves current Pacific Time (`America/Los_Angeles`) with seasonal daylight shifts and holiday windows—no scheduled cron commits on `main`, no 60-day GitHub Actions cron auto-disable.
- **Incremental, scene-by-scene workshopping:** Build the pipeline, preview gallery, and dynamic serving infrastructure first (bootstrapped from the two scenes already inside `assets/desk-loop.svg`), so Edward can workshop each remaining scene and holiday overlay one at a time before locking in visual details.
- **Accessibility:** Preserve `@media (prefers-reduced-motion: reduce)` support in every compiled SVG.

### Non-Goals
- Live external weather API integration (scenes reflect Pacific calendar season, time of day, and holiday dates—not live meteorology).
- Client-side JavaScript inside SVGs (GitHub's image pipeline strips scripts from README SVGs).
- Changes to Edward's external portfolio website.
- Locking in final creative props, outfits, or exact compositions for all 16 scenes upfront—each scene will be workshopped individually with Edward during implementation.

### Anti-Goals (Failure Modes to Avoid)
- **Visual drift or visible seams:** Typing hand patches, eyelid blinks, cat breathing patches, monitor typing overlays, or window clip masks drifting out of alignment with the base artwork.
- **Flat relighting or loss of warmth:** Replacing painterly lighting and cozy desk-lamp atmosphere with flat CSS color filters or sterile vector redraws.
- **Stale README caching or silent freezing:** GitHub's Camo image proxy serving an outdated time of day for hours, or a scheduled workflow silently pausing after 60 days.
- **Polluted git history or bloated blobs:** Accumulating thousands of automated commits on `main` or duplicating ~450 KB compiled SVGs in git history.

---

## 3. Approaches Considered & Decisions Made

### A. Scene & Overlay Composition
1. **Layered Studio + 16 Window Views (Rejected):** Reuse 4 pixel-locked interior lighting shells with transparent window cutouts behind the existing `#glass` clip path, swapping 16 outdoor window views and lightweight room props. *Trade-off:* Lowest art workload and guaranteed interior alignment, but keeps Edward's outfit and room furniture static year-round.
2. **16 Full Seasonal Studio Scenes + Modular Holiday Overlays (Selected by user):** Generate 16 full-room scenes anchored to `assets/desk-loop.svg` (allowing seasonal outfits, indoor bounce lighting, and room changes) with matched animated sprite patches per scene, plus modular holiday overlay packs layered on top. *Why chosen:* There is no deadline, the project is for fun, and this repo exists solely for the profile README—so richer seasonal transformation inside the room is worth the extra art effort.

### B. README Update & Delivery Mechanism
1. **Deterministic 1-line `README.md` commits via GitHub Actions cron (Rejected):** Swap the image path in `README.md` ~4×/day. *Trade-off:* 100% self-contained in GitHub, but adds ~1,460 commits/year to `main` and hits GitHub's 60-day inactivity auto-disable on scheduled workflows unless worked around.
2. **Single-commit amend/force-push on `main` (Rejected):** Amend a single top scene-update commit on `main`. *Trade-off:* Clean git history, but still subject to the 60-day auto-disable and causes rebase friction when editing `README.md` locally.
3. **Tiny Dynamic Serverless Endpoint (Selected by user):** Keep source assets and build tooling in this repo, deploy compiled SVGs alongside a tiny dynamic HTTP endpoint, and embed one static image URL in `README.md`. *Why chosen:* Most robust long-term maintainability—zero cron commits, zero 60-day disable risk, and exact Pacific Time switching.

---

## 4. System Architecture

> **Decision attribution:** Items marked *(user decision)* reflect Edward's explicit choices; items marked *(agent call)* are concrete technical defaults proposed for review and easy to adjust.

### 4.1 High-Level Flow

```
Source Assets (git)           Build & Deploy (push to main)        Runtime (Cloudflare Worker)
───────────────────           ─────────────────────────────        ───────────────────────────
scenes/                       scripts/build-scenes                 GET /desk.svg
 ├─ registry.json        ──▶   ├─ Validates manifests & assets ──▶  ├─ Current America/Los_Angeles time
 ├─ bases/<season>-<tod>/      ├─ Compiles deterministic SVGs       ├─ Resolve (season, tod, holiday?)
 └─ holidays/<holiday>/        │   into dist/scenes/<key>.svg       ├─ Apply fallback if scene not ready
                               ├─ Emits dist/scenes/manifest.json   ├─ env.ASSETS.fetch(/scenes/<key>.svg)
                               └─ Builds local preview gallery      └─ Return image/svg+xml + short cache
                                  (excluded from Worker deploy)
```

### 4.2 Hosting Platform *(user decision: Cloudflare Workers on `*.workers.dev`)*
- **Cloudflare Workers with Workers Static Assets** (`assets: { directory: "./dist/scenes", binding: "ASSETS" }`).
- **Why:** Free tier easily accommodates 28+ compiled SVGs (~400 KB each, ~11–14 MB total; static assets allow up to 25 MiB per file and 20,000 files), keeps the Worker script bundle tiny (just routing + calendar math), supports `env.ASSETS.fetch()`, and runs globally with sub-50 ms responses for GitHub's Camo proxy.
- **URL:** Default `*.workers.dev` subdomain. Because GitHub proxies all README images through `camo.githubusercontent.com`, profile visitors never connect to `*.workers.dev` directly (avoiding corporate firewall blocks on `workers.dev`), and a custom domain can be attached later with a one-line `README.md` change if desired.
- **Configuration defaults:** Current `compatibility_date`, `observability.enabled: true`, and `observability.traces.enabled: true` in `wrangler.jsonc`. *(agent call)*
- **CI/CD:** A GitHub Actions workflow triggered **only on push to `main`** (and `workflow_dispatch`) runs tests, compiles `dist/scenes/`, and deploys the Worker via Wrangler. No `schedule:` triggers exist, eliminating the 60-day auto-disable problem. *(agent call)*

### 4.2.1 Delivery Phases & `README.md` Cutover *(user decision: hold off on `README.md` until backend + assets are settled)*
- **Phase 1 — Infrastructure, 2-Scene Bootstrap & Workshop Tooling:** Extract `autumn-dusk` and `autumn-night` from `assets/desk-loop.svg`; build the deterministic SVG compiler, local workshop preview gallery, raw-to-patch diff-cropping helper, Pacific Time schedule resolver, Cloudflare Worker + Static Assets, automated tests, and push-to-`main` deploy workflow. **`README.md` is intentionally left untouched in Phase 1** while backend verification uses the live Worker URL and preview query params.
- **Phase 2 — Iterative Scene & Holiday Workshopping + `README.md` Cutover:** Generate and workshop the remaining 14 seasonal bases and 3 holiday overlays one at a time in-session (in Antigravity or Claude Code), inspect each in the local gallery and live Worker preview, and wire the `*.workers.dev/desk.svg` URL into `README.md` (followed by live GitHub Camo cache verification) once Edward is happy with the initial settled set of scenes.

### 4.3 Source Asset & Overlay Layout *(agent call)*
Compiled SVGs (`dist/scenes/*.svg`) are **gitignored** and built reproducibly during local previews and CI deploys, avoiding binary duplication and merge conflicts in git. Source assets live under `scenes/`:

```
scenes/
├── registry.json                    # Master scene + holiday registry, statuses, defaults
├── bases/
│   ├── autumn-dusk/                 # Bootstrapped from existing desk-loop.svg (#evening)
│   │   ├── studio.webp              # 1344x672 base illustration
│   │   ├── fingers-0.png            # Transparent cutout patches aligned to studio.webp
│   │   ├── fingers-1.png
│   │   ├── fingers-2.png
│   │   ├── fingers-3.png
│   │   ├── blink.png
│   │   ├── cat-inhale.png
│   │   ├── cat-exhale.png
│   │   └── meta.json                # Optional coordinate/clipPath/animation overrides + alt text
│   ├── autumn-night/                # Bootstrapped from existing desk-loop.svg (#night)
│   ├── autumn-dawn/
│   └── ... (up to 16 seasonal bases)
└── holidays/
    ├── halloween/
    │   ├── overlay.json             # Layer declarations, z-order, time-of-day opacity/glow rules
    │   ├── overlay.svg              # Vector layers (window-clipped + interior layers)
    │   └── assets/                  # Optional transparent PNG/WebP pixel-art prop cutouts
    ├── thanksgiving/
    └── christmas/
```

**Baseline bootstrap:** The existing `evening-studio` + 7 patches and `night-studio` + 7 patches from `assets/desk-loop.svg` are extracted cleanly as the initial `autumn-dusk` and `autumn-night` bases, preserving Edward's existing artwork immediately as the first two scenes in the pipeline. The original `assets/desk-loop.svg` remains untouched until the live Worker is verified in `README.md`. *(agent call)*

**Geometry lock, per-scene calibration, and holiday compositing contract** *(agent call)*:
- **Within-season geometry lock:** Within any single season, all 4 time-of-day bases (`dawn`, `day`, `dusk`, `night`) stay pixel-locked to one interior geometry (just as `autumn-dusk` and `autumn-night` are in `assets/desk-loop.svg`), so a season's `#glass` clip path, sprite rects, and holiday anchor coordinates remain identical across its 4 times of day.
- **Cross-season calibration (`meta.json`):** Because different seasons are generated as full-room scenes (allowing outfits, foliage, and indoor lighting to vary), each base inherits the `1344×672` baseline coordinates and `#glass` clip path from `desk-loop.svg` and may override sprite rects, `#glass` path, monitor matrix, steam origin/enabled flag, and **named holiday anchor slots** (`windowArch`, `windowsill`, `shelf`, `deskProp`, `catCorner`).
- **Additive holiday overlays with per-time-of-day assets:** Holiday overlays are strictly **additive** elements placed in clear foreground/window zones (shelf, window arch, windowsill, clear desk space beside the mug, armchair corner, outside glass) rather than erasing/replacing baked-in furniture or occluding behind baked foreground silhouettes. To preserve painterly lighting without flat CSS relighting, `overlay.json` supports **per-time-of-day raster asset variants** (e.g., daylight vs. glowing dusk/night PNG cutouts) alongside CSS-animated vector lights and window-clipped effects (e.g., Halloween bats, twinkling town lights), all budgeted together under the 600 KB compiled SVG target.

### 4.4 Deterministic SVG Compiler *(agent call)*
A Node/TypeScript build script compiles every `ready` seasonal base and every valid `(season, timeOfDay, holiday)` pair into self-contained SVGs in `dist/scenes/`:
- **Naming:** `<season>-<timeOfDay>.svg` (e.g., `autumn-dusk.svg`) and `<season>-<timeOfDay>-<holiday>.svg` (e.g., `winter-night-christmas.svg`).
- **Self-contained output:** All raster layers (base WebP, transparent PNG animation patches, optional holiday PNG props) are inlined as base64 `data:` URIs. Zero external image references and zero `<script>` tags.
- **Layer stack (bottom to top):**
  1. Base `studio.webp` (`1344×672`)
  2. Animated raster patches (`fingers-0..3`, `blink`, `cat-inhale`, `cat-exhale`)
  3. Window-clipped layer (`clip-path="url(#glass)"`): time/season ambient vectors (stars & arcing moon, birds, clouds, falling snow, drifting leaves, petals/rain, fireflies) + optional holiday window vectors (e.g., Halloween bats, twinkling town holiday lights)
  4. Interior animated vectors (monitor code lines + blinking caret, mug steam when enabled)
  5. Holiday interior overlay layers (decorations, props, fairy/string lights with CSS classes tuned per time-of-day—soft/subtle in `day`, warm glow in `dawn`/`dusk`, brightest in `night`)
- **Size budget:** Target ≤ 600 KB per compiled SVG (single time-of-day lighting cuts the existing 820 KB dual-lighting SVG roughly in half), well under GitHub Camo's 5 MiB limit.
- **Determinism:** Identical source inputs produce byte-for-byte identical SVG output (no timestamps or non-deterministic IDs).
- **Accessibility:** Each SVG includes `<title>`, `<desc>` reflecting the active season/time/holiday, and `@media (prefers-reduced-motion: reduce)` disabling animations cleanly.
- **Manifest:** Emits `dist/scenes/manifest.json` listing all built scene keys and a content hash (used by the Worker for fallback resolution and `ETag` generation).

### 4.5 Local Workshop, Patch-Slicing & Preview Tooling *(user decision: generate artwork in-session; helper details are agent call)*
Because Edward wants to generate and workshop each scene one at a time in-session (in Antigravity or Claude Code) before locking in visual elements:
- **Raw-to-patch workshop helper:** A lightweight local script accepts in-session full-frame generated renders (base frame + pose frames for typing hands, blink, and cat breathing), encodes `studio.webp` at `1344×672`, and diff-crops tightly bounded transparent PNG patches (`fingers-0..3`, `blink`, `cat-inhale`, `cat-exhale`) while reporting exact bounding rects for `meta.json`.
- **Local HTML preview gallery:** The build script also generates a local-only HTML preview gallery (gitignored and excluded from Cloudflare assets via `.assetsignore`) that lets Edward:
  - Inspect any scene individually at `1152×576` (matching README display size) or full `1344×672`.
  - Toggle holiday overlays on/off and compare all 4 times of day side by side.
  - Toggle an alignment debug overlay (showing `#glass` clip path, sprite patch bounding boxes, holiday anchor slots, monitor matrix, and steam origin) to catch misalignment immediately.
  - Toggle `prefers-reduced-motion` preview.

### 4.6 Schedule, Timezone & Fallback Logic
- **Timezone:** `America/Los_Angeles` (Pacific Time, automatic PST/PDT via `Intl.DateTimeFormat`). *(user decision)*
- **Seasons:** Meteorological calendar *(agent call—easy to switch to astronomical equinoxes/solstices if preferred)*:
  - **Spring:** March 1 – May 31
  - **Summer:** June 1 – August 31
  - **Autumn:** September 1 – November 30
  - **Winter:** December 1 – February 28/29
- **Seasonal Time-of-Day Windows (Pacific Time)** *(agent call)*:

| Season | Dawn | Day | Dusk | Night |
|---|---|---|---|---|
| **Winter** | 06:30 – 08:30 | 08:30 – 16:00 | 16:00 – 18:00 | 18:00 – 06:30 |
| **Spring** | 05:30 – 07:30 | 07:30 – 19:00 | 19:00 – 21:00 | 21:00 – 05:30 |
| **Summer** | 05:00 – 07:00 | 07:00 – 20:00 | 20:00 – 21:30 | 21:30 – 05:00 |
| **Autumn** | 06:30 – 08:30 | 08:30 – 17:30 | 17:30 – 19:30 | 19:30 – 06:30 |

- **Holiday Windows (Pacific dates, extensible)** *(user decision for the 3 holidays; exact date spans are agent call)*:
  - **Halloween:** October 24 – October 31 (overlays Autumn)
  - **Thanksgiving:** Monday through Sunday of US Thanksgiving week—computed dynamically from the 4th Thursday of November (overlays Autumn)
  - **Christmas:** December 12 – December 26 (overlays Winter)
- **Graceful Fallback Chain** *(agent call)*:
  While scenes are being workshopped incrementally, the Worker resolves against `manifest.json` in priority order:
  1. Exact match: `<season>-<timeOfDay>-<holiday>`
  2. Seasonal base without holiday: `<season>-<timeOfDay>`
  3. Same time of day from a ready fallback season (preferring `autumn`)
  4. Nearest available ready scene (ultimate fallback: `autumn-dusk`)

### 4.7 Worker HTTP Contract & GitHub Camo Caching *(agent call)*
- `GET /desk.svg` (and `GET /`):
  - Resolves current Pacific Time (or accepts optional preview overrides `?at=<ISO-timestamp>` or `?season=<s>&time=<t>&holiday=<h|none>` for testing and workshopping).
  - Fetches `/scenes/<resolved-key>.svg` from `env.ASSETS.fetch(...)`.
  - Returns:
    - `Content-Type: image/svg+xml; charset=utf-8`
    - `Cache-Control: public, max-age=0, s-maxage=60, stale-while-revalidate=30` (instructs browsers and shared proxies like GitHub Camo/Fastly to revalidate within ~60 seconds while keeping README loads fast)
    - `ETag: "<resolved-key>-<build-hash>"`
    - `X-Desk-Scene: <resolved-key>` and `X-Desk-Fallback: <true|false>` for easy debugging via `curl -I`
- `GET /health`: returns JSON with current Pacific time, ideal scene key, resolved scene key, and fallback status.
- **README embed (Phase 2 cutover):** Left untouched in Phase 1; once the backend and initial settled set of seasonal assets are ready, add one static `<img>` block in `README.md` pointing to `https://<worker-url>/desk.svg`.
- **Camo verification (Phase 2 cutover):** Because GitHub Camo's caching heuristics can be aggressive, live end-to-end verification on the real GitHub profile README after cutover must confirm that Camo refreshes across a time-of-day boundary (and document whether tightening to `no-store, no-cache, must-revalidate, max-age=0, s-maxage=0` is needed).

---

## 5. Creative Direction Baseline (To Be Workshopped Per Scene)

Per Edward's preference, the details below serve as a starting compass—**not a locked visual spec**. Each season and holiday overlay will be workshopped individually with Edward before finalizing its artwork.

- **Autumn (starting baseline):** Reuses `evening` and `night` from `assets/desk-loop.svg` (rust turtleneck, PNW sunset/indigo sky, steaming mug) as Autumn Dusk and Autumn Night; add matching Autumn Dawn and Autumn Day plus drifting autumn leaves.
- **Winter:** Cozy knit sweater, snow-blanketed roofs and evergreens, cooler daylight with warm lamp glow at dusk/night, falling snow outside the glass, snowy mountain print.
- **Spring:** Lighter crewneck/henley, blossoming trees, fresh bright indoor light, blooming windowsill plant, drifting petals or soft PNW rain streaks.
- **Summer:** Short-sleeve tee, lush green town and clear mountain view, bright sunbeams (desk lamp off during day), iced drink on the desk, drifting clouds by day and fireflies/birds at dusk.
- **Halloween overlay:** Glowing jack-o'-lantern, subtle cobweb in window arch, purple/orange shelf lights, playful cat-area accent, bats outside at dusk/night.
- **Thanksgiving overlay:** Autumn leaf garland and mini gourds, warm golden fairy lights, cozy desk treat (e.g., slice of pie beside the mug).
- **Christmas overlay:** Warm fairy lights along window arch and shelf, miniature tabletop tree or wreath, twinkling town roof lights, playful festive accent near the cat.

---

## 6. Constraints & What's Left to the Builder

### Hard Constraints
- Every served SVG must be self-contained (inlined base64 images + CSS animations only; no JS, no external image URLs) and stay comfortably under GitHub Camo's 5 MiB proxy limit.
- Every served SVG must honor `@media (prefers-reduced-motion: reduce)`.
- `README.md` must never receive scheduled cron commits.
- Scenes must be easy to workshop, preview, and ship incrementally without breaking the live profile README.

### Left to the Builder
- Exact TypeScript/Node package layout, image-processing helpers (e.g., Sharp or Python/Pillow for cropping/optimizing patches), and test runner choice.
- Exact `wrangler.jsonc` directory layout and GitHub Actions deploy workflow secrets/setup (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`).
- Exact CSS keyframe definitions for seasonal ambient effects and holiday lighting intensity curves.
- Helper scripts for extracting the initial `autumn-dusk` / `autumn-night` assets from `assets/desk-loop.svg` and validating pixel alignment of newly workshopped scenes.
- Automated test suite covering: schedule resolution (PST/PDT transitions, leap years, 4th-Thursday Thanksgiving math, season/time boundaries), fallback chain, SVG compiler determinism & size/XML validation, and Worker HTTP responses/headers.
