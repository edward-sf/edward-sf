import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

export interface QaRegion {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The 7 critical visual QA regions corresponding to Edward's review checklist,
 * plus the sleeping cat region on the armchair.
 */
export const CRITICAL_QA_REGIONS: readonly QaRegion[] = [
  { label: "1-chin-jamb", x: 525, y: 175, width: 145, height: 145 },
  { label: "2-sitting-cat", x: 265, y: 245, width: 155, height: 180 },
  { label: "3-left-plant-sill", x: 0, y: 240, width: 225, height: 210 },
  { label: "4-sneaker-desk-leg", x: 600, y: 560, width: 165, height: 112 },
  { label: "5-hanging-vine", x: 1185, y: 120, width: 159, height: 175 },
  { label: "6-armchair-leg-rug", x: 960, y: 530, width: 350, height: 142 },
  { label: "7-mullion-hair-edge", x: 200, y: 125, width: 445, height: 165 },
  { label: "8-sleeping-cat", x: 1015, y: 340, width: 215, height: 145 },
];

/**
 * Generates a single zoomed visual QA contact sheet (2x zoom, labeled panels)
 * covering all critical inspection regions for an image.
 */
export async function renderQaSheet(
  inputPath: string,
  outputPath: string,
  regions: readonly QaRegion[] = CRITICAL_QA_REGIONS,
  zoom = 2
): Promise<string> {
  const srcBuf = await readFile(inputPath);
  const meta = await sharp(srcBuf).metadata();
  const srcW = meta.width ?? 1344;
  const srcH = meta.height ?? 672;

  const cols = 2;
  const pad = 16;
  const labelH = 26;

  // Render each zoomed crop
  const crops: Array<{ label: string; buf: Buffer; w: number; h: number }> = [];
  for (const r of regions) {
    const left = Math.max(0, Math.min(srcW - 1, r.x));
    const top = Math.max(0, Math.min(srcH - 1, r.y));
    const width = Math.min(r.width, srcW - left);
    const height = Math.min(r.height, srcH - top);
    const outW = width * zoom;
    const outH = height * zoom;
    const buf = await sharp(srcBuf)
      .extract({ left, top, width, height })
      .resize(outW, outH, { kernel: sharp.kernel.nearest })
      .png()
      .toBuffer();
    crops.push({ label: r.label, buf, w: outW, h: outH });
  }

  const colW = Math.max(...crops.map((c) => c.w));
  const rows = Math.ceil(crops.length / cols);
  const rowHeights: number[] = [];
  for (let row = 0; row < rows; row++) {
    let maxH = 0;
    for (let col = 0; col < cols; col++) {
      const item = crops[row * cols + col];
      if (item) maxH = Math.max(maxH, item.h);
    }
    rowHeights.push(maxH);
  }

  const totalW = pad + cols * (colW + pad);
  const totalH = pad + rowHeights.reduce((acc, h) => acc + h + labelH + pad, 0);

  const composites: sharp.OverlayOptions[] = [];
  const labelSvgParts: string[] = [];

  let curY = pad;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const item = crops[row * cols + col];
      if (!item) continue;
      const x = pad + col * (colW + pad);
      const y = curY;
      labelSvgParts.push(
        `<rect x="${x}" y="${y}" width="${item.w}" height="${labelH}" fill="#1a1a22"/>` +
          `<text x="${x + 8}" y="${y + 18}" fill="#f5e6c8" font-family="monospace" font-size="14" font-weight="bold">${item.label}</text>` +
          `<rect x="${x}" y="${y + labelH}" width="${item.w}" height="${item.h}" fill="none" stroke="#ff5555" stroke-width="1"/>`
      );
      composites.push({ input: item.buf, left: x, top: y + labelH });
    }
    curY += rowHeights[row] + labelH + pad;
  }

  const labelOverlay = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}">${labelSvgParts.join("")}</svg>`
  );

  await mkdir(path.dirname(outputPath), { recursive: true });
  await sharp({
    create: {
      width: totalW,
      height: totalH,
      channels: 4,
      background: { r: 24, g: 24, b: 30, alpha: 1 },
    },
  })
    .composite([...composites, { input: labelOverlay, left: 0, top: 0 }])
    .png({ compressionLevel: 9 })
    .toFile(outputPath);

  return outputPath;
}

export interface EdgeAlignmentReport {
  /** Normalized Sobel edge correlation in [0..1]; >0.70 means strong lock, <0.55 means drift. */
  overallEdgeCorrelation: number;
  /** Per-region edge correlation so we catch localized drift (e.g. face, jamb, desk leg). */
  regionCorrelations: Record<string, number>;
}

function sobelMagnitude(gray: Uint8Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      const gx =
        -gray[p - width - 1] +
        gray[p - width + 1] -
        2 * gray[p - 1] +
        2 * gray[p + 1] -
        gray[p + width - 1] +
        gray[p + width + 1];
      const gy =
        -gray[p - width - 1] -
        2 * gray[p - width] -
        gray[p - width + 1] +
        gray[p + width - 1] +
        2 * gray[p + width] +
        gray[p + width + 1];
      out[p] = Math.hypot(gx, gy);
    }
  }
  return out;
}

function normalizedCorrelation(
  a: Float32Array,
  b: Float32Array,
  width: number,
  rect: { x: number; y: number; width: number; height: number }
): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const p = y * width + x;
      dot += a[p] * b[p];
      normA += a[p] * a[p];
      normB += b[p] * b[p];
    }
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / Math.sqrt(normA * normB);
}

/**
 * Compares structural Sobel edge maps between a locked reference image and a relit render.
 * Edge correlation is invariant to global lighting/color shifts while sensitive to pixel drift.
 */
export async function checkStructuralAlignment(
  referencePath: string,
  candidatePath: string,
  regions: readonly QaRegion[] = CRITICAL_QA_REGIONS
): Promise<EdgeAlignmentReport> {
  const [refImg, candImg] = await Promise.all([
    sharp(await readFile(referencePath)).greyscale().raw().toBuffer({ resolveWithObject: true }),
    sharp(await readFile(candidatePath)).greyscale().raw().toBuffer({ resolveWithObject: true }),
  ]);

  if (
    refImg.info.width !== candImg.info.width ||
    refImg.info.height !== candImg.info.height
  ) {
    throw new Error(
      `Dimension mismatch: reference ${refImg.info.width}x${refImg.info.height} vs candidate ${candImg.info.width}x${candImg.info.height}`
    );
  }

  const width = refImg.info.width;
  const height = refImg.info.height;
  const edgeA = sobelMagnitude(refImg.data, width, height);
  const edgeB = sobelMagnitude(candImg.data, width, height);

  const overallEdgeCorrelation = normalizedCorrelation(edgeA, edgeB, width, {
    x: 1,
    y: 1,
    width: width - 2,
    height: height - 2,
  });

  const regionCorrelations: Record<string, number> = {};
  for (const r of regions) {
    const rx = Math.max(1, r.x);
    const ry = Math.max(1, r.y);
    const rw = Math.min(r.width, width - 1 - rx);
    const rh = Math.min(r.height, height - 1 - ry);
    regionCorrelations[r.label] = normalizedCorrelation(edgeA, edgeB, width, {
      x: rx,
      y: ry,
      width: rw,
      height: rh,
    });
  }

  return { overallEdgeCorrelation, regionCorrelations };
}
