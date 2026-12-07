import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { extractBaseline, isStationaryKeyboardPixel } from "../scripts/extract-baseline.js";
import { isPointInPolygons, loadMasterManifest } from "../scripts/aseprite-manifest.js";
import type { Registry, SceneMeta } from "../src/types.js";

const TINY_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const TINY_WEBP_B64 = "UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

function buildSyntheticDeskLoopSvg(): string {
  const mkImages = (prefix: "evening" | "night") =>
    [
      `<image id="${prefix}-studio" x="0" y="0" width="1344" height="672" href="data:image/webp;base64,${TINY_WEBP_B64}"/>`,
      `<image id="${prefix}-fingers-0" x="578" y="376" width="165" height="66" href="data:image/png;base64,${TINY_PNG_B64}"/>`,
      `<image id="${prefix}-fingers-1" x="578" y="376" width="165" height="66" href="data:image/png;base64,${TINY_PNG_B64}"/>`,
      `<image id="${prefix}-fingers-2" x="578" y="376" width="165" height="66" href="data:image/png;base64,${TINY_PNG_B64}"/>`,
      `<image id="${prefix}-fingers-3" x="578" y="376" width="165" height="66" href="data:image/png;base64,${TINY_PNG_B64}"/>`,
      `<image id="${prefix}-blink" x="585" y="242" width="10" height="8" href="data:image/png;base64,${TINY_PNG_B64}"/>`,
      `<image id="${prefix}-cat-inhale" x="1071" y="373" width="109" height="71" href="data:image/png;base64,${TINY_PNG_B64}"/>`,
      `<image id="${prefix}-cat-exhale" x="1071" y="373" width="109" height="71" href="data:image/png;base64,${TINY_PNG_B64}"/>`,
    ].join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1152" height="576" viewBox="0 0 1344 672">
<defs><clipPath id="glass"><path d="M60 226V199H278V494H60Z"/></clipPath></defs>
<g id="evening">${mkImages("evening")}</g>
<g id="night">${mkImages("night")}</g>
<g transform="scale(0.7576099210822999)"><g clip-path="url(#glass)"></g><g transform="matrix(.29 -.035 0 .85 1049 387)"><g class="type-line"></g></g></g>
</svg>`;
}

const EXPECTED_FILES = [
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

describe("extractBaseline", () => {
  it("extracts autumn-dusk and autumn-night rasters and seeds registry.json cleanly from a self-contained SVG fixture", async () => {
    const tmpDir = await mkdtemp(path.join(tmpdir(), "desk-extract-fixture-"));
    const srcSvg = path.join(tmpDir, "desk-loop.svg");
    const outDir = path.join(tmpDir, "scenes");
    await writeFile(srcSvg, buildSyntheticDeskLoopSvg(), "utf8");
    const before = await readFile(srcSvg);

    const res = await extractBaseline(srcSvg, outDir);
    expect(res.extracted).toEqual(["autumn-dusk", "autumn-night"]);

    const registry = JSON.parse(await readFile(res.registryPath, "utf8")) as Registry;
    expect(registry.scenes).toHaveLength(16);
    expect(
      registry.scenes
        .filter((s) => s.status === "ready")
        .map((s) => `${s.season}-${s.timeOfDay}`)
    ).toEqual(["autumn-dusk", "autumn-night"]);
    expect(registry.defaults.patches.fingers).toEqual({ x: 578, y: 376, width: 165, height: 66 });
    expect(registry.defaults.glassClipPath).toMatch(/^M60 226/);

    for (const scene of ["autumn-dusk", "autumn-night"]) {
      for (const file of EXPECTED_FILES) {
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

  const realSvg = path.resolve("assets/desk-loop.svg");
  it.skipIf(!existsSync(realSvg))(
    "extracts autumn-dusk and autumn-night rasters from local assets/desk-loop.svg without modifying it",
    async () => {
      const outDir = await mkdtemp(path.join(tmpdir(), "desk-extract-real-"));
      const before = await readFile(realSvg);

      const res = await extractBaseline(realSvg, outDir);
      expect(res.extracted).toEqual(["autumn-dusk", "autumn-night"]);

      const registry = JSON.parse(await readFile(res.registryPath, "utf8")) as Registry;
      expect(registry.defaults.patches.fingers).toEqual({ x: 578, y: 376, width: 165, height: 66 });
      expect(registry.defaults.glassClipPath).toMatch(/^M60 226/);
      expect(await readFile(realSvg)).toEqual(before);
    }
  );

  it("keeps stationary keyboard keycaps and front bezel transparent across all ready autumn fingers-0..3 patches", async () => {
    const manifestPath = path.resolve("scenes", "master", "manifest.json");
    const masterManifest = existsSync(manifestPath)
      ? await loadMasterManifest(manifestPath)
      : null;
    const registry = JSON.parse(
      await readFile(path.resolve("scenes", "registry.json"), "utf8")
    ) as Registry;
    const readyAutumnScenes = registry.scenes
      .filter((s) => s.season === "autumn" && s.status === "ready")
      .map((s) => `${s.season}-${s.timeOfDay}`);

    for (const scene of readyAutumnScenes) {
      const meta = JSON.parse(
        await readFile(path.resolve("scenes", "bases", scene, "meta.json"), "utf8")
      ) as SceneMeta;
      const fingersRect = meta.patches?.fingers;

      for (let i = 0; i < 4; i++) {
        const patchPath = path.resolve("scenes", "bases", scene, `fingers-${i}.png`);
        const { data, info } = await sharp(patchPath)
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });

        let opaqueKeyboardPixels = 0;
        for (let py = 0; py < info.height; py++) {
          for (let px = 0; px < info.width; px++) {
            const alpha = data[(py * info.width + px) * 4 + 3];
            if (alpha === 0) continue;

            if (masterManifest && fingersRect) {
              if (
                isPointInPolygons(
                  fingersRect.x + px + 0.5,
                  fingersRect.y + py + 0.5,
                  masterManifest.stationaryKeyboard
                )
              ) {
                opaqueKeyboardPixels++;
              }
            } else {
              const normPx = Math.floor((px * 165) / info.width);
              const normPy = Math.floor((py * 66) / info.height);
              if (isStationaryKeyboardPixel(normPx, normPy)) {
                opaqueKeyboardPixels++;
              }
            }
          }
        }
        expect(opaqueKeyboardPixels, `${scene}/fingers-${i}.png`).toBe(0);
      }
    }
  });
});
