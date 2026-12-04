import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { Rect } from "../src/types.js";

export interface SlicePatchOptions {
  threshold?: number;
  padding?: number;
  roi?: Rect;
  crop?: Rect;
}

export interface SlicedPatchResult {
  rect: Rect;
  pngPath: string;
  changedPixels: number;
}

export interface PoseSliceInput {
  poseImagePath: string;
  outputPngPath: string;
}

export interface SlicedPatchGroupResult {
  rect: Rect;
  patches: SlicedPatchResult[];
}

interface ComputedDiff {
  width: number;
  height: number;
  poseData: Buffer;
  mask: Uint8Array;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  changedPixels: number;
}

export async function encodeBaseStudio(
  inputPath: string,
  outputWebpPath: string,
  width = 1344,
  height = 672
): Promise<{ width: number; height: number; bytes: number }> {
  await mkdir(path.dirname(outputWebpPath), { recursive: true });
  const info = await sharp(inputPath)
    .resize(width, height, { fit: "fill" })
    .webp({ quality: 82 })
    .toFile(outputWebpPath);

  return {
    width: info.width,
    height: info.height,
    bytes: info.size,
  };
}

async function computePoseDiff(
  base: { data: Buffer; width: number; height: number },
  baseImagePath: string,
  poseImagePath: string,
  threshold: number,
  roi?: Rect
): Promise<ComputedDiff> {
  const pose = await sharp(poseImagePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height } = base;
  if (width !== pose.info.width || height !== pose.info.height) {
    throw new Error(
      `Image dimensions mismatch: base is ${width}x${height}, pose is ${pose.info.width}x${pose.info.height}`
    );
  }

  const startX = roi ? Math.max(0, Math.floor(roi.x)) : 0;
  const startY = roi ? Math.max(0, Math.floor(roi.y)) : 0;
  const endX = roi ? Math.min(width, Math.ceil(roi.x + roi.width)) : width;
  const endY = roi ? Math.min(height, Math.ceil(roi.y + roi.height)) : height;

  const mask = new Uint8Array(width * height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let changedPixels = 0;

  for (let y = startY; y < endY; y++) {
    for (let x = startX; x < endX; x++) {
      const idx = (y * width + x) * 4;
      const dr = Math.abs(pose.data[idx] - base.data[idx]);
      const dg = Math.abs(pose.data[idx + 1] - base.data[idx + 1]);
      const db = Math.abs(pose.data[idx + 2] - base.data[idx + 2]);
      const maxDiff = Math.max(dr, dg, db);

      if (maxDiff >= threshold) {
        mask[y * width + x] = 1;
        changedPixels++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (changedPixels === 0) {
    throw new Error(
      `No differing pixels found above threshold ${threshold} between ${baseImagePath} and ${poseImagePath}`
    );
  }

  return {
    width,
    height,
    poseData: pose.data,
    mask,
    minX,
    minY,
    maxX,
    maxY,
    changedPixels,
  };
}

function validateCropRect(crop: Rect, width: number, height: number): Rect {
  const x = Math.floor(crop.x);
  const y = Math.floor(crop.y);
  const w = Math.floor(crop.width);
  const h = Math.floor(crop.height);
  if (w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > width || y + h > height) {
    throw new Error(
      `Invalid crop rect (${x},${y},${w},${h}) for image dimensions ${width}x${height}`
    );
  }
  return { x, y, width: w, height: h };
}

async function writeCroppedPatch(
  diff: ComputedDiff,
  rect: Rect,
  outputPngPath: string
): Promise<SlicedPatchResult> {
  const { width, poseData, mask, changedPixels } = diff;
  const outBuf = Buffer.alloc(rect.width * rect.height * 4);

  for (let cy = 0; cy < rect.height; cy++) {
    const sy = rect.y + cy;
    for (let cx = 0; cx < rect.width; cx++) {
      const sx = rect.x + cx;
      const dstIdx = (cy * rect.width + cx) * 4;
      if (mask[sy * width + sx] === 1) {
        const srcIdx = (sy * width + sx) * 4;
        outBuf[dstIdx] = poseData[srcIdx];
        outBuf[dstIdx + 1] = poseData[srcIdx + 1];
        outBuf[dstIdx + 2] = poseData[srcIdx + 2];
        outBuf[dstIdx + 3] = 255;
      } else {
        outBuf[dstIdx] = 0;
        outBuf[dstIdx + 1] = 0;
        outBuf[dstIdx + 2] = 0;
        outBuf[dstIdx + 3] = 0;
      }
    }
  }

  await mkdir(path.dirname(outputPngPath), { recursive: true });
  await sharp(outBuf, {
    raw: { width: rect.width, height: rect.height, channels: 4 },
  })
    .png({ compressionLevel: 9 })
    .toFile(outputPngPath);

  return { rect, pngPath: outputPngPath, changedPixels };
}

export async function diffCropPatch(
  baseImagePath: string,
  poseImagePath: string,
  outputPngPath: string,
  options: SlicePatchOptions = {}
): Promise<SlicedPatchResult> {
  const threshold = options.threshold ?? 18;
  const padding = options.padding ?? 2;

  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new Error(`Invalid diff threshold: ${threshold}`);
  }
  if (!Number.isFinite(padding) || padding < 0) {
    throw new Error(`Invalid padding: ${padding}`);
  }

  const baseRaw = await sharp(baseImagePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const diff = await computePoseDiff(
    { data: baseRaw.data, width: baseRaw.info.width, height: baseRaw.info.height },
    baseImagePath,
    poseImagePath,
    threshold,
    options.roi
  );

  const rect = options.crop
    ? validateCropRect(options.crop, diff.width, diff.height)
    : (() => {
        const pad = Math.floor(padding);
        const cropX = Math.max(0, diff.minX - pad);
        const cropY = Math.max(0, diff.minY - pad);
        const cropRight = Math.min(diff.width, diff.maxX + 1 + pad);
        const cropBottom = Math.min(diff.height, diff.maxY + 1 + pad);
        return {
          x: cropX,
          y: cropY,
          width: cropRight - cropX,
          height: cropBottom - cropY,
        };
      })();

  return writeCroppedPatch(diff, rect, outputPngPath);
}

export async function diffCropPatchGroup(
  baseImagePath: string,
  poses: PoseSliceInput[],
  options: Omit<SlicePatchOptions, "crop"> = {}
): Promise<SlicedPatchGroupResult> {
  if (poses.length === 0) {
    throw new Error("diffCropPatchGroup requires at least one pose");
  }

  const threshold = options.threshold ?? 18;
  const padding = options.padding ?? 2;
  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new Error(`Invalid diff threshold: ${threshold}`);
  }
  if (!Number.isFinite(padding) || padding < 0) {
    throw new Error(`Invalid padding: ${padding}`);
  }

  const baseRaw = await sharp(baseImagePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const base = { data: baseRaw.data, width: baseRaw.info.width, height: baseRaw.info.height };

  const diffs = await Promise.all(
    poses.map((p) => computePoseDiff(base, baseImagePath, p.poseImagePath, threshold, options.roi))
  );

  const minX = Math.min(...diffs.map((d) => d.minX));
  const minY = Math.min(...diffs.map((d) => d.minY));
  const maxX = Math.max(...diffs.map((d) => d.maxX));
  const maxY = Math.max(...diffs.map((d) => d.maxY));

  const pad = Math.floor(padding);
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropRight = Math.min(base.width, maxX + 1 + pad);
  const cropBottom = Math.min(base.height, maxY + 1 + pad);
  const sharedRect: Rect = {
    x: cropX,
    y: cropY,
    width: cropRight - cropX,
    height: cropBottom - cropY,
  };

  const patches = await Promise.all(
    diffs.map((diff, i) => writeCroppedPatch(diff, sharedRect, poses[i].outputPngPath))
  );

  return { rect: sharedRect, patches };
}

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--") && i + 1 < argv.length) {
      args[token.slice(2)] = argv[++i];
    }
  }
  return args;
}

function parseRectFlag(flagName: string, raw: string): Rect {
  const parts = raw.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid --${flagName} value "${raw}": expected x,y,w,h`);
  }
  const [x, y, width, height] = parts;
  return { x, y, width, height };
}

async function runCli(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args["encode-base"] && args.out) {
    const width = args.width ? Number(args.width) : 1344;
    const height = args.height ? Number(args.height) : 672;
    const res = await encodeBaseStudio(args["encode-base"], args.out, width, height);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (args.base && args.poses && args.outs) {
    const poseList = args.poses.split(",").map((s) => s.trim()).filter(Boolean);
    const outList = args.outs.split(",").map((s) => s.trim()).filter(Boolean);
    if (poseList.length === 0 || poseList.length !== outList.length) {
      throw new Error("--poses and --outs must have the same number of comma-separated paths");
    }
    const result = await diffCropPatchGroup(
      args.base,
      poseList.map((poseImagePath, i) => ({ poseImagePath, outputPngPath: outList[i] })),
      {
        threshold: args.threshold !== undefined ? Number(args.threshold) : undefined,
        padding: args.padding !== undefined ? Number(args.padding) : undefined,
        roi: args.roi ? parseRectFlag("roi", args.roi) : undefined,
      }
    );
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (!args.base || !args.pose || !args.out) {
    console.error(
      "Usage:\n" +
        "  npm run slice-patches -- --base <base.png> --pose <pose.png> --out <patch.png> [--threshold 18] [--padding 2] [--roi x,y,w,h] [--crop x,y,w,h]\n" +
        "  npm run slice-patches -- --base <base.png> --poses <p0.png,p1.png,...> --outs <o0.png,o1.png,...> [--threshold 18] [--padding 2] [--roi x,y,w,h]\n" +
        "  npm run slice-patches -- --encode-base <raw.png> --out <studio.webp> [--width 1344] [--height 672]"
    );
    process.exit(1);
  }

  const options: SlicePatchOptions = {
    threshold: args.threshold !== undefined ? Number(args.threshold) : undefined,
    padding: args.padding !== undefined ? Number(args.padding) : undefined,
    roi: args.roi ? parseRectFlag("roi", args.roi) : undefined,
    crop: args.crop ? parseRectFlag("crop", args.crop) : undefined,
  };
  const result = await diffCropPatch(args.base, args.pose, args.out, options);
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await runCli();
}
