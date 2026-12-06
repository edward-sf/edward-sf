import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AnchorSlots,
  Manifest,
  PatchLayout,
  Point,
  Registry,
  SceneMeta,
} from "../src/types.js";

const MAX_SVG_BYTES = 614_400;

interface ResolvedDebugGeometry {
  viewBox: string;
  glassClipPath: string;
  glassScale: number;
  patches: PatchLayout;
  monitorMatrix: string;
  steamOrigin: Point;
  anchors: AnchorSlots;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function parseSceneKey(key: string): {
  baseKey: string;
  season: string;
  timeOfDay: string;
  holiday: string;
} {
  const parts = key.split("-");
  const season = parts[0] ?? "";
  const timeOfDay = parts[1] ?? "";
  const holiday = parts.length >= 3 ? parts.slice(2).join("-") : "base";
  return { baseKey: `${season}-${timeOfDay}`, season, timeOfDay, holiday };
}

async function readSceneMeta(scenesDir: string, baseKey: string): Promise<SceneMeta> {
  const metaPath = path.join(scenesDir, "bases", baseKey, "meta.json");
  try {
    const raw = await readFile(metaPath, "utf8");
    return JSON.parse(raw) as SceneMeta;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return {};
    }
    throw new Error(`Failed to load ${metaPath}: ${(err as Error).message}`);
  }
}

function resolveDebugGeometry(registry: Registry, meta: SceneMeta): ResolvedDebugGeometry {
  const d = registry.defaults;
  return {
    viewBox: d.viewBox,
    glassClipPath: meta.glassClipPath ?? d.glassClipPath,
    glassScale: meta.glassScale ?? d.glassScale,
    patches: {
      fingers: meta.patches?.fingers ?? d.patches.fingers,
      blink: meta.patches?.blink ?? d.patches.blink,
      cat: meta.patches?.cat ?? d.patches.cat,
    },
    monitorMatrix: meta.monitorMatrix ?? d.monitorMatrix,
    steamOrigin: meta.steamOrigin ?? d.steamOrigin,
    anchors: {
      windowArch: meta.anchors?.windowArch ?? d.anchors.windowArch,
      windowsill: meta.anchors?.windowsill ?? d.anchors.windowsill,
      shelf: meta.anchors?.shelf ?? d.anchors.shelf,
      deskProp: meta.anchors?.deskProp ?? d.anchors.deskProp,
      catCorner: meta.anchors?.catCorner ?? d.anchors.catCorner,
    },
  };
}

function renderDebugOverlaySvg(geo: ResolvedDebugGeometry): string {
  const patchEntries: Array<[string, { x: number; y: number; width: number; height: number }, string]> = [
    ["fingers", geo.patches.fingers, "#22d3ee"],
    ["blink", geo.patches.blink, "#f43f5e"],
    ["cat", geo.patches.cat, "#a78bfa"],
  ];

  const patchSvg = patchEntries
    .map(
      ([name, r, color]) =>
        `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" fill="${color}" fill-opacity="0.16" stroke="${color}" stroke-width="2" />` +
        `<text x="${r.x + 3}" y="${Math.max(14, r.y - 4)}" fill="${color}" font-size="13" font-family="ui-monospace, monospace">${escapeHtml(name)}</text>`
    )
    .join("");

  const anchorSvg = (Object.entries(geo.anchors) as Array<[string, Point]>)
    .map(
      ([name, pt]) =>
        `<circle cx="${pt.x}" cy="${pt.y}" r="6" fill="#facc15" stroke="#111827" stroke-width="2" />` +
        `<text x="${pt.x + 9}" y="${pt.y + 4}" fill="#fef08a" font-size="12" font-family="ui-monospace, monospace">${escapeHtml(name)}</text>`
    )
    .join("");

  return `<svg class="debug-overlay" viewBox="${escapeHtml(geo.viewBox)}" aria-hidden="true">
  <g data-layer="glass-scaled" transform="scale(${geo.glassScale})">
    <path d="${escapeHtml(geo.glassClipPath)}" fill="rgba(56,189,248,0.10)" stroke="#38bdf8" stroke-width="2.5" stroke-dasharray="6 4" />
    <g transform="${escapeHtml(geo.monitorMatrix)}">
      <rect x="-4" y="-4" width="128" height="72" fill="rgba(74,222,128,0.15)" stroke="#4ade80" stroke-width="3" />
      <circle cx="0" cy="0" r="6" fill="#4ade80" />
    </g>
    <g>
      <circle cx="${geo.steamOrigin.x}" cy="${geo.steamOrigin.y}" r="6" fill="#fb923c" stroke="#111827" stroke-width="2" />
      <line x1="${geo.steamOrigin.x}" y1="${geo.steamOrigin.y}" x2="${geo.steamOrigin.x}" y2="${geo.steamOrigin.y - 48}" stroke="#fb923c" stroke-width="2" stroke-dasharray="4 3" />
      <text x="${geo.steamOrigin.x + 8}" y="${geo.steamOrigin.y - 8}" fill="#fdba74" font-size="12" font-family="ui-monospace, monospace">steam</text>
    </g>
  </g><!-- /glass-scaled -->
  ${patchSvg}
  ${anchorSvg}
</svg>`;
}

export async function generatePreviewGallery(params: {
  scenesDir: string;
  scenesOutDir: string;
  previewOutDir: string;
  manifest: Manifest;
}): Promise<string> {
  const { scenesDir, scenesOutDir, previewOutDir, manifest } = params;
  const registryRaw = await readFile(path.join(scenesDir, "registry.json"), "utf8");
  const registry = JSON.parse(registryRaw) as Registry;

  const relScenesDir = path
    .relative(previewOutDir, scenesOutDir)
    .split(path.sep)
    .join("/") || ".";

  const builtEntries = Object.values(manifest.scenes).sort((a, b) => a.key.localeCompare(b.key));
  const metaCache = new Map<string, SceneMeta>();
  for (const entry of builtEntries) {
    const { baseKey } = parseSceneKey(entry.key);
    if (!metaCache.has(baseKey)) {
      metaCache.set(baseKey, await readSceneMeta(scenesDir, baseKey));
    }
  }

  const cardsHtml = builtEntries
    .map((entry) => {
      const { baseKey, season, timeOfDay, holiday } = parseSceneKey(entry.key);
      const geo = resolveDebugGeometry(registry, metaCache.get(baseKey) ?? {});
      const kb = (entry.bytes / 1024).toFixed(1);
      const overBudget = entry.bytes > MAX_SVG_BYTES;
      const src = `${relScenesDir}/${entry.file}`;

      return `<article class="scene-card" data-scene="${escapeHtml(entry.key)}" data-season="${escapeHtml(season)}" data-time="${escapeHtml(timeOfDay)}" data-holiday="${escapeHtml(holiday)}">
  <header class="card-header">
    <div>
      <h2>${escapeHtml(entry.key)}</h2>
      <span class="meta">hash ${escapeHtml(entry.hash)}</span>
    </div>
    <div class="badges">
      <span class="badge ${overBudget ? "badge-warn" : "badge-ok"}">${kb} KB</span>
      <span class="badge badge-tag">${escapeHtml(holiday)}</span>
    </div>
  </header>
  <div class="stage">
    <img class="scene-img" src="${escapeHtml(src)}" alt="${escapeHtml(entry.key)}" width="1152" height="576" />
    <canvas class="still-canvas" width="1344" height="672" aria-hidden="true"></canvas>
    ${renderDebugOverlaySvg(geo)}
  </div>
</article>`;
    })
    .join("\n");

  const statusRowsHtml = registry.scenes
    .map((slot) => {
      const key = `${slot.season}-${slot.timeOfDay}`;
      const built = manifest.scenes[key];
      const badgeClass =
        slot.status === "ready"
          ? "badge-ok"
          : slot.status === "workshopped"
            ? "badge-tag"
            : "badge-draft";
      const sizeText = built ? `${(built.bytes / 1024).toFixed(1)} KB` : "not built";
      return `<div class="slot-pill">
  <span class="slot-key">${escapeHtml(key)}</span>
  <span class="badge ${badgeClass}">${escapeHtml(slot.status)}</span>
  <span class="meta">${escapeHtml(sizeText)}</span>
</div>`;
    })
    .join("\n");

  const holidayOptions = ["all", "base", ...registry.holidays]
    .map(
      (h) =>
        `<option value="${escapeHtml(h)}">${escapeHtml(h === "all" ? "All (base + holidays)" : h)}</option>`
    )
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Seasonal Desk Scene — Workshop Preview Gallery</title>
  <style>
    :root {
      --bg: #0f1117;
      --panel: #171b24;
      --border: #2a3142;
      --text: #e6ebf5;
      --muted: #93a1bc;
      --accent: #38bdf8;
      --stage-width: 1152px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      flex-wrap: wrap;
      gap: 12px 18px;
      align-items: center;
      padding: 14px 16px;
      margin-bottom: 18px;
      background: rgba(23, 27, 36, 0.95);
      border: 1px solid var(--border);
      border-radius: 10px;
      backdrop-filter: blur(8px);
    }
    .toolbar h1 {
      margin: 0 auto 0 0;
      font-size: 16px;
      font-weight: 600;
    }
    .control {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      color: var(--text);
    }
    select, button {
      background: #0f1117;
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 5px 10px;
      font-size: 13px;
      cursor: pointer;
    }
    button.active {
      border-color: var(--accent);
      color: var(--accent);
    }
    .reduced-banner {
      display: none;
      margin: 0 0 16px;
      padding: 10px 14px;
      border-radius: 8px;
      background: #1e293b;
      border: 1px solid #38bdf8;
      color: #bae6fd;
      font-size: 13px;
    }
    body[data-reduced-motion="true"] .reduced-banner { display: block; }
    .gallery {
      display: flex;
      flex-wrap: wrap;
      gap: 20px;
      align-items: flex-start;
    }
    .scene-card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px;
      max-width: 100%;
    }
    .scene-card.hidden { display: none; }
    .card-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 10px;
    }
    .card-header h2 {
      margin: 0;
      font-size: 15px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .meta {
      font-size: 12px;
      color: var(--muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .badges { display: flex; gap: 6px; }
    .badge {
      font-size: 11px;
      padding: 2px 7px;
      border-radius: 999px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      border: 1px solid transparent;
    }
    .badge-ok { background: rgba(34, 197, 94, 0.14); color: #86efac; border-color: rgba(34, 197, 94, 0.35); }
    .badge-warn { background: rgba(239, 68, 68, 0.18); color: #fca5a5; border-color: rgba(239, 68, 68, 0.45); }
    .badge-tag { background: rgba(56, 189, 248, 0.14); color: #7dd3fc; border-color: rgba(56, 189, 248, 0.35); }
    .badge-draft { background: rgba(148, 163, 184, 0.12); color: #cbd5e1; border-color: rgba(148, 163, 184, 0.3); }
    .stage {
      position: relative;
      width: min(var(--stage-width), calc(100vw - 68px));
      aspect-ratio: 2 / 1;
      overflow: hidden;
      border-radius: 6px;
      background: #090b10;
    }
    .scene-img, .still-canvas, .debug-overlay {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      display: block;
    }
    .still-canvas { display: none; }
    body[data-reduced-motion="true"] .scene-card[data-snapshot="ready"] .scene-img { visibility: hidden; }
    body[data-reduced-motion="true"] .scene-card[data-snapshot="ready"] .still-canvas { display: block; }
    .debug-overlay {
      display: none;
      pointer-events: none;
    }
    body[data-debug="true"] .debug-overlay { display: block; }
    .registry-section {
      margin-top: 28px;
      padding-top: 18px;
      border-top: 1px solid var(--border);
    }
    .registry-section h3 {
      margin: 0 0 12px;
      font-size: 14px;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .slot-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 8px;
    }
    .slot-pill {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 8px;
    }
    .slot-key {
      font-size: 13px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
  </style>
</head>
<body data-debug="false" data-reduced-motion="false">
  <header class="toolbar">
    <h1>Seasonal Desk Preview &middot; build ${escapeHtml(manifest.buildHash)}</h1>
    <div class="control">
      <span>Size:</span>
      <button type="button" class="size-btn active" data-size="1152">1152&times;576 (README)</button>
      <button type="button" class="size-btn" data-size="1344">1344&times;672 (Native)</button>
      <button type="button" class="size-btn" data-size="560">Side-by-side</button>
    </div>
    <label class="control">
      <span>Holiday:</span>
      <select data-filter="holiday">${holidayOptions}</select>
    </label>
    <label class="control">
      <input type="checkbox" data-toggle="debug" />
      <span>Alignment debug overlay</span>
    </label>
    <label class="control">
      <input type="checkbox" data-toggle="reduced-motion" />
      <span>Reduced-motion preview</span>
    </label>
  </header>

  <p class="reduced-banner">
    Reduced-motion preview active: static first-frame snapshots are shown where browser security allows, and every compiled SVG also honors <code>@media (prefers-reduced-motion: reduce)</code> directly when OS/DevTools reduced motion is enabled.
  </p>

  <main class="gallery">
${cardsHtml}
  </main>

  <section class="registry-section">
    <h3>All 16 Seasonal Slots (scenes/registry.json)</h3>
    <div class="slot-grid">
${statusRowsHtml}
    </div>
  </section>

  <script>
    (function () {
      const root = document.documentElement;
      const body = document.body;
      const sizeBtns = document.querySelectorAll(".size-btn");
      sizeBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          sizeBtns.forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          root.style.setProperty("--stage-width", btn.dataset.size + "px");
        });
      });

      const holidayFilter = document.querySelector('[data-filter="holiday"]');
      const cards = document.querySelectorAll(".scene-card");
      holidayFilter.addEventListener("change", () => {
        const val = holidayFilter.value;
        cards.forEach((card) => {
          const match = val === "all" || card.dataset.holiday === val;
          card.classList.toggle("hidden", !match);
        });
      });

      const debugToggle = document.querySelector('[data-toggle="debug"]');
      debugToggle.addEventListener("change", () => {
        body.dataset.debug = String(debugToggle.checked);
      });

      function captureSnapshot(card) {
        const img = card.querySelector(".scene-img");
        const canvas = card.querySelector(".still-canvas");
        if (!img || !canvas || !img.complete || img.naturalWidth === 0) return;
        try {
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            card.dataset.snapshot = "ready";
          }
        } catch {
          // Tainted canvas under file://; banner explains OS reduced-motion support
        }
      }

      cards.forEach((card) => {
        const img = card.querySelector(".scene-img");
        if (!img) return;
        img.addEventListener("load", () => {
          if (body.dataset.reducedMotion === "true") captureSnapshot(card);
        });
      });

      const rmToggle = document.querySelector('[data-toggle="reduced-motion"]');
      rmToggle.addEventListener("change", () => {
        body.dataset.reducedMotion = String(rmToggle.checked);
        if (!rmToggle.checked) return;
        cards.forEach(captureSnapshot);
      });
    })();
  </script>
</body>
</html>
`;

  await mkdir(previewOutDir, { recursive: true });
  const outPath = path.join(previewOutDir, "index.html");
  await writeFile(outPath, html, "utf8");
  return outPath;
}
