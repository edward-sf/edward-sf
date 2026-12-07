import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { PatchLayout, SceneMeta } from "../src/types.js";
import {
  loadMasterManifest,
  maskStationaryKeyboardCanvas,
  type MasterManifest,
} from "./aseprite-manifest.js";
import { resolveAsepriteBin } from "./assemble-aseprite.js";
import { diffCropPatchGroup, encodeBaseStudio } from "./slice-patches.js";

const execFileAsync = promisify(execFile);

const EXPORT_LUA = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "aseprite",
  "export.lua"
);

export async function exportFromFlattenedFrames(opts: {
  manifest: MasterManifest;
  sceneKey: string;
  framesDir: string;
  outBaseDir: string;
}): Promise<{ studioBytes: number; patches: PatchLayout; metaPath: string }> {
  const { manifest, sceneKey, framesDir, outBaseDir } = opts;
  const preset = manifest.scenes[sceneKey];
  if (!preset) {
    throw new Error(`Unknown scene key "${sceneKey}" in master manifest`);
  }

  await mkdir(outBaseDir, { recursive: true });
  const restPng = path.join(framesDir, "rest.png");
  const studioWebp = path.join(outBaseDir, "studio.webp");
  const encoded = await encodeBaseStudio(
    restPng,
    studioWebp,
    manifest.canvas.width,
    manifest.canvas.height
  );

  const fingersGroup = preset.animations.fingers;
  const blinkGroup = preset.animations.blink;
  const catGroup = preset.animations.cat;

  const fingersRes = await diffCropPatchGroup(
    restPng,
    fingersGroup.poses.map((p) => ({
      poseImagePath: path.join(framesDir, `${p.name}.png`),
      outputPngPath: path.join(outBaseDir, `${p.name}.png`),
    })),
    {
      roi: fingersGroup.roi,
      threshold: fingersGroup.threshold ?? 14,
      padding: fingersGroup.padding ?? 2,
    }
  );

  for (const patch of fingersRes.patches) {
    await maskStationaryKeyboardCanvas(
      patch.pngPath,
      fingersRes.rect,
      manifest.stationaryKeyboard
    );
  }

  const blinkRes = await diffCropPatchGroup(
    restPng,
    blinkGroup.poses.map((p) => ({
      poseImagePath: path.join(framesDir, `${p.name}.png`),
      outputPngPath: path.join(outBaseDir, `${p.name}.png`),
    })),
    {
      roi: blinkGroup.roi,
      threshold: blinkGroup.threshold ?? 12,
      padding: blinkGroup.padding ?? 1,
    }
  );

  const catRes = await diffCropPatchGroup(
    restPng,
    catGroup.poses.map((p) => ({
      poseImagePath: path.join(framesDir, `${p.name}.png`),
      outputPngPath: path.join(outBaseDir, `${p.name}.png`),
    })),
    {
      roi: catGroup.roi,
      threshold: catGroup.threshold ?? 10,
      padding: catGroup.padding ?? 2,
    }
  );

  const patches: PatchLayout = {
    fingers: fingersRes.rect,
    blink: blinkRes.rect,
    cat: catRes.rect,
  };

  const meta: SceneMeta = {
    title: preset.meta.title,
    desc: preset.meta.desc,
    steamEnabled: preset.meta.steamEnabled,
    ambient: preset.meta.ambient,
    glassClipPath: preset.meta.glassClipPath,
    ...(preset.meta.glassScale !== undefined ? { glassScale: preset.meta.glassScale } : {}),
    monitorMatrix: preset.meta.monitorMatrix,
    steamOrigin: preset.meta.steamOrigin,
    patches,
  };

  const metaPath = path.join(outBaseDir, "meta.json");
  await writeFile(metaPath, JSON.stringify(meta, null, 2) + "\n", "utf8");

  return { studioBytes: encoded.bytes, patches, metaPath };
}

export async function exportAseprite(opts: {
  manifestPath: string;
  asepritePath: string;
  basesDir: string;
  scene?: string;
  asepriteBin?: string;
}): Promise<string[]> {
  const manifestPath = path.resolve(opts.manifestPath);
  const asepritePath = path.resolve(opts.asepritePath);
  const basesDir = path.resolve(opts.basesDir);
  const manifest = await loadMasterManifest(manifestPath);

  if (!existsSync(asepritePath)) {
    throw new Error(`Master .aseprite file not found at "${asepritePath}"`);
  }

  const bin = opts.asepriteBin ?? resolveAsepriteBin();
  if (!existsSync(bin)) {
    throw new Error(`Aseprite binary not found at "${bin}" (override with ASEPRITE_BIN)`);
  }

  const sceneKeys = opts.scene ? [opts.scene] : Object.keys(manifest.scenes).sort();
  for (const key of sceneKeys) {
    if (!manifest.scenes[key]) {
      throw new Error(`Unknown --scene "${key}" (available: ${Object.keys(manifest.scenes).join(", ")})`);
    }
  }

  const tmpDir = await mkdtemp(path.join(tmpdir(), "ase-export-"));
  const jobPath = path.join(tmpDir, "job.json");

  try {
    const jobScenes = [];
    for (const key of sceneKeys) {
      const preset = manifest.scenes[key];
      const framesDir = path.join(tmpDir, key);
      await mkdir(framesDir, { recursive: true });

      const poses = [
        ...preset.animations.fingers.poses,
        ...preset.animations.blink.poses,
        ...preset.animations.cat.poses,
      ].map((p) => ({
        name: p.name,
        show: p.show,
        hide: p.hide,
        outPath: path.join(framesDir, `${p.name}.png`),
      }));

      jobScenes.push({
        key,
        show: preset.show,
        hide: preset.hide ?? [],
        restOutPath: path.join(framesDir, "rest.png"),
        poses,
      });
    }

    await writeFile(jobPath, JSON.stringify({ asepritePath, scenes: jobScenes }), "utf8");
    await execFileAsync(bin, ["-b", "--script-param", `job=${jobPath}`, "--script", EXPORT_LUA]);

    for (const key of sceneKeys) {
      await exportFromFlattenedFrames({
        manifest,
        sceneKey: key,
        framesDir: path.join(tmpDir, key),
        outBaseDir: path.join(basesDir, key),
      });
    }

    return sceneKeys;
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

function parseCliArgs(argv: string[]): {
  manifestPath: string;
  asepritePath: string;
  basesDir: string;
  scene?: string;
} {
  let manifestPath = path.resolve("scenes/master/manifest.json");
  let asepritePath = path.resolve("scenes/master/desk-scene.aseprite");
  let basesDir = path.resolve("scenes/bases");
  let scene: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--manifest" && i + 1 < argv.length) {
      manifestPath = path.resolve(argv[++i]);
    } else if (arg === "--aseprite" && i + 1 < argv.length) {
      asepritePath = path.resolve(argv[++i]);
    } else if (arg === "--bases-dir" && i + 1 < argv.length) {
      basesDir = path.resolve(argv[++i]);
    } else if (arg === "--scene" && i + 1 < argv.length) {
      scene = argv[++i];
    }
  }
  return { manifestPath, asepritePath, basesDir, scene };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = parseCliArgs(process.argv.slice(2));
  const exported = await exportAseprite(args);
  console.log(`Exported ${exported.length} scene(s): ${exported.join(", ")}`);
}
