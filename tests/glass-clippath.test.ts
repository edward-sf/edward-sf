import { describe, it, expect } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { buildGlassClipPath } from "../scripts/glass-clippath.js";

describe("buildGlassClipPath", () => {
  it("subtracts opaque foreground occluders from glass mask and emits scaled multi-pane SVG path (Review Focus #5)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "glass-clip-"));
    const glassPath = path.join(dir, "glass.png");
    const occPath = path.join(dir, "cat.png");

    // 200x100 binary glass mask with two panes: (20..80, 20..70) and (100..160, 20..70)
    const gBuf = Buffer.alloc(200 * 100 * 4, 0);
    for (let y = 20; y < 70; y++) {
      for (let x = 20; x < 80; x++) gBuf[(y * 200 + x) * 4 + 3] = 255;
      for (let x = 100; x < 160; x++) gBuf[(y * 200 + x) * 4 + 3] = 255;
    }
    await sharp(gBuf, { raw: { width: 200, height: 100, channels: 4 } }).png().toFile(glassPath);

    // Occluder covers bottom-right of pane 2: (130..160, 45..70)
    const oBuf = Buffer.alloc(200 * 100 * 4, 0);
    for (let y = 45; y < 70; y++) {
      for (let x = 130; x < 160; x++) oBuf[(y * 200 + x) * 4 + 3] = 255;
    }
    await sharp(oBuf, { raw: { width: 200, height: 100, channels: 4 } }).png().toFile(occPath);

    const glassScale = 0.7576099210822999;
    const res = await buildGlassClipPath({
      glassMaskPath: glassPath,
      occluderPaths: [occPath],
      glassScale,
    });
    expect(res.visibleGlassPixels).toBe(60 * 50 + 60 * 50 - 30 * 25);
    expect(res.pathD).toMatch(/^M\d+ \d+/);
    expect((res.pathD.match(/Z/g) ?? []).length).toBeGreaterThanOrEqual(2);

    // Rasterize emitted path at 200x100 with scale(glassScale) and verify glass vs occluded pixels
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><g transform="scale(${glassScale})"><path d="${res.pathD}" fill="#ffffff"/></g></svg>`;
    const rast = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
    // Unoccluded pane 1 center (50, 45) -> filled
    expect(rast[(45 * 200 + 50) * 4 + 3]).toBeGreaterThan(200);
    // Unoccluded pane 2 top-left (115, 35) -> filled
    expect(rast[(35 * 200 + 115) * 4 + 3]).toBeGreaterThan(200);
    // Occluded pane 2 bottom-right (145, 58) -> excluded!
    expect(rast[(58 * 200 + 145) * 4 + 3]).toBe(0);
  });

  it("throws when all glass pixels are occluded (Review Focus #5)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "glass-empty-"));
    const p = path.join(dir, "empty.png");
    await sharp(Buffer.alloc(32 * 32 * 4, 0), { raw: { width: 32, height: 32, channels: 4 } })
      .png()
      .toFile(p);
    await expect(buildGlassClipPath({ glassMaskPath: p, occluderPaths: [] })).rejects.toThrow(
      /no visible glass/i
    );
  });
});
