import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { assembleAseprite, resolveAsepriteBin } from "../scripts/assemble-aseprite.js";
import { exportAseprite, exportFromFlattenedFrames } from "../scripts/export-aseprite.js";
import type { MasterManifest } from "../scripts/aseprite-manifest.js";

function canRunAseprite(bin: string): boolean {
  if (!existsSync(bin)) return false;
  const probe = spawnSync(bin, ["--version"], { stdio: "ignore", timeout: 5000 });
  return probe.status === 0;
}

async function writeSolidPng(
  filePath: string,
  w: number,
  h: number,
  rgba: [number, number, number, number]
) {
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
      const inside =
        x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
      const c = inside ? rect.rgba : bg;
      const i = (y * w + x) * 4;
      buf[i] = c[0];
      buf[i + 1] = c[1];
      buf[i + 2] = c[2];
      buf[i + 3] = c[3];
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
    await writeFile(
      manifestPath,
      JSON.stringify({
        canvas: { width: 1344, height: 672 },
        stationaryKeyboard: [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]],
        layers: [],
        scenes: {},
      })
    );

    await expect(assembleAseprite({ manifestPath, outputPath: outPath })).rejects.toThrow(
      /already exists/i
    );
    expect(await readFile(outPath, "utf8")).toBe("manual-edit-sentinel");
  });

  it("encodes studio.webp, diff-crops poses, masks canvas stationaryKeyboard, and writes meta.json without Aseprite (Review Focus #4)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ase-post-"));
    const framesDir = path.join(dir, "frames");
    const outBaseDir = path.join(dir, "bases/autumn-dawn");
    await mkdir(framesDir, { recursive: true });

    await writeSolidPng(path.join(framesDir, "rest.png"), 1344, 672, [40, 50, 60, 255]);
    for (let i = 0; i < 4; i++) {
      await writeRectPng(path.join(framesDir, `fingers-${i}.png`), 1344, 672, [40, 50, 60, 255], {
        x: 680,
        y: 400,
        width: 40,
        height: 20,
        rgba: [200 + i * 10, 120, 90, 255],
      });
    }
    await writeRectPng(path.join(framesDir, "blink.png"), 1344, 672, [40, 50, 60, 255], {
      x: 618,
      y: 231,
      width: 8,
      height: 6,
      rgba: [180, 130, 100, 255],
    });
    await writeRectPng(path.join(framesDir, "cat-inhale.png"), 1344, 672, [40, 50, 60, 255], {
      x: 350,
      y: 370,
      width: 20,
      height: 20,
      rgba: [20, 20, 25, 255],
    });
    await writeRectPng(path.join(framesDir, "cat-exhale.png"), 1344, 672, [40, 50, 60, 255], {
      x: 352,
      y: 370,
      width: 20,
      height: 20,
      rgba: [15, 15, 20, 255],
    });

    const manifest: MasterManifest = {
      canvas: { width: 1344, height: 672 },
      stationaryKeyboard: [
        [
          { x: 700, y: 395 },
          { x: 750, y: 395 },
          { x: 750, y: 430 },
          { x: 700, y: 430 },
        ],
      ],
      layers: [],
      scenes: {
        "autumn-dawn": {
          season: "autumn",
          timeOfDay: "dawn",
          show: [],
          animations: {
            fingers: {
              roi: { x: 670, y: 390, width: 90, height: 45 },
              poses: [0, 1, 2, 3].map((i) => ({ name: `fingers-${i}`, show: [], hide: [] })),
            },
            blink: {
              roi: { x: 610, y: 225, width: 25, height: 20 },
              poses: [{ name: "blink", show: [], hide: [] }],
            },
            cat: {
              roi: { x: 340, y: 360, width: 50, height: 40 },
              poses: [
                { name: "cat-inhale", show: [], hide: [] },
                { name: "cat-exhale", show: [], hide: [] },
              ],
            },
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

    const res = await exportFromFlattenedFrames({
      manifest,
      sceneKey: "autumn-dawn",
      framesDir,
      outBaseDir,
    });
    expect(res.studioBytes).toBeGreaterThan(0);
    expect(res.patches.fingers.width).toBeLessThan(60);

    const { data, info } = await sharp(path.join(outBaseDir, "fingers-0.png"))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const kbPx = 710 - res.patches.fingers.x;
    const kbPy = 405 - res.patches.fingers.y;
    expect(data[(kbPy * info.width + kbPx) * 4 + 3]).toBe(0);
    const tipPx = 685 - res.patches.fingers.x;
    expect(data[(kbPy * info.width + tipPx) * 4 + 3]).toBe(255);
  });

  const bin = resolveAsepriteBin();
  it.skipIf(!canRunAseprite(bin))(
    "round-trips assembleAseprite -> exportAseprite with MULTIPLY lighting and hidden hands-rest (Review Focus #3)",
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), "ase-e2e-"));
      const layersDir = path.join(dir, "layers");
      await mkdir(layersDir, { recursive: true });

      await writeSolidPng(path.join(layersDir, "bg.png"), 1344, 672, [100, 120, 140, 255]);
      await writeRectPng(path.join(layersDir, "hands-rest.png"), 1344, 672, [0, 0, 0, 0], {
        x: 600,
        y: 380,
        width: 20,
        height: 20,
        rgba: [220, 160, 120, 255],
      });
      for (let i = 0; i < 4; i++) {
        await writeRectPng(path.join(layersDir, `fingers-${i}.png`), 1344, 672, [0, 0, 0, 0], {
          x: 630 + i * 2,
          y: 380,
          width: 20,
          height: 20,
          rgba: [220, 160, 120, 255],
        });
      }
      await writeRectPng(path.join(layersDir, "blink.png"), 1344, 672, [0, 0, 0, 0], {
        x: 618,
        y: 231,
        width: 8,
        height: 6,
        rgba: [200, 150, 110, 255],
      });
      await writeRectPng(path.join(layersDir, "cat-rest.png"), 1344, 672, [0, 0, 0, 0], {
        x: 350,
        y: 370,
        width: 20,
        height: 20,
        rgba: [30, 30, 35, 255],
      });
      await writeRectPng(path.join(layersDir, "cat-inhale.png"), 1344, 672, [0, 0, 0, 0], {
        x: 353,
        y: 370,
        width: 20,
        height: 20,
        rgba: [30, 30, 35, 255],
      });
      await writeRectPng(path.join(layersDir, "cat-exhale.png"), 1344, 672, [0, 0, 0, 0], {
        x: 356,
        y: 370,
        width: 20,
        height: 20,
        rgba: [30, 30, 35, 255],
      });
      await writeSolidPng(path.join(layersDir, "mult.png"), 1344, 672, [128, 128, 128, 255]);

      const manifest: MasterManifest = {
        canvas: { width: 1344, height: 672 },
        stationaryKeyboard: [
          [
            { x: 750, y: 400 },
            { x: 800, y: 400 },
            { x: 800, y: 430 },
            { x: 750, y: 430 },
          ],
        ],
        layers: [
          {
            name: "01-bg",
            path: "01-bg",
            type: "layer",
            file: "layers/bg.png",
            blendMode: "normal",
            opacity: 255,
            visibleByDefault: true,
          },
          {
            name: "04-cat",
            path: "04-cat",
            type: "group",
            children: [
              { name: "rest", path: "04-cat/rest", type: "layer", file: "layers/cat-rest.png", visibleByDefault: true },
              { name: "inhale", path: "04-cat/inhale", type: "layer", file: "layers/cat-inhale.png", visibleByDefault: false },
              { name: "exhale", path: "04-cat/exhale", type: "layer", file: "layers/cat-exhale.png", visibleByDefault: false },
            ],
          },
          {
            name: "05-character",
            path: "05-character",
            type: "group",
            children: [
              { name: "hands-rest", path: "05-character/hands-rest", type: "layer", file: "layers/hands-rest.png", visibleByDefault: true },
              { name: "anim-blink", path: "05-character/anim-blink", type: "layer", file: "layers/blink.png", visibleByDefault: false },
              ...[0, 1, 2, 3].map((i) => ({
                name: `anim-fingers-${i}`,
                path: `05-character/anim-fingers-${i}`,
                type: "layer" as const,
                file: `layers/fingers-${i}.png`,
                visibleByDefault: false,
              })),
            ],
          },
          {
            name: "07-lighting",
            path: "07-lighting",
            type: "group",
            children: [
              {
                name: "mult",
                path: "07-lighting/mult",
                type: "layer",
                file: "layers/mult.png",
                blendMode: "multiply",
                opacity: 255,
                visibleByDefault: true,
              },
            ],
          },
        ],
        scenes: {
          "autumn-dawn": {
            season: "autumn",
            timeOfDay: "dawn",
            show: ["01-bg", "04-cat/rest", "05-character/hands-rest", "07-lighting/mult"],
            animations: {
              fingers: {
                roi: { x: 590, y: 370, width: 90, height: 40 },
                poses: [0, 1, 2, 3].map((i) => ({
                  name: `fingers-${i}`,
                  show: [`05-character/anim-fingers-${i}`],
                  hide: ["05-character/hands-rest"],
                })),
              },
              blink: {
                roi: { x: 610, y: 225, width: 25, height: 20 },
                poses: [{ name: "blink", show: ["05-character/anim-blink"], hide: [] }],
              },
              cat: {
                roi: { x: 340, y: 360, width: 50, height: 40 },
                poses: [
                  { name: "cat-inhale", show: ["04-cat/inhale"], hide: ["04-cat/rest"] },
                  { name: "cat-exhale", show: ["04-cat/exhale"], hide: ["04-cat/rest"] },
                ],
              },
            },
            meta: {
              title: "The window seat — Autumn Dawn",
              desc: "E2E",
              steamEnabled: true,
              ambient: ["birds"],
              monitorMatrix: "matrix(.29 -.035 0 .85 1108 376)",
              steamOrigin: { x: 1130, y: 538 },
              glassClipPath: "M63 207H286V418H63Z",
            },
          },
        },
      };

      const manifestPath = path.join(dir, "manifest.json");
      const asePath = path.join(dir, "desk-scene.aseprite");
      const basesDir = path.join(dir, "bases");
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

      const asm = await assembleAseprite({ manifestPath, outputPath: asePath, force: true, asepriteBin: bin });
      expect(asm.layerCount).toBeGreaterThanOrEqual(9);

      const exported = await exportAseprite({ manifestPath, asepritePath: asePath, basesDir, asepriteBin: bin });
      expect(exported).toEqual(["autumn-dawn"]);

      // 1. studio.webp pixel at (10,10) is darkened ~50% by MULTIPLY layer (100 * 128/255 ≈ 50)
      const studioRaw = await sharp(path.join(basesDir, "autumn-dawn/studio.webp"))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const bgR = studioRaw.data[(10 * 1344 + 10) * 4];
      expect(bgR).toBeGreaterThanOrEqual(42);
      expect(bgR).toBeLessThanOrEqual(58);

      // 2. fingers-0.png restores darkened bg at x=605 (no ghosted rest hand!) and renders darkened hand at x=635
      const meta = JSON.parse(
        await readFile(path.join(basesDir, "autumn-dawn/meta.json"), "utf8")
      );
      const fRect = meta.patches.fingers;
      const fRaw = await sharp(path.join(basesDir, "autumn-dawn/fingers-0.png"))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const oldPx = 605 - fRect.x;
      const py = 385 - fRect.y;
      const oldIdx = (py * fRaw.info.width + oldPx) * 4;
      expect(fRaw.data[oldIdx + 3]).toBe(255);
      expect(fRaw.data[oldIdx]).toBeLessThan(70); // darkened bg ~50, not resting hand ~110!

      const newPx = 635 - fRect.x;
      const newIdx = (py * fRaw.info.width + newPx) * 4;
      expect(fRaw.data[newIdx + 3]).toBe(255);
      expect(fRaw.data[newIdx]).toBeGreaterThanOrEqual(95);
      expect(fRaw.data[newIdx]).toBeLessThanOrEqual(125); // 220 * 128/255 ≈ 110

      // 3. Targeted --layer update replaces only 01-bg without clobbering other layers, and --scene filters export (Final Fix #4)
      await writeSolidPng(path.join(layersDir, "bg.png"), 1344, 672, [200, 120, 140, 255]);
      await assembleAseprite({
        manifestPath,
        outputPath: asePath,
        layerPath: "01-bg",
        asepriteBin: bin,
      });
      const filtered = await exportAseprite({
        manifestPath,
        asepritePath: asePath,
        basesDir,
        scene: "autumn-dawn",
        asepriteBin: bin,
      });
      expect(filtered).toEqual(["autumn-dawn"]);
      const updatedStudio = await sharp(
        await readFile(path.join(basesDir, "autumn-dawn/studio.webp"))
      )
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const updatedBgR = updatedStudio.data[(10 * 1344 + 10) * 4];
      expect(updatedBgR).toBeGreaterThanOrEqual(90);
      expect(updatedBgR).toBeLessThanOrEqual(112);

      await expect(
        exportAseprite({
          manifestPath,
          asepritePath: asePath,
          basesDir,
          scene: "nonexistent-scene",
          asepriteBin: bin,
        })
      ).rejects.toThrow(/nonexistent-scene/);
    }
  );

  const masterLayersDir = path.resolve("scenes", "master", "layers");
  it.skipIf(!existsSync(path.join(masterLayersDir, "05-character/hands-rest.png")))(
    "keeps 03-midground-furniture/desk-props free of resting-hand overlap and keeps 01-sky-view/autumn-dawn free of daytime blue rectangle (Final Fix #1 & #2)",
    async () => {
      const handsRaw = await sharp(path.join(masterLayersDir, "05-character/hands-rest.png"))
        .ensureAlpha()
        .raw()
        .toBuffer();
      const propsRaw = await sharp(path.join(masterLayersDir, "03-midground-furniture/desk-props.png"))
        .ensureAlpha()
        .raw()
        .toBuffer();
      let overlappingHandPixels = 0;
      for (let i = 0; i < 1344 * 672; i++) {
        if (handsRaw[i * 4 + 3] > 0 && propsRaw[i * 4 + 3] > 0) {
          const dr = Math.abs(handsRaw[i * 4] - propsRaw[i * 4]);
          const dg = Math.abs(handsRaw[i * 4 + 1] - propsRaw[i * 4 + 1]);
          const db = Math.abs(handsRaw[i * 4 + 2] - propsRaw[i * 4 + 2]);
          if (dr < 6 && dg < 6 && db < 6) {
            overlappingHandPixels++;
          }
        }
      }
      expect(overlappingHandPixels).toBe(0);

      const dawnSky = await sharp(path.join(masterLayersDir, "01-sky-view/autumn-dawn.png"))
        .ensureAlpha()
        .raw()
        .toBuffer();
      // Verify no bright daytime blue rectangle sits above/behind the sitting cat at (315, 255)
      const idxCat = (255 * 1344 + 315) * 4;
      const idxAdj = (255 * 1344 + 255) * 4;
      const blueExcess = dawnSky[idxCat + 2] - dawnSky[idxCat];
      expect(blueExcess).toBeLessThan(45);
      const hueJump = Math.abs(
        (dawnSky[idxCat + 2] - dawnSky[idxCat]) - (dawnSky[idxAdj + 2] - dawnSky[idxAdj])
      );
      expect(hueJump).toBeLessThan(20);
    }
  );
});
