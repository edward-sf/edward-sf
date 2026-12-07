import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { chromaKeyBuffer, despillPixel } from "../scripts/aseprite/chroma-key.js";
import { checkStructuralAlignment } from "../scripts/aseprite/qa-tools.js";

const tmpDirs: string[] = [];

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("chroma-key matting & despill", () => {
  it("keys pure green window panes via flood-fill seeds without harming green foreground objects outside seeds", async () => {
    // 40x20 image: left half has a green pane (seed at 5,10) surrounded by brown frame;
    // right half has a green plant isolated from the pane by brown wood
    const w = 40;
    const h = 20;
    const raw = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        if (x >= 3 && x <= 14 && y >= 3 && y <= 16) {
          // Pure chroma green window glass
          raw[idx] = 0;
          raw[idx + 1] = 255;
          raw[idx + 2] = 0;
          raw[idx + 3] = 255;
        } else if (x >= 24 && x <= 34 && y >= 5 && y <= 14) {
          // Green plant leaf inside room (not connected to seed)
          raw[idx] = 60;
          raw[idx + 1] = 170;
          raw[idx + 2] = 50;
          raw[idx + 3] = 255;
        } else {
          // Warm wood frame/wall
          raw[idx] = 120;
          raw[idx + 1] = 75;
          raw[idx + 2] = 45;
          raw[idx + 3] = 255;
        }
      }
    }
    const png = await sharp(raw, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();

    const res = await chromaKeyBuffer(png, {
      color: "green",
      seeds: [{ x: 8, y: 10 }],
    });

    const outRaw = await sharp(res.rgbaBuffer).raw().toBuffer();
    // Inside window glass -> alpha 0
    expect(outRaw[(10 * w + 8) * 4 + 3]).toBe(0);
    // Green plant leaf -> stays 100% opaque!
    expect(outRaw[(10 * w + 28) * 4 + 3]).toBe(255);
    // Wood frame -> stays 100% opaque!
    expect(outRaw[(10 * w + 18) * 4 + 3]).toBe(255);
  });

  it("keys magenta border background and despills edge fringes", async () => {
    const w = 24;
    const h = 24;
    const raw = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        if (x >= 6 && x <= 17 && y >= 6 && y <= 17) {
          // Dark brown subject with magenta fringe on its boundary
          const onEdge = x === 6 || x === 17 || y === 6 || y === 17;
          raw[idx] = onEdge ? 140 : 90;
          raw[idx + 1] = 60;
          raw[idx + 2] = onEdge ? 130 : 40;
          raw[idx + 3] = 255;
        } else {
          // Pure magenta screen
          raw[idx] = 255;
          raw[idx + 1] = 0;
          raw[idx + 2] = 255;
          raw[idx + 3] = 255;
        }
      }
    }
    const png = await sharp(raw, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();

    const res = await chromaKeyBuffer(png, {
      color: "magenta",
      floodFillFromBorder: true,
      despillStrength: 1.0,
    });

    const outRaw = await sharp(res.rgbaBuffer).raw().toBuffer();
    // Border magenta -> transparent
    expect(outRaw[(1 * w + 1) * 4 + 3]).toBe(0);
    // Subject interior -> opaque
    expect(outRaw[(12 * w + 12) * 4 + 3]).toBe(255);
    // Edge pixel despilled so it has no strong magenta excess over green
    const [dr, dg, db] = despillPixel(140, 60, 130, "magenta", 1.0);
    expect(Math.min(dr, db) - dg).toBeLessThanOrEqual(12);
  });
});

describe("structural alignment checker", () => {
  it("reports ~1.0 correlation for brightness-shifted identical geometry and low correlation for shifted geometry", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "qa-align-"));
    tmpDirs.push(dir);

    const makeBox = async (file: string, boxX: number, brightScale: number) => {
      const w = 64;
      const h = 64;
      const raw = Buffer.alloc(w * h * 3);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const inside = x >= boxX && x < boxX + 20 && y >= 20 && y < 44;
          const v = Math.round((inside ? 200 : 40) * brightScale);
          const idx = (y * w + x) * 3;
          raw[idx] = v;
          raw[idx + 1] = v;
          raw[idx + 2] = v;
        }
      }
      const p = path.join(dir, file);
      await writeFile(p, await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer());
      return p;
    };

    const ref = await makeBox("ref.png", 16, 1.0);
    const relit = await makeBox("relit.png", 16, 0.55);
    const drifted = await makeBox("drifted.png", 24, 1.0);

    const sameReport = await checkStructuralAlignment(ref, relit, [
      { label: "box", x: 8, y: 10, width: 48, height: 44 },
    ]);
    const driftReport = await checkStructuralAlignment(ref, drifted, [
      { label: "box", x: 8, y: 10, width: 48, height: 44 },
    ]);

    expect(sameReport.overallEdgeCorrelation).toBeGreaterThan(0.95);
    expect(driftReport.overallEdgeCorrelation).toBeLessThan(0.5);
  });
});
