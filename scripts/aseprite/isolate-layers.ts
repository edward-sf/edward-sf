import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { BLUEPRINT } from "./generate-blueprint.js";
import { isPointInPolygons, type Polygon } from "../aseprite-manifest.js";
import { extractBaseline } from "../extract-baseline.js";

const W = 1344;
const H = 672;
const GLASS_SCALE = 0.7576099210822999;

// Pure 9 glass panes in 1774x887 space (matches v5/day.png exact 3x3 panes, behind plant, cat, and programmer)
const PURE_9_PANES_SVG_1774 = [
  "M63 207V180Q66 150 96 122Q160 66 286 42V207Z",
  "M299 207V40Q425 22 548 44V207Z",
  "M562 207V48Q676 76 728 132Q754 162 754 195V207Z",
  "M63 220H286V418H63Z",
  "M299 220H548V418H299Z",
  "M562 220H754V418H562Z",
  "M63 431H286V476H63Z",
  "M299 431H548V476H299Z",
  "M562 431H754V476H562Z",
].join(" ");

export const STATIONARY_KEYBOARD_POLYGONS: Polygon[] = [
  [
    { x: 716, y: 386 },
    { x: 760, y: 386 },
    { x: 786, y: 428 },
    { x: 690, y: 428 },
    { x: 690, y: 420 },
    { x: 726, y: 420 },
  ],
];

function getPx(buf: Buffer, x: number, y: number, channels = 4): [number, number, number, number] {
  const cx = Math.max(0, Math.min(W - 1, Math.round(x)));
  const cy = Math.max(0, Math.min(H - 1, Math.round(y)));
  const i = (cy * W + cx) * channels;
  return [buf[i], buf[i + 1], buf[i + 2], channels === 4 ? buf[i + 3] : 255];
}

function setPx(buf: Buffer, x: number, y: number, r: number, g: number, b: number, a = 255): void {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 4;
  buf[i] = Math.max(0, Math.min(255, Math.round(r)));
  buf[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
  buf[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
  buf[i + 3] = Math.max(0, Math.min(255, Math.round(a)));
}

function bilinearSampleRGBA(
  buf: Buffer,
  fx: number,
  fy: number
): [number, number, number, number] {
  const x0 = Math.max(0, Math.min(W - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(H - 1, Math.floor(fy)));
  const x1 = Math.min(W - 1, x0 + 1);
  const y1 = Math.min(H - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const v00 = buf[(y0 * W + x0) * 4 + c];
    const v10 = buf[(y0 * W + x1) * 4 + c];
    const v01 = buf[(y1 * W + x0) * 4 + c];
    const v11 = buf[(y1 * W + x1) * 4 + c];
    const v0 = v00 * (1 - tx) + v10 * tx;
    const v1 = v01 * (1 - tx) + v11 * tx;
    out[c] = Math.round(v0 * (1 - ty) + v1 * ty);
  }
  return out;
}

async function saveRgba(buf: Buffer, outPath: string): Promise<void> {
  await mkdir(path.dirname(outPath), { recursive: true });
  await sharp(buf, { raw: { width: W, height: H, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toFile(outPath);
}

async function loadRgba(filePath: string): Promise<Buffer> {
  return sharp(filePath).resize(W, H, { fit: "fill" }).ensureAlpha().raw().toBuffer();
}

async function rasterizeMask(svgInner: string): Promise<Uint8Array> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${svgInner}</svg>`;
  const raw = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    mask[i] = raw[i * 4 + 3];
  }
  return mask;
}

function morphDilate(
  src: Uint8Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number
): Uint8Array {
  const out = new Uint8Array(W * H);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let any = 0;
      for (let dy = -radius; dy <= radius && !any; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && nx < W && ny >= 0 && ny < H && src[ny * W + nx]) {
            any = 1;
            break;
          }
        }
      }
      out[y * W + x] = any;
    }
  }
  return out;
}

function morphClose(
  src: Uint8Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number
): Uint8Array {
  const tmp = morphDilate(src, x0, y0, x1, y1, radius);
  const out = new Uint8Array(W * H);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let all = 1;
      for (let dy = -radius; dy <= radius && all; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H || !tmp[ny * W + nx]) {
            all = 0;
            break;
          }
        }
      }
      out[y * W + x] = all;
    }
  }
  return out;
}

function warpSittingCatTail(restRgba: Buffer, shiftPx: number): Buffer {
  const out = Buffer.from(restRgba);
  for (let y = 354; y <= 416; y++) {
    for (let x = 326; x <= 390; x++) {
      const wx = Math.max(0, Math.min(1, (x - 338) / 22));
      const wy = Math.max(0, Math.min(1, (408 - y) / 28));
      const w = wx * (0.35 + 0.65 * wy);
      if (w <= 0.01) continue;
      const dx = -shiftPx * w;
      const dy = Math.abs(shiftPx) * 0.25 * w;
      const [r, g, b, a] = bilinearSampleRGBA(restRgba, x + dx, y + dy);
      setPx(out, x, y, r, g, b, a);
    }
  }
  return out;
}

async function relightPatchOntoCanvas(opts: {
  srcPatchPath: string;
  srcStudioBlur: Buffer;
  srcRect: { x: number; y: number; width: number; height: number };
  dstStudioBlur: Buffer;
  dstRect: { x: number; y: number; width: number; height: number };
}): Promise<Buffer> {
  const { srcPatchPath, srcStudioBlur, srcRect, dstStudioBlur, dstRect } = opts;
  const { data: patchRaw } = await sharp(srcPatchPath)
    .resize(dstRect.width, dstRect.height, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const out = Buffer.alloc(W * H * 4, 0);
  const bias = 14;
  for (let py = 0; py < dstRect.height; py++) {
    const sy = Math.min(H - 1, srcRect.y + Math.floor((py * srcRect.height) / dstRect.height));
    const dy = dstRect.y + py;
    for (let px = 0; px < dstRect.width; px++) {
      const pIdx = (py * dstRect.width + px) * 4;
      const a = patchRaw[pIdx + 3];
      if (a === 0) continue;
      const sx = Math.min(W - 1, srcRect.x + Math.floor((px * srcRect.width) / dstRect.width));
      const dx = dstRect.x + px;
      const sBlurIdx = (sy * W + sx) * 3;
      const dBlurIdx = (dy * W + dx) * 3;
      const r = (patchRaw[pIdx] * (dstStudioBlur[dBlurIdx] + bias)) / (srcStudioBlur[sBlurIdx] + bias);
      const g = (patchRaw[pIdx + 1] * (dstStudioBlur[dBlurIdx + 1] + bias)) / (srcStudioBlur[sBlurIdx + 1] + bias);
      const b = (patchRaw[pIdx + 2] * (dstStudioBlur[dBlurIdx + 2] + bias)) / (srcStudioBlur[sBlurIdx + 2] + bias);
      setPx(out, dx, dy, r, g, b, a);
    }
  }
  return out;
}

export async function isolateAllStructuralLayers(opts: {
  v5Dir: string;
  layersDir: string;
  repoDir: string;
}): Promise<void> {
  const { v5Dir, layersDir, repoDir } = opts;

  const day = await loadRgba(path.join(v5Dir, "day.png"));
  const dawn = await loadRgba(path.join(v5Dir, "dawn.png"));
  const dusk = await loadRgba(path.join(v5Dir, "dusk.png"));
  const night = await loadRgba(path.join(v5Dir, "night.png"));

  // =========================================================================
  // 1. PURE 9-PANE GLASS MASK (02-room-shell/glass-mask.png)
  // =========================================================================
  const glassAlpha = await rasterizeMask(
    `<g transform="scale(${GLASS_SCALE})"><path d="${PURE_9_PANES_SVG_1774}" fill="#ffffff"/></g>`
  );
  const glassMaskRgba = Buffer.alloc(W * H * 4, 0);
  for (let i = 0; i < W * H; i++) {
    if (glassAlpha[i] >= 128) {
      glassMaskRgba[i * 4] = 255;
      glassMaskRgba[i * 4 + 1] = 255;
      glassMaskRgba[i * 4 + 2] = 255;
      glassMaskRgba[i * 4 + 3] = 255;
    }
  }
  await saveRgba(glassMaskRgba, path.join(layersDir, "02-room-shell/glass-mask.png"));

  // =========================================================================
  // 2. PRE-COMPUTE TIGHT SITTING-CAT MASK (used both for 04-cat AND clean sky fill in 01-sky-view)
  // =========================================================================
  const sitDx = 5;
  const sitMask = new Uint8Array(W * H);
  for (let y = 260; y <= 414; y++) {
    for (let x = 276; x <= 386; x++) {
      const [ur, ug, ub] = getPx(dusk, x + sitDx, y);
      const luma = 0.299 * ur + 0.587 * ug + 0.114 * ub;
      const inUpperHead =
        y >= 260 && y <= 320 && x >= 288 && x <= 345 &&
        (luma < 80 || (x >= 292 && x <= 332 && y >= 276 && y <= 320 && luma > 112));
      const inBody =
        y >= 312 && y <= 413 && x >= 278 && x <= 355 &&
        (luma < 84 || (x <= 306 && ur > 115 && y >= 318 && y <= 388));
      // Strict jet-black curled tail (exclude reddish-brown wooden sill pixels where r - b >= 22!)
      const inTail =
        y >= 364 && y <= 413 && x >= 342 && x <= 386 &&
        ((luma < 62 && ur - ub < 22) || (x >= 359 && x <= 374 && y >= 369 && y <= 381 && luma > 125));
      if (inUpperHead || inBody || inTail) {
        sitMask[y * W + x] = 1;
      }
    }
  }
  const sitClosed = morphClose(sitMask, 276, 260, 386, 413, 1);
  const sitDilatedForSky = sitClosed;

  // =========================================================================
  // 3. 01-SKY-VIEW (4 registered Autumn exterior plates behind 02-room-shell)
  //    Fixes Critical #2: replace ONLY pixels inside tight sitDilatedForSky (y >= 260) using
  //    smooth per-row local color transfer from clean adjacent columns x=228..272 & x=392..420,
  //    leaving the misty dawn/dusk sky above y=260 100% untouched (zero daytime blue rectangle!).
  // =========================================================================
  const skyConfigs: Array<{ name: string; src: Buffer; dx: number; dy: number }> = [
    { name: "autumn-dawn", src: dawn, dx: 3, dy: 0 },
    { name: "autumn-day", src: day, dx: 0, dy: 0 },
    { name: "autumn-dusk", src: dusk, dx: 5, dy: 0 },
    { name: "autumn-night", src: night, dx: 6, dy: -7 },
  ];

  for (const cfg of skyConfigs) {
    const out = Buffer.alloc(W * H * 4, 0);
    // Keep strictly to the 9 glass panes + 6px bleed margin so interior room never leaks into 01-sky-view
    const glassBleed = morphDilate(glassAlpha, 30, 10, 600, 372, 4);
    for (let y = 10; y < 372; y++) {
      for (let x = 30; x < 600; x++) {
        if (!glassBleed[y * W + x]) continue;
        const [r, g, b] = getPx(cfg.src, x + cfg.dx, y + cfg.dy);
        setPx(out, x, y, r, g, b, 255);
      }
    }

    if (cfg.name === "autumn-dawn" || cfg.name === "autumn-dusk") {
      // Compute smooth per-row RGB transfer ratios between cfg.src and day across clean adjacent town bands
      const rowRatioR = new Float32Array(H);
      const rowRatioG = new Float32Array(H);
      const rowRatioB = new Float32Array(H);
      for (let y = 256; y <= 368; y++) {
        let sr = 0, sg = 0, sb = 0, dr = 0, dg = 0, db = 0, cnt = 0;
        for (let wy = Math.max(252, y - 4); wy <= Math.min(368, y + 4); wy++) {
          for (const [x0, x1] of [[228, 270], [392, 412]] as const) {
            for (let x = x0; x <= x1; x++) {
              if (glassAlpha[wy * W + x] < 128) continue;
              const [r1, g1, b1] = getPx(cfg.src, x + cfg.dx, wy + cfg.dy);
              const [r2, g2, b2] = getPx(day, x, wy);
              sr += r1; sg += g1; sb += b1;
              dr += r2; dg += g2; db += b2;
              cnt++;
            }
          }
        }
        const bias = 16;
        rowRatioR[y] = cnt > 0 ? (sr / cnt + bias) / (dr / cnt + bias) : 1;
        rowRatioG[y] = cnt > 0 ? (sg / cnt + bias) / (dg / cnt + bias) : 1;
        rowRatioB[y] = cnt > 0 ? (sb / cnt + bias) / (db / cnt + bias) : 1;
      }

      for (let y = 258; y <= 368; y++) {
        for (let x = 274; x <= 388; x++) {
          if (!sitDilatedForSky[y * W + x] || !glassBleed[y * W + x]) continue;
          const [r2, g2, b2] = getPx(day, x, y);
          setPx(
            out,
            x,
            y,
            Math.min(255, r2 * rowRatioR[y]),
            Math.min(255, g2 * rowRatioG[y]),
            Math.min(255, b2 * rowRatioB[y]),
            255
          );
        }
      }
    }

    await saveRgba(out, path.join(layersDir, `01-sky-view/${cfg.name}.png`));
  }

  // =========================================================================
  // 4. 02-ROOM-SHELL (wall/floor + SINGLE-PLANE symmetric window frame & continuous sill)
  // =========================================================================
  const roomWallAndFloor = Buffer.from(day);
  const windowFrameAndSill = Buffer.alloc(W * H * 4, 0);

  const windowOuterMask = await rasterizeMask(
    `<path d="M0 375 V120 Q0 0 320 0 Q646 0 646 130 V375 Z" fill="#ffffff"/>`
  );

  for (let y = 0; y < 375; y++) {
    for (let x = 0; x < 648; x++) {
      const i = y * W + x;
      if (windowOuterMask[i] < 128) continue;
      if (glassAlpha[i] >= 128) continue;
      const [r, g, b] = getPx(day, x, y);
      setPx(windowFrameAndSill, x, y, r, g, b, 255);
    }
  }

  const sampleCleanSill = (x: number, y: number): [number, number, number] => {
    const sy = Math.max(366, Math.min(375, y));
    const span = 50;
    const mod = ((x % (span * 2)) + span * 2) % (span * 2);
    const sx = mod < span ? 305 + mod : 355 - (mod - span);
    const [r, g, b] = getPx(day, sx, sy);
    return [r, g, b];
  };

  for (let y = 172; y < 363; y++) {
    const span = 30;
    const mod = (y - 142) % (span * 2);
    const sy = mod < span ? 142 + mod : 172 - (mod - span);
    for (let x = 584; x <= 641; x++) {
      const [r, g, b] = getPx(day, x, sy);
      const ao = y >= 360 ? 0.78 + (362 - y) * 0.08 : 1.0;
      setPx(windowFrameAndSill, x, y, r * ao, g * ao, b * ao, 255);
    }
  }

  for (let y = 260; y < 363; y++) {
    const span = 70;
    const mod = (y - 180) % (span * 2);
    const sy = mod < span ? 180 + mod : 250 - (mod - span);
    for (let x = 0; x <= 48; x++) {
      if (glassAlpha[y * W + x] >= 128) continue;
      const [r, g, b] = getPx(day, x, sy);
      const ao = y >= 360 ? 0.78 + (362 - y) * 0.08 : 1.0;
      setPx(windowFrameAndSill, x, y, r * ao, g * ao, b * ao, 255);
    }
  }

  for (let y = 363; y <= 372; y++) {
    for (let x = 0; x <= 644; x++) {
      let [r, g, b] = sampleCleanSill(x, 366 + (y - 363));
      if (x < 35) {
        const shade = 0.80 + (x / 35) * 0.20;
        r *= shade; g *= shade; b *= shade;
      }
      if (x >= 641 && x <= 643) {
        const shade = 0.78 - (x - 641) * 0.18;
        r *= shade; g *= shade; b *= shade;
      } else if (x === 644) {
        const [wr, wg, wb] = getPx(day, x, y);
        setPx(windowFrameAndSill, x, y, wr * 0.65, wg * 0.65, wb * 0.65, 255);
        continue;
      }
      if (y === 372) {
        r *= 0.62; g *= 0.62; b *= 0.62;
      }
      setPx(windowFrameAndSill, x, y, r, g, b, 255);
    }
  }

  // Clear old day armchair silhouette from roomWallAndFloor with smooth 14px feather at x=912 & y=232
  for (let y = 228; y < 658; y++) {
    for (let x = 908; x < W; x++) {
      const fx = Math.min(1, (x - 908) / 14);
      const fy = Math.min(1, (y - 228) / 14);
      const blend = Math.max(0, Math.min(1, Math.min(fx, fy)));
      const [or, og, ob] = getPx(roomWallAndFloor, x, y);
      let tr: number, tg: number, tb: number;
      if (y < 534) {
        const wy = Math.min(355, y);
        const [wr, wg, wb] = getPx(day, 938, wy);
        const shade = y > 360 ? Math.max(0.84, 1 - ((y - 360) / 174) * 0.16) : 1.0;
        tr = wr * shade; tg = wg * shade; tb = wb * shade;
      } else {
        const span = 46;
        const mod = (x - 908) % (span * 2);
        const sx = mod < span ? 730 + mod : 776 - (mod - span);
        const [wr, wg, wb] = getPx(day, sx, y);
        tr = wr; tg = wg; tb = wb;
      }
      setPx(
        roomWallAndFloor,
        x,
        y,
        or * (1 - blend) + tr * blend,
        og * (1 - blend) + tg * blend,
        ob * (1 - blend) + tb * blend,
        255
      );
    }
  }

  for (let i = 0; i < W * H; i++) {
    if (glassAlpha[i] >= 128) {
      roomWallAndFloor[i * 4 + 3] = 0;
    }
  }

  // =========================================================================
  // 5. IDENTIFY RESTING-HAND PIXELS FIRST (so we can cleanly remove them from 02 & 03!)
  // =========================================================================
  const handsRestMask = new Uint8Array(W * H);
  for (let y = 374; y <= 430; y++) {
    for (let x = 674; x <= 736; x++) {
      if (isPointInPolygons(x + 0.5, y + 0.5, STATIONARY_KEYBOARD_POLYGONS)) continue;
      const [r, g, b] = getPx(day, x, y);
      const isHandSkin = r > 132 && g > 74 && b > 52 && r > g + 14;
      const isHandOutline = r < 96 && g < 66 && b < 56 && y >= 382 && y <= 425 && x <= 728;
      if (isHandSkin || isHandOutline) {
        handsRestMask[y * W + x] = 1;
      }
    }
  }
  const handsRestClosed = morphClose(handsRestMask, 674, 374, 736, 430, 1);
  // Ensure morphClose never bleeds resting-hand pixels into stationaryKeyboard polygon
  for (let y = 374; y <= 430; y++) {
    for (let x = 674; x <= 736; x++) {
      if (handsRestClosed[y * W + x] && isPointInPolygons(x + 0.5, y + 0.5, STATIONARY_KEYBOARD_POLYGONS)) {
        handsRestClosed[y * W + x] = 0;
      }
    }
  }

  // Cleanly paint unobstructed walnut desktop surface over the resting-hand pixels on a background buffer
  const sampleCleanDeskWood = (x: number, y: number): [number, number, number] => {
    // Clean unobstructed walnut desktop wood sits at x=648..696, y=366..375 (and x=780..825, y=375..392)
    const sy = 368 + ((y - 368) % 6 + 6) % 6;
    const sx = 650 + ((x - 650) % 44 + 44) % 44;
    const [r, g, b] = getPx(day, sx, sy);
    // Slight warm darkening deeper toward front of desk
    const shade = 1 - Math.max(0, (y - 374) / 60) * 0.14;
    return [r * shade, g * shade, b * shade];
  };

  // Strip resting hands from roomWallAndFloor so hiding 05-character/hands-rest leaves ZERO ghosted hands!
  const handsCleanDilated = morphDilate(handsRestClosed, 672, 372, 738, 432, 1);
  for (let y = 372; y <= 432; y++) {
    for (let x = 672; x <= 738; x++) {
      if (!handsCleanDilated[y * W + x]) continue;
      if (isPointInPolygons(x + 0.5, y + 0.5, STATIONARY_KEYBOARD_POLYGONS)) continue;
      const [wr, wg, wb] = sampleCleanDeskWood(x, y);
      setPx(roomWallAndFloor, x, y, wr, wg, wb, 255);
    }
  }

  await saveRgba(roomWallAndFloor, path.join(layersDir, "02-room-shell/room-wall-and-floor.png"));
  await saveRgba(windowFrameAndSill, path.join(layersDir, "02-room-shell/window-frame-and-sill.png"));

  // =========================================================================
  // 6. 03-MIDGROUND-FURNITURE (hand-free desk & props + clean armchair without rug fragments!)
  // =========================================================================

  // 6a. Empty Cognac Leather Armchair (cleanly trimmed at bottom legs so zero rug chunks stick out!)
  const armchair = Buffer.alloc(W * H * 4, 0);
  let drSum = 0, dgSum = 0, dbSum = 0, urSum = 0, ugSum = 0, ubSum = 0, lCnt = 0;
  for (let y = 260; y < 340; y++) {
    for (let x = 1075; x < 1230; x++) {
      const [r1, g1, b1] = getPx(day, x, y);
      const [r2, g2, b2] = getPx(dusk, x, y);
      drSum += r1; dgSum += g1; dbSum += b1;
      urSum += r2; ugSum += g2; ubSum += b2;
      lCnt++;
    }
  }
  const cR = (drSum / lCnt + 10) / (urSum / lCnt + 10);
  const cG = (dgSum / lCnt + 10) / (ugSum / lCnt + 10);
  const cB = (dbSum / lCnt + 10) / (ubSum / lCnt + 10);
  const [dWallR, dWallG, dWallB] = getPx(dusk, 965, 250);

  for (let y = 232; y < 642; y++) {
    for (let x = 974; x < W; x++) {
      const [r2, g2, b2] = getPx(dusk, x, y);
      const dWall = Math.hypot(r2 - dWallR, g2 - dWallG, b2 - dWallB);
      if (y < 360 && x < 1090 && dWall < 26) continue;
      if (y < 248 && x < 1140 && dWall < 32) continue;
      // Below the front seat cushion skirt (y > 596), keep ONLY the dark wooden armchair feet (x=1016..1068 and x=1235..1310)
      if (y > 596) {
        const inLeftFoot = x >= 1014 && x <= 1072 && y <= 634;
        const inRightFoot = x >= 1232 && x <= 1308 && y <= 640;
        if (!inLeftFoot && !inRightFoot) continue;
      }
      // Trim bottom-left outer curve below armrest (x < 1014, y > 565)
      if (y > 565 && x < 1004) continue;
      const a = x < 978 ? Math.round(((x - 974) / 4) * 255) : 255;
      setPx(armchair, x, y, Math.min(255, r2 * cR), Math.min(255, g2 * cG), Math.min(255, b2 * cB), a);
    }
  }
  await saveRgba(armchair, path.join(layersDir, "03-midground-furniture/armchair.png"));

  // 6b. Desk & Credenza (hand-free walnut surface!)
  const deskAndCredenza = Buffer.alloc(W * H * 4, 0);
  for (let y = 374; y < 640; y++) {
    for (let x = 0; x < 465; x++) {
      const [r, g, b] = getPx(day, x, y);
      setPx(deskAndCredenza, x, y, r, g, b, 255);
    }
  }
  for (let y = 374; y <= 414; y++) {
    for (let x = 0; x <= 58; x++) {
      const sx = 148 + (x % 52);
      const [r, g, b] = getPx(day, sx, y);
      const vig = x < 40 ? 0.82 + (x / 40) * 0.18 : 1.0;
      const blend = x > 50 ? (58 - x) / 8 : 1.0;
      const [or, og, ob] = getPx(deskAndCredenza, x, y);
      setPx(
        deskAndCredenza,
        x,
        y,
        or * (1 - blend) + r * vig * blend,
        og * (1 - blend) + g * vig * blend,
        ob * (1 - blend) + b * vig * blend,
        255
      );
    }
  }
  for (let y = 364; y < 445; y++) {
    const deskRightEdge = Math.round(872 + Math.min(1, (y - 364) / 68) * 43);
    for (let x = 590; x <= Math.min(915, deskRightEdge); x++) {
      if (x <= 643 && y < 372) continue;
      if (handsCleanDilated[y * W + x] && !isPointInPolygons(x + 0.5, y + 0.5, STATIONARY_KEYBOARD_POLYGONS)) {
        const [wr, wg, wb] = sampleCleanDeskWood(x, y);
        setPx(deskAndCredenza, x, y, wr, wg, wb, 255);
      } else {
        const [r, g, b] = getPx(day, x, y);
        setPx(deskAndCredenza, x, y, r, g, b, 255);
      }
    }
  }
  await saveRgba(deskAndCredenza, path.join(layersDir, "03-midground-furniture/desk-and-credenza.png"));

  // 6c. Desk Props (potted plant + stationary keyboard/mouse/mug — strictly ZERO resting-hand pixels!)
  const deskProps = Buffer.alloc(W * H * 4, 0);
  const plantMask = new Uint8Array(W * H);
  for (let y = 274; y <= 526; y++) {
    for (let x = 0; x <= 186; x++) {
      const [r, g, b] = getPx(day, x, y);
      const isLeaf =
        y <= 426 &&
        ((g > b + 12 && r < g * 1.52) || (r > 175 && g > 140 && b < 115 && x < 145 && y < 405)) &&
        !(x > 135 && y > 362 && r > 140 && g < 105);
      const isStemOrVein =
        x >= 20 && x <= 145 && y >= 310 && y <= 404 && r < 90 && g < 85 && b < 60 && g >= b + 5;
      const potHalfW = y < 414 ? 41 : 39 - ((y - 414) / 104) * 11;
      const isPot = y >= 396 && y <= 522 && Math.abs(x - 88) <= potHalfW;
      const isSaucer = y >= 516 && y <= 526 && Math.abs(x - 88) <= 34;
      if (isLeaf || isStemOrVein || isPot || isSaucer) {
        plantMask[y * W + x] = 1;
      }
    }
  }
  const plantClosed = morphClose(plantMask, 1, 275, 185, 525, 1);
  for (let y = 274; y <= 526; y++) {
    for (let x = 0; x <= 186; x++) {
      if (plantClosed[y * W + x]) {
        const [r, g, b] = getPx(day, x, y);
        setPx(deskProps, x, y, r, g, b, 255);
      }
    }
  }
  // Copy stationary keyboard, mouse, and mug ONLY (strictly skipping resting-hand pixels!)
  for (let y = 374; y <= 436; y++) {
    for (let x = 690; x <= 885; x++) {
      if (handsCleanDilated[y * W + x] && !isPointInPolygons(x + 0.5, y + 0.5, STATIONARY_KEYBOARD_POLYGONS)) {
        continue;
      }
      const [r, g, b] = getPx(day, x, y);
      setPx(deskProps, x, y, r, g, b, 255);
    }
  }
  await saveRgba(deskProps, path.join(layersDir, "03-midground-furniture/desk-props.png"));

  // 6d. Lamp Bulb ON
  const lampBulbOn = Buffer.alloc(W * H * 4, 0);
  for (let y = 264; y <= 316; y++) {
    for (let x = 648; x <= 718; x++) {
      const [ur, ug, ub] = getPx(dusk, x + 22, y);
      const dist = Math.hypot((x - 684) / 22, (y - 297) / 11);
      if (dist <= 1.0 && ur > 150 && ur > ub + 45) {
        const a = Math.round(255 * Math.max(0, Math.min(1, (1 - dist) * 2.2)));
        setPx(lampBulbOn, x, y, ur, ug, ub, a);
      }
    }
  }
  await saveRgba(lampBulbOn, path.join(layersDir, "03-midground-furniture/lamp-bulb-on.png"));

  // =========================================================================
  // 7. 04-CAT (tight, background-free sitting & sleeping cat RGBA sprites + warps)
  // =========================================================================
  const sitCatRest = Buffer.alloc(W * H * 4, 0);
  for (let y = 260; y <= 414; y++) {
    for (let x = 276; x <= 386; x++) {
      if (!sitClosed[y * W + x]) continue;
      const [ur, ug, ub] = getPx(dusk, x + sitDx, y);
      setPx(sitCatRest, x, y, ur * 0.96, ug * 1.0, ub * 1.08, 255);
    }
  }
  const sitCatInhale = warpSittingCatTail(sitCatRest, 3.2);
  const sitCatExhale = warpSittingCatTail(sitCatRest, 6.2);
  await saveRgba(sitCatRest, path.join(layersDir, "04-cat/desk-sitting/rest.png"));
  await saveRgba(sitCatInhale, path.join(layersDir, "04-cat/desk-sitting/anim-inhale.png"));
  await saveRgba(sitCatExhale, path.join(layersDir, "04-cat/desk-sitting/anim-exhale.png"));

  // Sleeping cat: stricter neutral-black fur test above y<395 so zero brown leather cushion shadow sits on top arch!
  const sleepCatRest = Buffer.alloc(W * H * 4, 0);
  const sleepMask = new Uint8Array(W * H);
  for (let y = 368; y <= 448; y++) {
    for (let x = 1038; x <= 1188; x++) {
      const [r1, g1, b1] = getPx(day, x, y);
      const luma = 0.299 * r1 + 0.587 * g1 + 0.114 * b1;
      const inDome = Math.hypot((x - 1114) / 67, (y - 420) / 44) <= 1.0 && y <= 446;
      const inEars = y >= 375 && y <= 406 && x >= 1044 && x <= 1084;
      const inPaws = y >= 426 && y <= 447 && x >= 1046 && x <= 1106;
      if (!inDome && !inEars && !inPaws) continue;

      const maxRb = y < 395 ? 15 : 22;
      const maxLuma = y < 395 ? 70 : 82;
      const isFur = luma < maxLuma && r1 - b1 <= maxRb;
      const isWhiteMark = luma > 120 && r1 - b1 < 105 && x >= 1044 && x <= 1130 && y >= 390 && y <= 447;
      const earT = Math.max(0, Math.min(1, (y - 376) / 28));
      const inRightEarTri = y >= 376 && y <= 405 && x >= 1075 - earT * 10 && x <= 1077 + earT * 9;
      const isEarBody = inRightEarTri || (inEars && luma < 88 && r1 - b1 <= 20);
      const isFaceCore = x >= 1054 && x <= 1104 && y >= 404 && y <= 444;
      if (isFur || isWhiteMark || isEarBody || isFaceCore) {
        sleepMask[y * W + x] = 1;
      }
    }
  }
  const slClosed = morphClose(sleepMask, 1039, 369, 1187, 447, 1);
  const catShiftX = 16;
  const catShiftY = 2;
  for (let y = 368; y <= 448; y++) {
    for (let x = 1038; x <= 1188; x++) {
      if (slClosed[y * W + x]) {
        const [r1, g1, b1] = getPx(day, x, y);
        setPx(sleepCatRest, x + catShiftX, y + catShiftY, r1, g1, b1, 255);
      }
    }
  }
  const warpSleepShifted = (rest: Buffer, liftPx: number): Buffer => {
    const out = Buffer.from(rest);
    const cx = 1128 + catShiftX, cy = 398 + catShiftY, rx = 40, ry = 26;
    for (let y = cy - ry; y <= cy + ry; y++) {
      for (let x = cx - rx; x <= cx + rx; x++) {
        const nx = (x - cx) / rx, ny = (y - cy) / ry;
        const r2 = nx * nx + ny * ny;
        if (r2 >= 1) continue;
        const r = Math.sqrt(r2);
        const w = 0.5 * (1 + Math.cos(Math.PI * r));
        const upperBias = Math.max(0.25, Math.min(1.0, 0.85 - 0.35 * ny));
        const [R, G, B, A] = bilinearSampleRGBA(rest, x, y + liftPx * w * upperBias);
        setPx(out, x, y, R, G, B, A);
      }
    }
    return out;
  };
  await saveRgba(sleepCatRest, path.join(layersDir, "04-cat/chair-sleeping/rest.png"));
  await saveRgba(warpSleepShifted(sleepCatRest, 1.5), path.join(layersDir, "04-cat/chair-sleeping/anim-inhale.png"));
  await saveRgba(warpSleepShifted(sleepCatRest, 2.8), path.join(layersDir, "04-cat/chair-sleeping/anim-exhale.png"));

  // =========================================================================
  // 8. 05-CHARACTER (chair-and-body, hands-rest, anim-blink, SOLID anim-fingers-0..3 from pristine assets/desk-loop.svg!)
  // =========================================================================
  const chairAndBody = Buffer.alloc(W * H * 4, 0);
  const handsRest = Buffer.alloc(W * H * 4, 0);
  const wallRefDay = getPx(day, 648, 220);

  for (let y = 170; y <= 650; y++) {
    for (let x = 455; x <= 740; x++) {
      if (handsRestClosed[y * W + x]) {
        const [r, g, b] = getPx(day, x, y);
        setPx(handsRest, x, y, r, g, b, 255);
        continue;
      }

      const [r, g, b] = getPx(day, x, y);
      if (y <= 372 && x >= 584) {
        if (y < 176) continue;
        let maxFgX = 632;
        if (y < 192) maxFgX = 626;
        else if (y < 236) maxFgX = 626;
        else if (y < 268) maxFgX = 632;
        else if (y < 306) maxFgX = 605;
        else if (y < 356) maxFgX = Math.round(605 + ((y - 306) / 50) * 10);
        else maxFgX = 614;
        if (x > maxFgX) continue;
        const dWall = Math.hypot(r - wallRefDay[0], g - wallRefDay[1], b - wallRefDay[2]);
        if (dWall < 24 && x >= 596 && y >= 340) continue;
        if (x > maxFgX - 10 && dWall < 20) continue;
      }

      if (y <= 372 && x < 570) {
        let minFgX = 466;
        if (y < 196) minFgX = Math.round(545 - ((y - 170) / 26) * 24);
        else if (y < 236) minFgX = Math.round(521 - ((y - 196) / 40) * 6);
        else if (y < 276) minFgX = Math.round(515 + ((y - 236) / 40) * 14);
        else if (y < 332) minFgX = Math.round(529 - ((y - 276) / 56) * 58);
        else minFgX = 466;
        if (x < minFgX) continue;
        if (b > r + 15 && b > 120) continue;
      }

      if (x >= 638 && y >= 432 && y <= 650) {
        if (x > 712) continue;
        if (y < 606 && x > 692) continue;
        if (y >= 445 && y <= 598) {
          const shinRight = 692 - ((y - 445) / 153) * 24;
          if (x > shinRight) continue;
        }
        if (y > 642) continue;
      }

      if (x >= 634 && y >= 366 && y <= 377) continue;
      if (x > 674 && y >= 366 && y <= 438) continue;

      setPx(chairAndBody, x, y, r, g, b, 255);
    }
  }

  for (let y = 639; y <= 644; y++) {
    for (let x = 665; x <= 680; x++) {
      setPx(chairAndBody, x, y, 0, 0, 0, 0);
    }
  }

  await saveRgba(chairAndBody, path.join(layersDir, "05-character/chair-and-body.png"));
  await saveRgba(handsRest, path.join(layersDir, "05-character/hands-rest.png"));

  // Extract pristine blink & fingers-0..3 directly from assets/desk-loop.svg (NEVER reading back from scenes/bases/!)
  const tmpOrig = await mkdtemp(path.join(tmpdir(), "orig-ref-"));
  try {
    await extractBaseline(path.join(repoDir, "assets/desk-loop.svg"), tmpOrig);
    const origDuskDir = path.join(tmpOrig, "bases/autumn-dusk");
    const origBlur = await sharp(path.join(origDuskDir, "studio.webp")).blur(2.0).removeAlpha().raw().toBuffer();
    const dayBlur = await sharp(path.join(v5Dir, "day.png")).blur(2.0).removeAlpha().raw().toBuffer();

    const blinkCanvas = await relightPatchOntoCanvas({
      srcPatchPath: path.join(origDuskDir, "blink.png"),
      srcStudioBlur: origBlur,
      srcRect: { x: 585, y: 242, width: 10, height: 8 },
      dstStudioBlur: dayBlur,
      dstRect: { x: 602, y: 231, width: 10, height: 8 },
    });
    await saveRgba(blinkCanvas, path.join(layersDir, "05-character/anim-blink.png"));

    for (let i = 0; i < 4; i++) {
      const relitFinger = await relightPatchOntoCanvas({
        srcPatchPath: path.join(origDuskDir, `fingers-${i}.png`),
        srcStudioBlur: origBlur,
        srcRect: { x: 578, y: 376, width: 165, height: 66 },
        dstStudioBlur: dayBlur,
        dstRect: { x: 595, y: 370, width: 165, height: 66 },
      });

      // Build SOLID transparent hand sprite: start from solid handsRest (no holes!) and composite relit moving fingers on top,
      // strictly zeroing stationaryKeyboard polygon!
      const solidFinger = Buffer.from(handsRest);
      for (let y = 370; y < 436; y++) {
        for (let x = 595; x < 765; x++) {
          const idx = (y * W + x) * 4;
          if (isPointInPolygons(x + 0.5, y + 0.5, STATIONARY_KEYBOARD_POLYGONS)) {
            solidFinger[idx] = 0; solidFinger[idx + 1] = 0; solidFinger[idx + 2] = 0; solidFinger[idx + 3] = 0;
            continue;
          }
          const a = relitFinger[idx + 3];
          if (a > 0) {
            solidFinger[idx] = relitFinger[idx];
            solidFinger[idx + 1] = relitFinger[idx + 1];
            solidFinger[idx + 2] = relitFinger[idx + 2];
            solidFinger[idx + 3] = a;
          }
        }
      }
      await saveRgba(solidFinger, path.join(layersDir, `05-character/anim-fingers-${i}.png`));
    }
  } finally {
    await rm(tmpOrig, { recursive: true, force: true });
  }

  // =========================================================================
  // 9. 06-FOREGROUND-DESK
  // =========================================================================
  const deskFrontWing = Buffer.alloc(W * H * 4, 0);
  const deskContactShadow = Buffer.alloc(W * H * 4, 0);
  for (let y = 428; y <= 452; y++) {
    for (let x = 626; x <= 915; x++) {
      const [r, g, b] = getPx(day, x, y);
      setPx(deskFrontWing, x, y, r, g, b, 255);
    }
  }
  for (let y = 452; y < H; y++) {
    for (let x = 640; x <= 662; x++) {
      const [r, g, b] = getPx(day, x, y);
      setPx(deskFrontWing, x, y, r, g, b, 255);
    }
  }
  for (let y = 452; y < H; y++) {
    for (let x = 887; x <= 910; x++) {
      const [r, g, b] = getPx(day, x, y);
      setPx(deskFrontWing, x, y, r, g, b, 255);
    }
  }
  for (let y = 660; y < H; y++) {
    for (let x = 634; x <= 668; x++) {
      const d = Math.abs(x - 651) / 18;
      const a = Math.round(90 * Math.max(0, 1 - d));
      setPx(deskContactShadow, x, y, 40, 25, 20, a);
    }
    for (let x = 881; x <= 916; x++) {
      const d = Math.abs(x - 898) / 18;
      const a = Math.round(90 * Math.max(0, 1 - d));
      setPx(deskContactShadow, x, y, 40, 25, 20, a);
    }
  }

  await saveRgba(deskFrontWing, path.join(layersDir, "06-foreground-desk/desk-front-wing.png"));
  await saveRgba(deskContactShadow, path.join(layersDir, "06-foreground-desk/desk-contact-shadow.png"));
  void BLUEPRINT;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const v5Dir = process.argv[2] ?? process.env.V5_DIR;
  if (!v5Dir) {
    console.error("Usage: tsx scripts/aseprite/isolate-layers.ts <v5-renders-dir> [layers-out-dir]");
    process.exit(1);
  }
  const layersDir = process.argv[3] ?? path.resolve("scenes/master/layers");
  const repoDir = path.resolve(".");
  await isolateAllStructuralLayers({ v5Dir, layersDir, repoDir });
  console.log(`Isolated structural layers 01..06 into ${layersDir}`);
}
