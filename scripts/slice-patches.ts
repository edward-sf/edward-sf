import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { Rect } from "../src/types.js";

export interface SlicePatchOptions {
  threshold?: number;
  padding?: number;
  roi?: Rect;
}

export interface SlicedPatchResult {
  rect: Rect;
  pngPath: string;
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

  const [base, pose] = await Promise.all([
    sharp(baseImagePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(poseImagePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
  ]);

  const width = base.info.width;
  const height = base.info.height;
  if (width !== pose.info.width || height !== pose.info.height) {
    throw new Error(
      `Image dimensions mismatch: base is ${width}x${height}, pose is ${pose.info.width}x${pose.info.height}`
    );
  }

  const roi = options.roi;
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

  const pad = Math.floor(padding);
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropRight = Math.min(width, maxX + 1 + pad);
  const cropBottom = Math.min(height, maxY + 1 + pad);
  const cropWidth = cropRight - cropX;
  const cropHeight = cropBottom - cropY;

  const outBuf = Buffer.alloc(cropWidth * cropHeight * 4);
  for (let cy = 0; cy < cropHeight; cy++) {
    const sy = cropY + cy;
    for (let cx = 0; cx < cropWidth; cx++) {
      const sx = cropX + cx;
      const dstIdx = (cy * cropWidth + cx) * 4;
      if (mask[sy * width + sx] === 1) {
        const srcIdx = (sy * width + sx) * 4;
        outBuf[dstIdx] = pose.data[srcIdx];
        outBuf[dstIdx + 1] = pose.data[srcIdx + 1];
        outBuf[dstIdx + 2] = pose.data[srcIdx + 2];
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
    raw: { width: cropWidth, height: cropHeight, channels: 4 },
  })
    .png({ compressionLevel: 9 })
    .toFile(outputPngPath);

  return {
    rect: { x: cropX, y: cropY, width: cropWidth, height: cropHeight },
    pngPath: outputPngPath,
    changedPixels,
  };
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

function parseRoi(raw: string): Rect {
  const parts = raw.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid --roi value "${raw}": expected x,y,w,h`);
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

  if (!args.base || !args.pose || !args.out) {
    console.error(
      "Usage:\n" +
        "  npm run slice-patches -- --base <base.png> --pose <pose.png> --out <patch.png> [--threshold 18] [--padding 2] [--roi x,y,w,h]\n" +
        "  npm run slice-patches -- --encode-base <raw.png> --out <studio.webp> [--width 1344] [--height 672]"
    );
    process.exit(1);
  }

  const options: SlicePatchOptions = {
    threshold: args.threshold !== undefined ? Number(args.threshold) : undefined,
    padding: args.padding !== undefined ? Number(args.padding) : undefined,
    roi: args.roi ? parseRoi(args.roi) : undefined,
  };
  const result = await diffCropPatch(args.base, args.pose, args.out, options);
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await runCli();
}
