import { describe, it, expect } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { diffCropPatch, diffCropPatchGroup, encodeBaseStudio } from "../scripts/slice-patches.js";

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

  it("supports explicit shared crop rect and multi-pose union cropping so pose groups share identical dimensions", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "desk-slice-group-"));
    const W = 100;
    const H = 80;
    const baseBuf = Buffer.alloc(W * H * 4);
    const pose1Buf = Buffer.alloc(W * H * 4);
    const pose2Buf = Buffer.alloc(W * H * 4);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        baseBuf[i] = 40; baseBuf[i + 1] = 40; baseBuf[i + 2] = 40; baseBuf[i + 3] = 255;
        pose1Buf[i] = 40; pose1Buf[i + 1] = 40; pose1Buf[i + 2] = 40; pose1Buf[i + 3] = 255;
        pose2Buf[i] = 40; pose2Buf[i + 1] = 40; pose2Buf[i + 2] = 40; pose2Buf[i + 3] = 255;
        if (x >= 20 && x < 30 && y >= 20 && y < 30) {
          pose1Buf[i] = 200; pose1Buf[i + 1] = 80; pose1Buf[i + 2] = 80;
        }
        if (x >= 25 && x < 40 && y >= 22 && y < 35) {
          pose2Buf[i] = 80; pose2Buf[i + 1] = 200; pose2Buf[i + 2] = 80;
        }
      }
    }

    const basePath = path.join(dir, "base.png");
    const pose1Path = path.join(dir, "pose1.png");
    const pose2Path = path.join(dir, "pose2.png");
    await sharp(baseBuf, { raw: { width: W, height: H, channels: 4 } }).png().toFile(basePath);
    await sharp(pose1Buf, { raw: { width: W, height: H, channels: 4 } }).png().toFile(pose1Path);
    await sharp(pose2Buf, { raw: { width: W, height: H, channels: 4 } }).png().toFile(pose2Path);

    const out1 = path.join(dir, "fingers-0.png");
    const out2 = path.join(dir, "fingers-1.png");
    const group = await diffCropPatchGroup(
      basePath,
      [
        { poseImagePath: pose1Path, outputPngPath: out1 },
        { poseImagePath: pose2Path, outputPngPath: out2 },
      ],
      { threshold: 16, padding: 2 }
    );

    // Union of (20..29, 20..29) and (25..39, 22..34) with padding 2 -> (18..41, 18..36) => w=24, h=19
    expect(group.rect).toEqual({ x: 18, y: 18, width: 24, height: 19 });
    expect(group.patches).toHaveLength(2);
    const meta1 = await sharp(out1).metadata();
    const meta2 = await sharp(out2).metadata();
    expect({ width: meta1.width, height: meta1.height }).toEqual({ width: 24, height: 19 });
    expect({ width: meta2.width, height: meta2.height }).toEqual({ width: 24, height: 19 });

    // Explicit crop option forces exact rect on single-pose call
    const explicitOut = path.join(dir, "explicit.png");
    const explicit = await diffCropPatch(basePath, pose1Path, explicitOut, {
      threshold: 16,
      crop: { x: 15, y: 15, width: 30, height: 25 },
    });
    expect(explicit.rect).toEqual({ x: 15, y: 15, width: 30, height: 25 });
    const explicitMeta = await sharp(explicitOut).metadata();
    expect({ width: explicitMeta.width, height: explicitMeta.height }).toEqual({ width: 30, height: 25 });
  });
});
