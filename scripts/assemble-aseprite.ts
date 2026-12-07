import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  flattenLayerNodes,
  loadMasterManifest,
  type MasterLayerNode,
} from "./aseprite-manifest.js";

const execFileAsync = promisify(execFile);

const DEFAULT_ASEPRITE_BIN = "/Applications/Aseprite.app/Contents/MacOS/aseprite";
const ASSEMBLE_LUA = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "aseprite",
  "assemble.lua"
);

export function resolveAsepriteBin(env: NodeJS.ProcessEnv = process.env): string {
  return env.ASEPRITE_BIN?.trim() || DEFAULT_ASEPRITE_BIN;
}

function resolveLayerTreeFiles(
  nodes: readonly MasterLayerNode[],
  manifestDir: string
): MasterLayerNode[] {
  return nodes.map((node) => {
    const resolved: MasterLayerNode = { ...node };
    if (node.type === "layer" && node.file) {
      resolved.file = path.resolve(manifestDir, node.file);
      if (!existsSync(resolved.file)) {
        throw new Error(`Missing source layer image for "${node.path}": ${resolved.file}`);
      }
    }
    if (node.children) {
      resolved.children = resolveLayerTreeFiles(node.children, manifestDir);
    }
    return resolved;
  });
}

export async function assembleAseprite(opts: {
  manifestPath: string;
  outputPath: string;
  force?: boolean;
  layerPath?: string;
  asepriteBin?: string;
}): Promise<{ outputPath: string; layerCount: number }> {
  const manifestPath = path.resolve(opts.manifestPath);
  const outputPath = path.resolve(opts.outputPath);
  const manifest = await loadMasterManifest(manifestPath);
  const manifestDir = path.dirname(manifestPath);

  if (existsSync(outputPath) && !opts.force && !opts.layerPath) {
    throw new Error(
      `Target .aseprite file already exists (${outputPath}). Pass --force to rebuild from scratch or --layer <path> to update a single layer without overwriting manual edits.`
    );
  }

  const bin = opts.asepriteBin ?? resolveAsepriteBin();
  if (!existsSync(bin)) {
    throw new Error(`Aseprite binary not found at "${bin}" (override with ASEPRITE_BIN)`);
  }

  const layerMap = flattenLayerNodes(manifest.layers);
  const tmpDir = await mkdtemp(path.join(tmpdir(), "ase-assemble-"));
  const jobPath = path.join(tmpDir, "job.json");

  try {
    if (opts.layerPath) {
      if (!existsSync(outputPath)) {
        throw new Error(
          `Cannot run targeted --layer update: ${outputPath} does not exist yet`
        );
      }
      const target = layerMap.get(opts.layerPath);
      if (!target || target.type !== "layer" || !target.file) {
        throw new Error(`Unknown leaf layer path for --layer: "${opts.layerPath}"`);
      }
      const layerFile = path.resolve(manifestDir, target.file);
      if (!existsSync(layerFile)) {
        throw new Error(`Missing layer image for "${opts.layerPath}": ${layerFile}`);
      }
      await writeFile(
        jobPath,
        JSON.stringify({
          outputPath,
          layerPath: opts.layerPath,
          layerFile,
          blendMode: target.blendMode ?? "normal",
          opacity: target.opacity ?? 255,
        }),
        "utf8"
      );
    } else {
      await mkdir(path.dirname(outputPath), { recursive: true });
      const resolvedLayers = resolveLayerTreeFiles(manifest.layers, manifestDir);
      await writeFile(
        jobPath,
        JSON.stringify({
          width: manifest.canvas.width,
          height: manifest.canvas.height,
          outputPath,
          layers: resolvedLayers,
        }),
        "utf8"
      );
    }

    await execFileAsync(bin, ["-b", "--script-param", `job=${jobPath}`, "--script", ASSEMBLE_LUA]);

    let leafCount = 0;
    for (const node of layerMap.values()) {
      if (node.type === "layer") leafCount++;
    }
    return { outputPath, layerCount: leafCount };
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

function parseCliArgs(argv: string[]): {
  manifestPath: string;
  outputPath: string;
  force: boolean;
  layerPath?: string;
} {
  let manifestPath = path.resolve("scenes/master/manifest.json");
  let outputPath = path.resolve("scenes/master/desk-scene.aseprite");
  let force = false;
  let layerPath: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--force") {
      force = true;
    } else if (arg === "--manifest" && i + 1 < argv.length) {
      manifestPath = path.resolve(argv[++i]);
    } else if (arg === "--out" && i + 1 < argv.length) {
      outputPath = path.resolve(argv[++i]);
    } else if (arg === "--layer" && i + 1 < argv.length) {
      layerPath = argv[++i];
    }
  }
  return { manifestPath, outputPath, force, layerPath };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = parseCliArgs(process.argv.slice(2));
  const res = await assembleAseprite(args);
  console.log(`Assembled ${res.outputPath} (${res.layerCount} leaf layers)`);
}
