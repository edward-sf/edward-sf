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
        type: "group" as const,
        children: [
          {
            name: "hands-rest",
            path: "05-character/hands-rest",
            type: "layer" as const,
            file: "layers/05-character/hands-rest.png",
            blendMode: "normal" as const,
            opacity: 255,
            visibleByDefault: true,
          },
          {
            name: "anim-fingers-0",
            path: "05-character/anim-fingers-0",
            type: "layer" as const,
            file: "layers/05-character/anim-fingers-0.png",
            blendMode: "normal" as const,
            opacity: 255,
            visibleByDefault: false,
          },
        ],
      },
    ],
    scenes: {
      "autumn-dawn": {
        season: "autumn" as const,
        timeOfDay: "dawn" as const,
        show: ["05-character/hands-rest"],
        animations: {
          fingers: {
            roi: { x: 580, y: 360, width: 200, height: 80 },
            poses: [
              {
                name: "fingers-0",
                show: ["05-character/anim-fingers-0"],
                hide: ["05-character/hands-rest"],
              },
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

    const dupPath = makeValidManifest();
    dupPath.layers[0].children!.push({ ...dupPath.layers[0].children![0] });
    expect(() => validateMasterManifest(dupPath)).toThrow(/duplicate.*05-character\/hands-rest/i);

    const badCanvas = makeValidManifest();
    badCanvas.canvas.width = 800;
    expect(() => validateMasterManifest(badCanvas)).toThrow(/1344x672/);
  });

  it("rejects mismatched layer path hierarchy, slash in layer name, and missing required scene meta fields (Final Fix #3)", () => {
    const badPath = makeValidManifest();
    badPath.layers[0].children![0].path = "wrong-parent/hands-rest";
    expect(() => validateMasterManifest(badPath)).toThrow(/path mismatch|expected "05-character\/hands-rest"/i);

    const slashName = makeValidManifest();
    slashName.layers[0].children![0].name = "hands/rest";
    expect(() => validateMasterManifest(slashName)).toThrow(/must not contain "\/"/i);

    const badMeta = makeValidManifest();
    (badMeta.scenes["autumn-dawn"].meta as Record<string, unknown>).glassClipPath = "";
    expect(() => validateMasterManifest(badMeta)).toThrow(/glassClipPath/i);

    const missingMonitor = makeValidManifest();
    delete (missingMonitor.scenes["autumn-dawn"].meta as Record<string, unknown>).monitorMatrix;
    expect(() => validateMasterManifest(missingMonitor)).toThrow(/monitorMatrix/i);
  });

  it("masks only canvas-space stationaryKeyboard pixels while preserving fingertips outside the polygon (Review Focus #4)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "kb-mask-"));
    const pngPath = path.join(dir, "fingers-0.png");
    const buf = Buffer.alloc(60 * 30 * 4, 255);
    await sharp(buf, { raw: { width: 60, height: 30, channels: 4 } }).png().toFile(pngPath);

    const polygons = makeValidManifest().stationaryKeyboard;
    expect(isPointInPolygons(690, 410, polygons)).toBe(false);
    expect(isPointInPolygons(710, 410, polygons)).toBe(true);

    const masked = await maskStationaryKeyboardCanvas(
      pngPath,
      { x: 680, y: 390, width: 60, height: 30 },
      polygons
    );
    expect(masked).toBeGreaterThan(0);

    const { data } = await sharp(pngPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(data[(20 * 60 + 10) * 4 + 3]).toBe(255);
    expect(data[(20 * 60 + 30) * 4 + 3]).toBe(0);
  });
});
