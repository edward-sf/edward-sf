import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

export type ChromaColor = "green" | "magenta";

export interface ChromaKeyOptions {
  color: ChromaColor;
  /** Minimum dominance score (0..255) where pixels start becoming transparent. */
  lowThreshold?: number;
  /** Dominance score (0..255) at or above which pixels become fully transparent. */
  highThreshold?: number;
  /** Despill strength (0..1) applied to remaining edge/semi-transparent pixels. */
  despillStrength?: number;
  /** Optional bounding box outside which keying is NOT applied (useful for window glass). */
  roi?: { x: number; y: number; width: number; height: number };
  /** Keep only pixels reachable by flood-fill from edges or seed points (prevents keying interior details). */
  floodFillFromBorder?: boolean;
  /** Optional manual seed points for flood-fill (e.g. centers of the 9 window panes). */
  seeds?: ReadonlyArray<{ x: number; y: number }>;
  /** Soft edge feather dilation radius (in pixels) for despill around keyed boundary. */
  despillRadius?: number;
}

export interface ChromaKeyResult {
  width: number;
  height: number;
  keyedPixels: number;
  rgbaBuffer: Buffer;
  maskBuffer: Buffer;
}

/**
 * Computes how strongly an RGB pixel matches a chroma-key screen color.
 * Returns a dominance value in [0..255]:
 * - green:   G - max(R, B)
 * - magenta: min(R, B) - G
 */
export function chromaDominance(r: number, g: number, b: number, color: ChromaColor): number {
  if (color === "green") {
    return Math.max(0, g - Math.max(r, b));
  }
  return Math.max(0, Math.min(r, b) - g);
}

/**
 * Removes green or magenta color spill from edge pixels without tinting neutral tones.
 */
export function despillPixel(
  r: number,
  g: number,
  b: number,
  color: ChromaColor,
  strength: number
): [number, number, number] {
  if (strength <= 0) return [r, g, b];
  if (color === "green") {
    const limit = Math.max(r, b);
    if (g > limit) {
      const nextG = Math.round(g - (g - limit) * strength);
      return [r, Math.max(0, Math.min(255, nextG)), b];
    }
    return [r, g, b];
  }
  // Magenta spill: both R and B exceed G together
  const avgRB = (r + b) * 0.5;
  if (r > g && b > g) {
    const excess = Math.min(r, b) - g;
    const reduction = excess * strength;
    const nextR = Math.round(r - reduction * (r >= avgRB ? 1 : 0.85));
    const nextB = Math.round(b - reduction * (b >= avgRB ? 1 : 0.85));
    return [
      Math.max(0, Math.min(255, nextR)),
      g,
      Math.max(0, Math.min(255, nextB)),
    ];
  }
  return [r, g, b];
}

export async function chromaKeyBuffer(
  inputBuffer: Buffer,
  options: ChromaKeyOptions
): Promise<ChromaKeyResult> {
  const { data, info } = await sharp(inputBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const total = width * height;
  const low = options.lowThreshold ?? (options.color === "green" ? 36 : 38);
  const high = options.highThreshold ?? (options.color === "green" ? 96 : 102);
  const despillStrength = options.despillStrength ?? 1.0;
  const despillRadius = options.despillRadius ?? 2;
  const roi = options.roi;

  const inRoi = (x: number, y: number): boolean => {
    if (!roi) return true;
    return x >= roi.x && x < roi.x + roi.width && y >= roi.y && y < roi.y + roi.height;
  };

  // Precompute dominance map
  const dom = new Uint8Array(total);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (!inRoi(x, y)) continue;
      const idx = p * 4;
      dom[p] = chromaDominance(data[idx], data[idx + 1], data[idx + 2], options.color);
    }
  }

  // Optional connectivity mask (flood fill from border or explicit seeds)
  let eligible: Uint8Array | null = null;
  if (options.floodFillFromBorder || (options.seeds && options.seeds.length > 0)) {
    eligible = new Uint8Array(total);
    const queue = new Int32Array(total);
    let qHead = 0;
    let qTail = 0;

    const tryEnqueue = (x: number, y: number) => {
      if (x < 0 || x >= width || y < 0 || y >= height) return;
      const p = y * width + x;
      if (eligible![p] !== 0) return;
      if (dom[p] >= low) {
        eligible![p] = 1;
        queue[qTail++] = p;
      }
    };

    if (options.floodFillFromBorder) {
      for (let x = 0; x < width; x++) {
        tryEnqueue(x, 0);
        tryEnqueue(x, height - 1);
      }
      for (let y = 0; y < height; y++) {
        tryEnqueue(0, y);
        tryEnqueue(width - 1, y);
      }
    }

    if (options.seeds) {
      for (const seed of options.seeds) {
        // Search a tiny 5x5 neighborhood around seed in case seed lands on an edge
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            tryEnqueue(Math.round(seed.x) + dx, Math.round(seed.y) + dy);
          }
        }
      }
    }

    while (qHead < qTail) {
      const p = queue[qHead++];
      const x = p % width;
      const y = (p - x) / width;
      tryEnqueue(x - 1, y);
      tryEnqueue(x + 1, y);
      tryEnqueue(x, y - 1);
      tryEnqueue(x, y + 1);
    }
  }

  const out = Buffer.from(data);
  const mask = Buffer.alloc(total); // 255 = keyed (transparent), 0 = kept (opaque)
  let keyedPixels = 0;

  for (let p = 0; p < total; p++) {
    const isEligible = eligible ? eligible[p] === 1 : true;
    const d = dom[p];
    const idx = p * 4;
    if (isEligible && d >= low) {
      const t = high > low ? Math.min(1, (d - low) / (high - low)) : 1;
      const keepAlpha = Math.round(out[idx + 3] * (1 - t));
      out[idx + 3] = keepAlpha;
      mask[p] = Math.round(255 * t);
      if (t >= 0.5) keyedPixels++;

      if (keepAlpha === 0) {
        out[idx] = 0;
        out[idx + 1] = 0;
        out[idx + 2] = 0;
      } else {
        const [nr, ng, nb] = despillPixel(
          out[idx],
          out[idx + 1],
          out[idx + 2],
          options.color,
          despillStrength
        );
        out[idx] = nr;
        out[idx + 1] = ng;
        out[idx + 2] = nb;
      }
    }
  }

  // Dilate boundary ring by despillRadius pixels and despill surviving edge pixels
  if (despillStrength > 0 && despillRadius > 0) {
    const nearKeyed = new Uint8Array(total);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        if (mask[p] === 0) continue;
        for (let dy = -despillRadius; dy <= despillRadius; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -despillRadius; dx <= despillRadius; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            nearKeyed[ny * width + nx] = 1;
          }
        }
      }
    }

    for (let p = 0; p < total; p++) {
      if (nearKeyed[p] === 0) continue;
      const idx = p * 4;
      if (out[idx + 3] === 0) continue;
      const [nr, ng, nb] = despillPixel(
        out[idx],
        out[idx + 1],
        out[idx + 2],
        options.color,
        despillStrength
      );
      out[idx] = nr;
      out[idx + 1] = ng;
      out[idx + 2] = nb;
    }
  }

  const rgbaBuffer = await sharp(out, {
    raw: { width, height, channels: 4 },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();

  const maskBuffer = await sharp(mask, {
    raw: { width, height, channels: 1 },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();

  return { width, height, keyedPixels, rgbaBuffer, maskBuffer };
}

export async function chromaKeyFile(
  inputPath: string,
  outputRgbaPath: string,
  options: ChromaKeyOptions & { outputMaskPath?: string }
): Promise<ChromaKeyResult> {
  const inputBuffer = await readFile(inputPath);
  const res = await chromaKeyBuffer(inputBuffer, options);
  await mkdir(path.dirname(outputRgbaPath), { recursive: true });
  await writeFile(outputRgbaPath, res.rgbaBuffer);
  if (options.outputMaskPath) {
    await mkdir(path.dirname(options.outputMaskPath), { recursive: true });
    await writeFile(options.outputMaskPath, res.maskBuffer);
  }
  return res;
}
