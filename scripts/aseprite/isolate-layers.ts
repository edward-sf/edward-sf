import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { BLUEPRINT } from "./generate-blueprint.js";
import { isPointInPolygons, type Polygon } from "../aseprite-manifest.js";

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

function morphClose(
  src: Uint8Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number
): Uint8Array {
  const tmp = new Uint8Array(W * H);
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
      tmp[y * W + x] = any;
    }
  }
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
  for (let y = 352; y <= 416; y++) {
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

function warpSleepingCatBreath(restRgba: Buffer, liftPx: number): Buffer {
  const out = Buffer.from(restRgba);
  const cx = 1128;
  const cy = 396;
  const rx = 42;
  const ry = 28;
  for (let y = cy - ry; y <= cy + ry; y++) {
    for (let x = cx - rx; x <= cx + rx; x++) {
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      const r2 = nx * nx + ny * ny;
      if (r2 >= 1) continue;
      const r = Math.sqrt(r2);
      const w = 0.5 * (1 + Math.cos(Math.PI * r));
      const upperBias = Math.max(0.25, Math.min(1.0, 0.85 - 0.35 * ny));
      const dy = liftPx * w * upperBias;
      const [R, G, B, A] = bilinearSampleRGBA(restRgba, x, y + dy);
      setPx(out, x, y, R, G, B, A);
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
  // 2. 01-SKY-VIEW (4 registered Autumn exterior plates behind 02-room-shell)
  // =========================================================================
  const skyConfigs: Array<{ name: string; src: Buffer; dx: number; dy: number }> = [
    { name: "autumn-dawn", src: dawn, dx: 3, dy: 0 },
    { name: "autumn-day", src: day, dx: 0, dy: 0 },
    { name: "autumn-dusk", src: dusk, dx: 5, dy: 0 },
    { name: "autumn-night", src: night, dx: 6, dy: -7 },
  ];

  for (const cfg of skyConfigs) {
    const out = Buffer.alloc(W * H * 4, 0);
    for (let y = 0; y < 385; y++) {
      for (let x = 30; x < 605; x++) {
        const [r, g, b] = getPx(cfg.src, x + cfg.dx, y + cfg.dy);
        setPx(out, x, y, r, g, b, 255);
      }
    }

    // Replace sitting-cat silhouette inside window panes on dawn/dusk with color-matched day town view
    if (cfg.name === "autumn-dawn" || cfg.name === "autumn-dusk") {
      let sr = 0, sg = 0, sb = 0, dr = 0, dg = 0, db = 0, cnt = 0;
      for (let y = 265; y < 355; y++) {
        for (let x = 230; x < 272; x++) {
          const [r1, g1, b1] = getPx(cfg.src, x + cfg.dx, y + cfg.dy);
          const [r2, g2, b2] = getPx(day, x, y);
          sr += r1; sg += g1; sb += b1;
          dr += r2; dg += g2; db += b2;
          cnt++;
        }
      }
      const mR = (sr / cnt + 12) / (dr / cnt + 12);
      const mG = (sg / cnt + 12) / (dg / cnt + 12);
      const mB = (sb / cnt + 12) / (db / cnt + 12);
      for (let y = 250; y <= 368; y++) {
        for (let x = 272; x <= 388; x++) {
          const [r2, g2, b2] = getPx(day, x, y);
          const bx = Math.min(1, (x - 272) / 4, (388 - x) / 4);
          const by = Math.min(1, (y - 250) / 4);
          const blend = Math.max(0, Math.min(1, Math.min(bx, by)));
          const [or, og, ob] = getPx(out, x, y);
          setPx(
            out,
            x,
            y,
            or * (1 - blend) + Math.min(255, r2 * mR) * blend,
            og * (1 - blend) + Math.min(255, g2 * mG) * blend,
            ob * (1 - blend) + Math.min(255, b2 * mB) * blend,
            255
          );
        }
      }
    }

    await saveRgba(out, path.join(layersDir, `01-sky-view/${cfg.name}.png`));
  }

  // =========================================================================
  // 3. 02-ROOM-SHELL (back wall/floor + SINGLE-PLANE symmetric window frame & continuous sill)
  //    Pure clean horizontal bottom window sill sampled from unobstructed wood at x=255..365, y=362..374!
  //    BOTH left jamb (x=0..48) and right jamb (x=584..641) descend cleanly to y=362 and rest
  //    symmetrically on ONE continuous horizontal wooden sill (y=362..374) on the back-wall plane!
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

  // Pure unobstructed horizontal wooden window sill sampled from x=305..355, y=366..375 (100% wood, zero plant leaves, zero books!)
  const sampleCleanSill = (x: number, y: number): [number, number, number] => {
    const sy = Math.max(366, Math.min(375, y));
    const span = 50;
    const mod = ((x % (span * 2)) + span * 2) % (span * 2);
    const sx = mod < span ? 305 + mod : 355 - (mod - span);
    const [r, g, b] = getPx(day, sx, sy);
    return [r, g, b];
  };

  // (A) Right vertical jamb (x=584..641): solid wooden molding descending cleanly down to y=363 (sill top)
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

  // (B) Left vertical jamb (x=0..48): solid wooden molding descending cleanly down to y=363 (sill top)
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

  // (C) Continuous horizontal wooden bottom window sill spanning FULL width x=0..643 at y=363..372!
  //     Sits flush on the back wall plane directly under BOTH left & right jambs and meeting the desk/credenza back edge!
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

  // Clear old day armchair silhouette completely from roomWallAndFloor behind 03-midground-furniture/armchair.png:
  // - Wall (y=232..534): pure unobstructed mauve wall column at x=942
  // - Baseboard/floor/rug (y=534..658): pure unobstructed region under desk at x=730..780
  for (let y = 232; y < 658; y++) {
    for (let x = 912; x < W; x++) {
      if (y < 534) {
        // Sample clean mauve wall from x=904..910 (right of monitor, left of chair) at y < 370, or x=942 at y < 370, or y=240..360 wall color
        const wy = Math.min(355, y);
        const [wr, wg, wb] = getPx(day, 938, wy);
        // Subtle vertical wall darkening toward baseboard
        const shade = y > 360 ? Math.max(0.84, 1 - ((y - 360) / 174) * 0.16) : 1.0;
        setPx(roomWallAndFloor, x, y, wr * shade, wg * shade, wb * shade, 255);
      } else {
        const span = 46;
        const mod = (x - 912) % (span * 2);
        const sx = mod < span ? 730 + mod : 776 - (mod - span);
        const [wr, wg, wb] = getPx(day, sx, y);
        setPx(roomWallAndFloor, x, y, wr, wg, wb, 255);
      }
    }
  }

  for (let i = 0; i < W * H; i++) {
    if (glassAlpha[i] >= 128) {
      roomWallAndFloor[i * 4 + 3] = 0;
    }
  }

  await saveRgba(roomWallAndFloor, path.join(layersDir, "02-room-shell/room-wall-and-floor.png"));
  await saveRgba(windowFrameAndSill, path.join(layersDir, "02-room-shell/window-frame-and-sill.png"));

  // =========================================================================
  // 4. 03-MIDGROUND-FURNITURE
  // =========================================================================

  // 4a. Empty Cognac Leather Armchair:
  //     Use dusk's COMPLETE cat-free armchair (x=960..1344, y=232..655) color-matched to day's neutral leather!
  //     Using the entire empty armchair avoids any armrest/cushion registration mismatch and gives a 100% seamless empty cushion!
  const armchair = Buffer.alloc(W * H * 4, 0);
  // Measure leather color ratio between day and dusk on the upper backrest (x=1075..1230, y=260..340)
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

  // Measure mauve wall color at x=965, y=250 on dusk so we only copy the armchair itself (not dusk's dark wall behind it!)
  const [dWallR, dWallG, dWallB] = getPx(dusk, 965, 250);
  for (let y = 232; y < 652; y++) {
    for (let x = 974; x < W; x++) {
      const [r2, g2, b2] = getPx(dusk, x, y);
      // Exclude mauve wall above/left of armchair silhouette (y < 365, x < 1070) and right margin
      const dWall = Math.hypot(r2 - dWallR, g2 - dWallG, b2 - dWallB);
      if (y < 360 && x < 1090 && dWall < 26) continue;
      if (y < 248 && x < 1140 && dWall < 32) continue;
      if (y > 605 && x < 988 && dWall < 30) continue;
      const a = x < 978 ? Math.round(((x - 974) / 4) * 255) : 255;
      setPx(armchair, x, y, Math.min(255, r2 * cR), Math.min(255, g2 * cG), Math.min(255, b2 * cB), a);
    }
  }
  await saveRgba(armchair, path.join(layersDir, "03-midground-furniture/armchair.png"));

  // 4b. Desk & Credenza (starts cleanly at y=373 on left credenza and y=370 on right desk — BELOW the continuous sill y=362..372!)
  const deskAndCredenza = Buffer.alloc(W * H * 4, 0);
  for (let y = 374; y < 640; y++) {
    for (let x = 0; x < 465; x++) {
      const [r, g, b] = getPx(day, x, y);
      setPx(deskAndCredenza, x, y, r, g, b, 255);
    }
  }
  // Fix left credenza walnut surface (x=0..58, y=374..414) — continues cleanly to x=0 IN FRONT OF the left jamb!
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
  // Right walnut desk top: angled right edge runs cleanly from x=872 at y=364 to x=914 at y=432!
  for (let y = 364; y < 445; y++) {
    const deskRightEdge = Math.round(872 + Math.min(1, (y - 364) / 68) * 43);
    for (let x = 590; x <= Math.min(915, deskRightEdge); x++) {
      if (x <= 643 && y < 372) continue;
      const [r, g, b] = getPx(day, x, y);
      setPx(deskAndCredenza, x, y, r, g, b, 255);
    }
  }
  await saveRgba(deskAndCredenza, path.join(layersDir, "03-midground-furniture/desk-and-credenza.png"));

  // 4c. Desk Props (complete lush potted plant IN FRONT OF left jamb, sill & credenza + desk keyboard/mouse/mug)
  const deskProps = Buffer.alloc(W * H * 4, 0);
  const plantMask = new Uint8Array(W * H);
  for (let y = 274; y <= 526; y++) {
    for (let x = 0; x <= 186; x++) {
      const [r, g, b] = getPx(day, x, y);
      // Reddish-brown walnut/jamb wood has r > g * 1.55; olive, dark-green, and golden-sunlit leaves have r < g * 1.55 & g > b + 12!
      const isLeaf =
        y <= 426 &&
        ((g > b + 12 && r < g * 1.52) || (r > 175 && g > 140 && b < 115 && x < 145 && y < 405)) &&
        !(x > 135 && y > 362 && r > 140 && g < 105);
      // Also capture thin dark leaf borders & stems immediately inside the central plant bouquet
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
  // Desk props (stationary keyboard, mouse, mug)
  for (let y = 374; y <= 436; y++) {
    for (let x = 690; x <= 885; x++) {
      const [r, g, b] = getPx(day, x, y);
      setPx(deskProps, x, y, r, g, b, 255);
    }
  }
  await saveRgba(deskProps, path.join(layersDir, "03-midground-furniture/desk-props.png"));

  // 4d. Lamp Bulb ON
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
  // 5. 04-CAT (desk-sitting & chair-sleeping RGBA sprites + inverse-mapped animations)
  // =========================================================================

  // 5a. Desk-sitting cat (clean silhouette including bright sunset-lit white muzzle & whiskers!)
  const sitCatRest = Buffer.alloc(W * H * 4, 0);
  const sitDx = 5;
  const sitMask = new Uint8Array(W * H);
  for (let y = 258; y <= 414; y++) {
    for (let x = 275; x <= 388; x++) {
      const [ur, ug, ub] = getPx(dusk, x + sitDx, y);
      const luma = 0.299 * ur + 0.587 * ug + 0.114 * ub;
      const inUpperHead =
        y >= 260 && y <= 322 && x >= 288 && x <= 346 &&
        (luma < 82 || (x >= 292 && x <= 332 && y >= 276 && y <= 322 && luma > 110));
      const inBody =
        y >= 312 && y <= 413 && x >= 278 && x <= 356 &&
        (luma < 88 || (x <= 306 && ur > 115 && y >= 318 && y <= 388));
      const inTail =
        y >= 364 && y <= 413 && x >= 340 && x <= 386 &&
        (luma < 78 || (x >= 358 && x <= 376 && y >= 368 && y <= 384 && luma > 118));
      if (inUpperHead || inBody || inTail) {
        sitMask[y * W + x] = 1;
      }
    }
  }
  const sitClosed = morphClose(sitMask, 276, 259, 387, 413, 1);
  for (let y = 258; y <= 414; y++) {
    for (let x = 275; x <= 388; x++) {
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

  // 5b. Chair-sleeping cat: tight arched-dome mask around day.png's curled sleeping cat so paws, ears, and warm sunlit fur back stay 100% intact with zero leather crease halo!
  const sleepCatRest = Buffer.alloc(W * H * 4, 0);
  const sleepMask = new Uint8Array(W * H);
  for (let y = 366; y <= 448; y++) {
    for (let x = 1038; x <= 1188; x++) {
      const [r1, g1, b1] = getPx(day, x, y);
      const luma = 0.299 * r1 + 0.587 * g1 + 0.114 * b1;
      // Arched dome covering the curled cat torso, head, and paws
      const inDome = Math.hypot((x - 1114) / 68, (y - 420) / 45) <= 1.0 && y <= 446;
      const inEars = y >= 374 && y <= 406 && x >= 1044 && x <= 1084;
      const inPaws = y >= 426 && y <= 447 && x >= 1046 && x <= 1106;
      if (!inDome && !inEars && !inPaws) continue;

      // Tuxedo fur is cool/neutral black-charcoal (r - b <= 22), whereas warm leather shadow has r - b >= 30!
      const isFur = luma < 84 && r1 - b1 <= 22;
      const isWhiteMark = luma > 120 && r1 - b1 < 105 && x >= 1044 && x <= 1130 && y >= 390 && y <= 447;
      // Right ear triangle (tip at 1076,376; base 1068..1085 at y=404) & left ear tip
      const earT = Math.max(0, Math.min(1, (y - 376) / 28));
      const inRightEarTri = y >= 376 && y <= 405 && x >= 1075 - earT * 10 && x <= 1077 + earT * 9;
      const isEarBody = inRightEarTri || (inEars && luma < 92 && r1 - b1 <= 24);
      const isFaceCore = x >= 1054 && x <= 1104 && y >= 404 && y <= 444;
      if (isFur || isWhiteMark || isEarBody || isFaceCore) {
        sleepMask[y * W + x] = 1;
      }
    }
  }
  const slClosed = morphClose(sleepMask, 1039, 367, 1187, 447, 1);
  const catShiftX = 16;
  const catShiftY = 2;
  for (let y = 366; y <= 448; y++) {
    for (let x = 1038; x <= 1188; x++) {
      if (slClosed[y * W + x]) {
        const [r1, g1, b1] = getPx(day, x, y);
        const onEdge =
          !slClosed[(y - 1) * W + x] ||
          !slClosed[(y + 1) * W + x] ||
          !slClosed[y * W + (x - 1)] ||
          !slClosed[y * W + (x + 1)];
        setPx(sleepCatRest, x + catShiftX, y + catShiftY, r1, g1, b1, onEdge ? 200 : 255);
      }
    }
  }
  // Adjust sleeping-cat breath warp center for +16px shift
  const warpSleepShifted = (rest: Buffer, liftPx: number): Buffer => {
    const out = Buffer.from(rest);
    const cx = 1128 + catShiftX, cy = 396 + catShiftY, rx = 42, ry = 28;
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
  const sleepCatInhale = warpSleepShifted(sleepCatRest, 1.5);
  const sleepCatExhale = warpSleepShifted(sleepCatRest, 2.8);
  void warpSleepingCatBreath;
  await saveRgba(sleepCatRest, path.join(layersDir, "04-cat/chair-sleeping/rest.png"));
  await saveRgba(sleepCatInhale, path.join(layersDir, "04-cat/chair-sleeping/anim-inhale.png"));
  await saveRgba(sleepCatExhale, path.join(layersDir, "04-cat/chair-sleeping/anim-exhale.png"));

  // =========================================================================
  // 6. 05-CHARACTER (chair-and-body, hands-rest, anim-blink, anim-fingers-0..3)
  // =========================================================================
  const chairAndBody = Buffer.alloc(W * H * 4, 0);
  const handsRest = Buffer.alloc(W * H * 4, 0);
  const wallRefDay = getPx(day, 648, 220);

  for (let y = 170; y <= 650; y++) {
    for (let x = 455; x <= 740; x++) {
      const [r, g, b] = getPx(day, x, y);
      if (y <= 372 && x >= 584) {
        if (y < 176) continue;
        let maxFgX = 632;
        if (y < 192) maxFgX = 626;
        else if (y < 236) maxFgX = 626;
        else if (y < 268) maxFgX = 632; // preserves 100% of nose, lips, and beard chin; stops cleanly at chin bottom y=268!
        else if (y < 306) maxFgX = 605;
        else if (y < 356) maxFgX = Math.round(605 + ((y - 306) / 50) * 10);
        else maxFgX = 614;
        if (x > maxFgX) continue;
        // Skip flat mauve wall pixels right next to nose/brow/collar/chest (especially y=340..372 above desk!)
        const dWall = Math.hypot(r - wallRefDay[0], g - wallRefDay[1], b - wallRefDay[2]);
        if (dWall < 24 && x >= 596 && y >= 340) continue;
        if (x > maxFgX - 10 && dWall < 20) continue;
      }

      if (y <= 372 && x < 570) {
        // Smooth linear left contour along hair, back of head, sweater back, and green chair backrest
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

      if (x >= 675 && y >= 375 && y <= 432) {
        if (!isPointInPolygons(x + 0.5, y + 0.5, STATIONARY_KEYBOARD_POLYGONS)) {
          const isHandSkin = r > 135 && g > 75 && b > 55 && r > g + 15;
          const isHandOutline = r < 95 && g < 65 && b < 55 && y >= 384 && y <= 424 && x <= 725;
          if (isHandSkin || isHandOutline) {
            setPx(handsRest, x, y, r, g, b, 255);
          }
        }
        continue;
      }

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

  const dayBaseDir = path.join(repoDir, "scenes/bases/autumn-day");
  const dayMeta = JSON.parse(await readFile(path.join(dayBaseDir, "meta.json"), "utf8"));

  const blinkCanvas = await sharp({
    create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([
      {
        input: path.join(dayBaseDir, "blink.png"),
        left: dayMeta.patches.blink.x,
        top: dayMeta.patches.blink.y,
      },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
  await writeFile(path.join(layersDir, "05-character/anim-blink.png"), blinkCanvas);

  for (let i = 0; i < 4; i++) {
    const fRaw = await sharp({
      create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([
        {
          input: path.join(dayBaseDir, `fingers-${i}.png`),
          left: dayMeta.patches.fingers.x,
          top: dayMeta.patches.fingers.y,
        },
      ])
      .ensureAlpha()
      .raw()
      .toBuffer();

    for (let y = 370; y < 436; y++) {
      for (let x = 595; x < 765; x++) {
        const idx = (y * W + x) * 4;
        if (isPointInPolygons(x + 0.5, y + 0.5, STATIONARY_KEYBOARD_POLYGONS)) {
          fRaw[idx] = 0; fRaw[idx + 1] = 0; fRaw[idx + 2] = 0; fRaw[idx + 3] = 0;
        } else if (fRaw[idx + 3] === 0 && handsRest[idx + 3] > 0 && x < 688) {
          fRaw[idx] = handsRest[idx];
          fRaw[idx + 1] = handsRest[idx + 1];
          fRaw[idx + 2] = handsRest[idx + 2];
          fRaw[idx + 3] = handsRest[idx + 3];
        }
      }
    }
    await saveRgba(fRaw, path.join(layersDir, `05-character/anim-fingers-${i}.png`));
  }

  // =========================================================================
  // 7. 06-FOREGROUND-DESK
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
  const v5Dir =
    process.argv[2] ??
    "/Users/fooli/.gemini/antigravity/brain/dd2fbc1b-3806-4dc8-80bc-15c36e457d7e/scratch/v5";
  const layersDir = process.argv[3] ?? path.resolve("scenes/master/layers");
  const repoDir = path.resolve(".");
  await isolateAllStructuralLayers({ v5Dir, layersDir, repoDir });
  console.log(`Isolated structural layers 01..06 into ${layersDir}`);
}
