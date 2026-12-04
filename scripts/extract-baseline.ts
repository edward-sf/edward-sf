import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  HOLIDAYS,
  SEASONS,
  TIMES_OF_DAY,
  type Rect,
  type Registry,
  type SceneMeta,
  type SceneStatus,
} from "../src/types.js";

interface ExtractedImage {
  id: string;
  rect: Rect;
  fmt: string;
  data: Buffer;
}

const IMAGE_REGEX =
  /<image\b[^>]*\bid="([^"]+)"[^>]*\bx="([^"]+)"[^>]*\by="([^"]+)"[^>]*\bwidth="([^"]+)"[^>]*\bheight="([^"]+)"[^>]*\bhref="data:image\/([^;]+);base64,([^"]+)"[^>]*\/?>/g;

const GROUP_MAP: Record<string, { target: "autumn-dusk" | "autumn-night"; meta: SceneMeta }> = {
  evening: {
    target: "autumn-dusk",
    meta: {
      title: "The window seat — Autumn Dusk",
      desc: "A bearded programmer in a rust sweater types at a walnut desk at sunset while a tuxedo cat sleeps on a cognac armchair, birds glide past the mountain town, and steam rises from a mug.",
      steamEnabled: true,
      ambient: ["birds", "leaves"],
    },
  },
  night: {
    target: "autumn-night",
    meta: {
      title: "The window seat — Autumn Night",
      desc: "A bearded programmer in a rust sweater types by warm desk lamplight at night while a tuxedo cat sleeps on a cognac armchair and stars twinkle over the lit mountain town.",
      steamEnabled: true,
      ambient: ["stars"],
    },
  },
};

const SUFFIX_FILENAMES: Record<string, string> = {
  studio: "studio.webp",
  "fingers-0": "fingers-0.png",
  "fingers-1": "fingers-1.png",
  "fingers-2": "fingers-2.png",
  "fingers-3": "fingers-3.png",
  blink: "blink.png",
  "cat-inhale": "cat-inhale.png",
  "cat-exhale": "cat-exhale.png",
};

function parseSvgImages(svg: string): Map<string, ExtractedImage> {
  const images = new Map<string, ExtractedImage>();
  for (const match of svg.matchAll(IMAGE_REGEX)) {
    const [, id, x, y, width, height, fmt, b64] = match;
    images.set(id, {
      id,
      rect: { x: Number(x), y: Number(y), width: Number(width), height: Number(height) },
      fmt,
      data: Buffer.from(b64, "base64"),
    });
  }
  return images;
}

function mustMatch(svg: string, regex: RegExp, label: string): string {
  const m = svg.match(regex);
  if (!m?.[1]) {
    throw new Error(`Could not extract ${label} from baseline SVG`);
  }
  return m[1];
}

export async function extractBaseline(
  svgPath: string,
  scenesDir: string
): Promise<{ extracted: string[]; registryPath: string }> {
  const svg = await readFile(svgPath, "utf8");
  const images = parseSvgImages(svg);

  const glassClipPath = mustMatch(svg, /<clipPath id="glass"><path d="([^"]+)"\/><\/clipPath>/, "glass clipPath");
  const glassScale = Number(mustMatch(svg, /<g transform="scale\(([^)]+)\)"><g clip-path="url\(#glass\)">/, "glass scale"));
  const monitorMatrix = mustMatch(svg, /<g transform="(matrix\([^)]+\))"><g class="type-line/, "monitor matrix");
  const width = Number(mustMatch(svg, /<svg[^>]*\bwidth="(\d+)"/, "svg width"));
  const height = Number(mustMatch(svg, /<svg[^>]*\bheight="(\d+)"/, "svg height"));
  const viewBox = mustMatch(svg, /<svg[^>]*\bviewBox="([^"]+)"/, "svg viewBox");

  const extracted: string[] = [];
  for (const [prefix, config] of Object.entries(GROUP_MAP)) {
    const outSceneDir = path.join(scenesDir, "bases", config.target);
    await mkdir(outSceneDir, { recursive: true });

    for (const [suffix, filename] of Object.entries(SUFFIX_FILENAMES)) {
      const id = `${prefix}-${suffix}`;
      const img = images.get(id);
      if (!img) {
        throw new Error(`Missing expected <image id="${id}"> in ${svgPath}`);
      }
      await writeFile(path.join(outSceneDir, filename), img.data);
    }

    await writeFile(
      path.join(outSceneDir, "meta.json"),
      `${JSON.stringify(config.meta, null, 2)}\n`,
      "utf8"
    );
    extracted.push(config.target);
  }

  const fingersRect = images.get("evening-fingers-0")!.rect;
  const blinkRect = images.get("evening-blink")!.rect;
  const catRect = images.get("evening-cat-inhale")!.rect;

  const registryPath = path.join(scenesDir, "registry.json");
  let existingStatuses = new Map<string, SceneStatus>();
  try {
    const existing = JSON.parse(await readFile(registryPath, "utf8")) as Registry;
    existingStatuses = new Map(
      existing.scenes.map((s) => [`${s.season}-${s.timeOfDay}`, s.status])
    );
  } catch {
    // No existing registry yet.
  }

  const readySet = new Set(extracted);
  const scenes = SEASONS.flatMap((season) =>
    TIMES_OF_DAY.map((timeOfDay) => {
      const key = `${season}-${timeOfDay}`;
      const prior = existingStatuses.get(key);
      const status: SceneStatus = readySet.has(key)
        ? "ready"
        : prior && prior !== "draft"
          ? prior
          : "draft";
      return { season, timeOfDay, status };
    })
  );

  const registry: Registry = {
    defaults: {
      width,
      height,
      viewBox,
      glassClipPath,
      glassScale,
      patches: {
        fingers: fingersRect,
        blink: blinkRect,
        cat: catRect,
      },
      monitorMatrix,
      steamOrigin: { x: 1071, y: 544 },
      anchors: {
        windowArch: { x: 300, y: 52 },
        windowsill: { x: 185, y: 315 },
        shelf: { x: 1040, y: 170 },
        deskProp: { x: 865, y: 420 },
        catCorner: { x: 1040, y: 400 },
      },
    },
    scenes,
    holidays: [...HOLIDAYS],
  };

  await mkdir(scenesDir, { recursive: true });
  await writeFile(registryPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8");

  return { extracted, registryPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = await extractBaseline(path.resolve("assets/desk-loop.svg"), path.resolve("scenes"));
  console.log(`Extracted ${res.extracted.join(", ")} -> ${res.registryPath}`);
}
