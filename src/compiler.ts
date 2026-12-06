import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  getBaseMotionCss,
  renderAmbientWindowLayer,
  renderInteriorMotionLayer,
} from "./ambient.js";
import type {
  AnchorSlots,
  Holiday,
  Manifest,
  ManifestEntry,
  OverlayDef,
  PatchLayout,
  Registry,
  SceneKey,
  SceneMeta,
  Season,
  TimeOfDay,
} from "./types.js";

export const MAX_SVG_BYTES = 614_400; // 600 KB

export interface CompiledScene {
  key: SceneKey;
  svg: string;
  bytes: number;
  hash: string;
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function sha256Short(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 12);
}

function mimeForExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".webp") return "image/webp";
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  throw new Error(`Unsupported raster asset format: ${filePath}`);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngDimensions(buf: Buffer, filePath: string): { width: number; height: number } {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Invalid PNG file: ${filePath}`);
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

async function readBase64DataUri(
  filePath: string,
  missingLabel?: string,
  expectedDimensions?: { width: number; height: number }
): Promise<string> {
  let buf: Buffer;
  try {
    buf = await readFile(filePath);
  } catch (err) {
    if (missingLabel && (err as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw new Error(`Missing ${missingLabel}: ${filePath}`);
    }
    throw err;
  }

  if (expectedDimensions) {
    const actual = readPngDimensions(buf, filePath);
    if (actual.width !== expectedDimensions.width || actual.height !== expectedDimensions.height) {
      throw new Error(
        `Patch dimensions mismatch for ${path.basename(filePath)} (${filePath}): PNG is ${actual.width}x${actual.height}, expected ${expectedDimensions.width}x${expectedDimensions.height}`
      );
    }
  }

  return `data:${mimeForExt(filePath)};base64,${buf.toString("base64")}`;
}

async function loadSceneMeta(sceneDir: string): Promise<SceneMeta> {
  const metaPath = path.join(sceneDir, "meta.json");
  try {
    return JSON.parse(await readFile(metaPath, "utf8")) as SceneMeta;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return {};
    }
    throw new Error(`Failed to load ${metaPath}: ${(err as Error).message}`);
  }
}

async function loadOverlay(scenesDir: string, holiday: Holiday): Promise<OverlayDef> {
  const overlayPath = path.join(scenesDir, "holidays", holiday, "overlay.json");
  try {
    return JSON.parse(await readFile(overlayPath, "utf8")) as OverlayDef;
  } catch (err) {
    throw new Error(`Failed to load ${overlayPath}: ${(err as Error).message}`);
  }
}

async function discoverOverlays(scenesDir: string): Promise<Map<Holiday, OverlayDef>> {
  const result = new Map<Holiday, OverlayDef>();
  const holidaysDir = path.join(scenesDir, "holidays");
  let entries: string[];
  try {
    entries = (await readdir(holidaysDir)).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return result;
    }
    throw err;
  }

  for (const name of entries) {
    const overlayPath = path.join(holidaysDir, name, "overlay.json");
    try {
      const overlay = JSON.parse(await readFile(overlayPath, "utf8")) as OverlayDef;
      result.set(overlay.holiday, overlay);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        // Ignore directories without overlay.json (e.g., stub scaffolds)
        continue;
      }
      throw new Error(`Failed to load ${overlayPath}: ${(err as Error).message}`);
    }
  }
  return result;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export async function compileScene(params: {
  scenesDir: string;
  registry: Registry;
  season: Season;
  timeOfDay: TimeOfDay;
  holiday?: Holiday;
}): Promise<CompiledScene> {
  const { scenesDir, registry, season, timeOfDay, holiday } = params;
  const baseKey = `${season}-${timeOfDay}`;
  const key: SceneKey = holiday ? `${season}-${timeOfDay}-${holiday}` : `${season}-${timeOfDay}`;
  const baseDir = path.join(scenesDir, "bases", baseKey);
  const meta = await loadSceneMeta(baseDir);

  const defaults = registry.defaults;
  const patches: PatchLayout = {
    fingers: meta.patches?.fingers ?? defaults.patches.fingers,
    blink: meta.patches?.blink ?? defaults.patches.blink,
    cat: meta.patches?.cat ?? defaults.patches.cat,
  };
  const anchors: AnchorSlots = {
    ...defaults.anchors,
    ...meta.anchors,
  };
  const glassClipPath = meta.glassClipPath ?? defaults.glassClipPath;
  const glassScale = meta.glassScale ?? defaults.glassScale;
  const monitorMatrix = meta.monitorMatrix ?? defaults.monitorMatrix;
  const steamOrigin = meta.steamOrigin ?? defaults.steamOrigin;
  const steamEnabled = meta.steamEnabled ?? true;

  const [
    studioUri,
    f0Uri,
    f1Uri,
    f2Uri,
    f3Uri,
    blinkUri,
    catInhaleUri,
    catExhaleUri,
  ] = await Promise.all([
    readBase64DataUri(path.join(baseDir, "studio.webp"), `base asset (${baseKey})`),
    readBase64DataUri(path.join(baseDir, "fingers-0.png"), `base asset (${baseKey})`, patches.fingers),
    readBase64DataUri(path.join(baseDir, "fingers-1.png"), `base asset (${baseKey})`, patches.fingers),
    readBase64DataUri(path.join(baseDir, "fingers-2.png"), `base asset (${baseKey})`, patches.fingers),
    readBase64DataUri(path.join(baseDir, "fingers-3.png"), `base asset (${baseKey})`, patches.fingers),
    readBase64DataUri(path.join(baseDir, "blink.png"), `base asset (${baseKey})`, patches.blink),
    readBase64DataUri(path.join(baseDir, "cat-inhale.png"), `base asset (${baseKey})`, patches.cat),
    readBase64DataUri(path.join(baseDir, "cat-exhale.png"), `base asset (${baseKey})`, patches.cat),
  ]);

  const ambient = renderAmbientWindowLayer(meta.ambient ?? []);
  const interiorMotion = renderInteriorMotionLayer(monitorMatrix, steamOrigin, steamEnabled);

  let holidayCss = "";
  let holidayWindowSvg = "";
  let holidayInteriorSvg = "";

  if (holiday) {
    const overlay = await loadOverlay(scenesDir, holiday);
    const holidayDir = path.join(scenesDir, "holidays", holiday);
    if (overlay.css) {
      holidayCss = overlay.css.replaceAll("{{tod}}", timeOfDay);
    }
    if (overlay.windowSvg) {
      holidayWindowSvg = overlay.windowSvg.replaceAll("{{tod}}", timeOfDay);
    }
    const propTags: string[] = [];
    for (const [idx, prop] of (overlay.rasterProps ?? []).entries()) {
      const relFile = prop.files[timeOfDay] ?? prop.files.default;
      if (!relFile) {
        throw new Error(
          `Missing overlay asset mapping for holiday "${holiday}" timeOfDay "${timeOfDay}" at anchor "${prop.anchor}"`
        );
      }
      const absFile = path.join(holidayDir, relFile);
      const uri = await readBase64DataUri(absFile, `overlay asset (${holiday}/${relFile})`);
      if (!Object.prototype.hasOwnProperty.call(anchors, prop.anchor)) {
        throw new Error(
          `Unknown overlay anchor "${String(prop.anchor)}" for holiday "${holiday}" (valid anchors: ${Object.keys(anchors).join(", ")})`
        );
      }
      const slot = anchors[prop.anchor];
      const x = slot.x + (prop.offset?.x ?? 0);
      const y = slot.y + (prop.offset?.y ?? 0);
      propTags.push(
        `<image id="holiday-${holiday}-prop-${idx}" x="${x}" y="${y}" width="${prop.width}" height="${prop.height}" preserveAspectRatio="none" href="${uri}"/>`
      );
    }
    const vectorInterior = overlay.interiorSvg
      ? overlay.interiorSvg.replaceAll("{{tod}}", timeOfDay)
      : "";
    if (propTags.length > 0 || vectorInterior) {
      holidayInteriorSvg = `<g id="holiday-${holiday}" data-tod="${timeOfDay}">${propTags.join("")}${vectorInterior}</g>`;
    }
  }

  const title =
    meta.title ??
    `The window seat — ${capitalize(season)} ${capitalize(timeOfDay)}${holiday ? ` (${capitalize(holiday)})` : ""}`;
  const desc =
    meta.desc ??
    `Animated desk scene for ${season} ${timeOfDay}${holiday ? ` with ${holiday} decorations` : ""}.`;

  const styles = [getBaseMotionCss(), ambient.css, holidayCss].filter(Boolean).join("\n");
  if (styles.includes("]]>")) {
    throw new Error(`Invalid CSS sequence "]]>" found while compiling "${key}"`);
  }

  // 5-layer stack:
  // 1. Base studio.webp (1344x672)
  // 2. Animated raster patches (fingers-0..3, blink, cat-inhale, cat-exhale)
  // 3. Window-clipped layer (ambient window vectors + holiday window vectors)
  // 4. Interior animated vectors (monitor typing + mug steam)
  // 5. Holiday interior overlay layers
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${defaults.width}" height="${defaults.height}" viewBox="${defaults.viewBox}" role="img" aria-labelledby="title desc">`,
    `<title id="title">${escapeXml(title)}</title>`,
    `<desc id="desc">${escapeXml(desc)}</desc>`,
    `<style>\n/*<![CDATA[*/\n${styles}\n/*]]>*/\n</style>`,
    `<defs><clipPath id="glass"><path d="${glassClipPath}"/></clipPath></defs>`,
    `<g id="scene-base">`,
    `<image id="studio" x="0" y="0" width="1344" height="672" preserveAspectRatio="none" href="${studioUri}"/>`,
    `<image id="fingers-0" class="pose p0" x="${patches.fingers.x}" y="${patches.fingers.y}" width="${patches.fingers.width}" height="${patches.fingers.height}" preserveAspectRatio="none" href="${f0Uri}"/>`,
    `<image id="fingers-1" class="pose p1" x="${patches.fingers.x}" y="${patches.fingers.y}" width="${patches.fingers.width}" height="${patches.fingers.height}" preserveAspectRatio="none" href="${f1Uri}"/>`,
    `<image id="fingers-2" class="pose p2" x="${patches.fingers.x}" y="${patches.fingers.y}" width="${patches.fingers.width}" height="${patches.fingers.height}" preserveAspectRatio="none" href="${f2Uri}"/>`,
    `<image id="fingers-3" class="pose p3" x="${patches.fingers.x}" y="${patches.fingers.y}" width="${patches.fingers.width}" height="${patches.fingers.height}" preserveAspectRatio="none" href="${f3Uri}"/>`,
    `<image id="blink" class="pose eyelid" x="${patches.blink.x}" y="${patches.blink.y}" width="${patches.blink.width}" height="${patches.blink.height}" preserveAspectRatio="none" href="${blinkUri}"/>`,
    `<image id="cat-inhale" class="pose breath1" x="${patches.cat.x}" y="${patches.cat.y}" width="${patches.cat.width}" height="${patches.cat.height}" preserveAspectRatio="none" href="${catInhaleUri}"/>`,
    `<image id="cat-exhale" class="pose breath2" x="${patches.cat.x}" y="${patches.cat.y}" width="${patches.cat.width}" height="${patches.cat.height}" preserveAspectRatio="none" href="${catExhaleUri}"/>`,
    `</g>`,
    `<g transform="scale(${glassScale})"><g clip-path="url(#glass)">${ambient.svg}${holidayWindowSvg}</g>${interiorMotion}</g>`,
    holidayInteriorSvg,
    `</svg>\n`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");

  const bytes = Buffer.byteLength(svg, "utf8");
  if (bytes > MAX_SVG_BYTES) {
    throw new Error(
      `Compiled SVG "${key}" (${bytes} bytes) exceeds 600 KB budget (${MAX_SVG_BYTES} bytes)`
    );
  }

  return { key, svg, bytes, hash: sha256Short(svg) };
}

export async function buildAllScenes(scenesDir: string, outDir: string): Promise<Manifest> {
  const registry = JSON.parse(
    await readFile(path.join(scenesDir, "registry.json"), "utf8")
  ) as Registry;
  const overlays = await discoverOverlays(scenesDir);

  await mkdir(outDir, { recursive: true });

  const entries: ManifestEntry[] = [];
  const readyScenes = registry.scenes
    .filter((s) => s.status === "ready")
    .sort((a, b) => `${a.season}-${a.timeOfDay}`.localeCompare(`${b.season}-${b.timeOfDay}`));

  for (const scene of readyScenes) {
    const compiled = await compileScene({
      scenesDir,
      registry,
      season: scene.season,
      timeOfDay: scene.timeOfDay,
    });
    const file = `${compiled.key}.svg`;
    await writeFile(path.join(outDir, file), compiled.svg, "utf8");
    entries.push({ key: compiled.key, file, bytes: compiled.bytes, hash: compiled.hash });

    for (const holiday of [...overlays.keys()].sort()) {
      const overlay = overlays.get(holiday)!;
      if (!overlay.seasons.includes(scene.season)) continue;
      const holidayCompiled = await compileScene({
        scenesDir,
        registry,
        season: scene.season,
        timeOfDay: scene.timeOfDay,
        holiday,
      });
      const hFile = `${holidayCompiled.key}.svg`;
      await writeFile(path.join(outDir, hFile), holidayCompiled.svg, "utf8");
      entries.push({
        key: holidayCompiled.key,
        file: hFile,
        bytes: holidayCompiled.bytes,
        hash: holidayCompiled.hash,
      });
    }
  }

  entries.sort((a, b) => a.key.localeCompare(b.key));
  const builtFiles = new Set(entries.map((e) => e.file));
  for (const existing of await readdir(outDir)) {
    if (existing.endsWith(".svg") && !builtFiles.has(existing)) {
      await unlink(path.join(outDir, existing));
    }
  }

  const scenesRecord: Record<string, ManifestEntry> = {};
  for (const entry of entries) {
    scenesRecord[entry.key] = entry;
  }

  const buildHash = sha256Short(entries.map((e) => `${e.key}:${e.hash}`).join("\n"));
  const manifest: Manifest = { buildHash, scenes: scenesRecord };
  await writeFile(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}
