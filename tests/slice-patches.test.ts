import { describe, it, expect } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { diffCropPatch, encodeBaseStudio } from "../scripts/slice-patches.js";

describe("slice-patches workshop helper", () => {
  it("encodes base image to 1344x672 WebP and diff-crops a transparent PNG patch ignoring sub-threshold jitter (Review Focus #4)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "desk-slice-"));
    const W = 120;
    const H = 80;
    const baseBuf = Buffer.alloc(W * H * 4);
    const poseBuf = Buffer.alloc(W * H * 4);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        baseBuf[i] = 40; baseBuf[i + 1] = 60; baseBuf[i + 2] = 80; baseBuf[i + 3] = 255;
        // Inject +-3 LSB noise across the entire frame to simulate AI render jitter
        const jitter = (x + y) % 2 === 0 ? 3 : -3;
        poseBuf[i] = 40 + jitter; poseBuf[i + 1] = 60; poseBuf[i + 2] = 80; poseBuf[i + 3] = 255;
        // Real motion region: (30..44, 20..29)
        if (x >= 30 && x < 45 && y >= 20 && y < 30) {
          poseBuf[i] = 220; poseBuf[i + 1] = 140; poseBuf[i + 2] = 90; poseBuf[i + 3] = 255;
        }
      }
    }

    const basePath = path.join(dir, "base.png");
    const posePath = path.join(dir, "pose.png");
    await sharp(baseBuf, { raw: { width: W, height: H, channels: 4 } }).png().toFile(basePath);
    await sharp(poseBuf, { raw: { width: W, height: H, channels: 4 } }).png().toFile(posePath);

    const webpPath = path.join(dir, "studio.webp");
    const encoded = await encodeBaseStudio(basePath, webpPath, 1344, 672);
    expect(encoded.width).toBe(1344);
    expect(encoded.height).toBe(672);
    expect(encoded.bytes).toBeGreaterThan(0);

    const patchPath = path.join(dir, "patch.png");
    const sliced = await diffCropPatch(basePath, posePath, patchPath, { threshold: 16, padding: 2 });
    expect(sliced.rect).toEqual({ x: 28, y: 18, width: 19, height: 14 });
    expect(sliced.changedPixels).toBe(150);

    const meta = await sharp(patchPath).metadata();
    expect(meta.width).toBe(19);
    expect(meta.height).toBe(14);
    expect(meta.channels).toBe(4);
  });

  it("respects roi bounds to ignore changes outside the region of interest (Review Focus #4)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "desk-slice-roi-"));
    const W = 100;
    const H = 80;
    const baseBuf = Buffer.alloc(W * H * 4);
    const poseBuf = Buffer.alloc(W * H * 4);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        baseBuf[i] = 50; baseBuf[i + 1] = 50; baseBuf[i + 2] = 50; baseBuf[i + 3] = 255;
        poseBuf[i] = 50; poseBuf[i + 1] = 50; poseBuf[i + 2] = 50; poseBuf[i + 3] = 255;
        // Spurious change outside ROI
        if (x >= 2 && x < 8 && y >= 2 && y < 8) {
          poseBuf[i] = 240; poseBuf[i + 1] = 240; poseBuf[i + 2] = 240;
        }
        // Desired change inside ROI
        if (x >= 50 && x < 60 && y >= 40 && y < 48) {
          poseBuf[i] = 200; poseBuf[i + 1] = 100; poseBuf[i + 2] = 50;
        }
      }
    }

    const basePath = path.join(dir, "base.png");
    const posePath = path.join(dir, "pose.png");
    await sharp(baseBuf, { raw: { width: W, height: H, channels: 4 } }).png().toFile(basePath);
    await sharp(poseBuf, { raw: { width: W, height: H, channels: 4 } }).png().toFile(posePath);

    const sliced = await diffCropPatch(basePath, posePath, path.join(dir, "roi.png"), {
      threshold: 16,
      padding: 1,
      roi: { x: 40, y: 30, width: 30, height: 30 },
    });
    expect(sliced.rect).toEqual({ x: 49, y: 39, width: 12, height: 10 });
    expect(sliced.changedPixels).toBe(80);
  });

  it("throws a clear error when pose frame has zero pixels exceeding diff threshold (Review Focus #4)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "desk-slice-empty-"));
    const basePath = path.join(dir, "base.png");
    await sharp({ create: { width: 40, height: 40, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 1 } } })
      .png()
      .toFile(basePath);

    await expect(
      diffCropPatch(basePath, basePath, path.join(dir, "empty.png"), { threshold: 16 })
    ).rejects.toThrow(/no differing pixels/i);
  });
});
