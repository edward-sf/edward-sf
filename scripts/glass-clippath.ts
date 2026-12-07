import sharp from "sharp";
import type { Point } from "../src/types.js";

const DEFAULT_GLASS_SCALE = 0.7576099210822999;

interface DirectedEdge {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  used: boolean;
}

function pointKey(x: number, y: number): string {
  return `${x},${y}`;
}

function perpDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function rdpOpen(points: readonly Point[], epsilon: number): Point[] {
  if (points.length <= 2) return [...points];
  let maxDist = -1;
  let maxIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpDistance(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpOpen(points.slice(0, maxIdx + 1), epsilon);
    const right = rdpOpen(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function removeCollinear(points: readonly Point[]): Point[] {
  if (points.length <= 3) return [...points];
  const out: Point[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];
    const cross = (curr.x - prev.x) * (next.y - curr.y) - (curr.y - prev.y) * (next.x - curr.x);
    if (cross !== 0) {
      out.push(curr);
    }
  }
  return out;
}

function simplifyClosedPolygon(points: readonly Point[], epsilon: number): Point[] {
  const clean = removeCollinear(points);
  if (clean.length <= 4) return clean;
  // Find vertex farthest from clean[0] to split closed loop into two open chains
  let splitIdx = 1;
  let maxD = -1;
  for (let i = 1; i < clean.length; i++) {
    const d = Math.hypot(clean[i].x - clean[0].x, clean[i].y - clean[0].y);
    if (d > maxD) {
      maxD = d;
      splitIdx = i;
    }
  }
  const chainA = rdpOpen(clean.slice(0, splitIdx + 1), epsilon);
  const chainB = rdpOpen([...clean.slice(splitIdx), clean[0]], epsilon);
  return removeCollinear([...chainA.slice(0, -1), ...chainB.slice(0, -1)]);
}

function polygonArea(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function traceMaskLoops(mask: Uint8Array, width: number, height: number): Point[][] {
  const isOn = (x: number, y: number): boolean =>
    x >= 0 && x < width && y >= 0 && y < height && mask[y * width + x] === 1;

  // Emit directed boundary edges keeping foreground on the right (clockwise outer loops)
  const edges: DirectedEdge[] = [];
  const outgoing = new Map<string, DirectedEdge[]>();
  const addEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const e: DirectedEdge = { x0, y0, x1, y1, used: false };
    edges.push(e);
    const k = pointKey(x0, y0);
    const list = outgoing.get(k);
    if (list) list.push(e);
    else outgoing.set(k, [e]);
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isOn(x, y)) continue;
      if (!isOn(x, y - 1)) addEdge(x, y, x + 1, y); // top edge: right
      if (!isOn(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1); // right edge: down
      if (!isOn(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1); // bottom edge: left
      if (!isOn(x - 1, y)) addEdge(x, y + 1, x, y); // left edge: up
    }
  }

  const loops: Point[][] = [];
  for (const start of edges) {
    if (start.used) continue;
    const pts: Point[] = [];
    let curr: DirectedEdge | undefined = start;
    while (curr && !curr.used) {
      curr.used = true;
      pts.push({ x: curr.x0, y: curr.y0 });
      const candidates = outgoing.get(pointKey(curr.x1, curr.y1));
      if (!candidates) break;
      // Prefer right-turn / straight edge at checkerboard vertices for clean non-crossing loops
      const dx = curr.x1 - curr.x0;
      const dy = curr.y1 - curr.y0;
      let nextEdge: DirectedEdge | undefined;
      for (const c of candidates) {
        if (c.used) continue;
        if (!nextEdge) {
          nextEdge = c;
        } else {
          // Prefer turning right (dx*cdy - dy*cdx > 0)
          const cScore = dx * (c.y1 - c.y0) - dy * (c.x1 - c.x0);
          const nScore = dx * (nextEdge.y1 - nextEdge.y0) - dy * (nextEdge.x1 - nextEdge.x0);
          if (cScore > nScore) nextEdge = c;
        }
      }
      curr = nextEdge;
    }
    if (pts.length >= 3) {
      loops.push(pts);
    }
  }
  return loops;
}

export async function buildGlassClipPath(opts: {
  glassMaskPath: string;
  occluderPaths: string[];
  glassScale?: number;
  simplifyEpsilon?: number;
}): Promise<{ pathD: string; visibleGlassPixels: number }> {
  const glassScale = opts.glassScale ?? DEFAULT_GLASS_SCALE;
  const simplifyEpsilon = opts.simplifyEpsilon ?? 1.8;

  const glass = await sharp(opts.glassMaskPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height } = glass.info;
  const mask = new Uint8Array(width * height);

  for (let i = 0; i < width * height; i++) {
    if (glass.data[i * 4 + 3] >= 128) {
      mask[i] = 1;
    }
  }

  for (const occPath of opts.occluderPaths) {
    const occ = await sharp(occPath)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (occ.info.width !== width || occ.info.height !== height) {
      throw new Error(
        `Occluder dimensions mismatch (${occPath}): ${occ.info.width}x${occ.info.height}, expected ${width}x${height}`
      );
    }
    for (let i = 0; i < width * height; i++) {
      if (occ.data[i * 4 + 3] >= 128) {
        mask[i] = 0;
      }
    }
  }

  let visibleGlassPixels = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 1) visibleGlassPixels++;
  }
  if (visibleGlassPixels === 0) {
    throw new Error("No visible glass pixels remain after subtracting occluders");
  }

  const loops = traceMaskLoops(mask, width, height);
  const subpaths: string[] = [];

  for (const loop of loops) {
    // Drop tiny 1-2px noise islands
    if (polygonArea(loop) < 9) continue;
    const simplified = simplifyClosedPolygon(loop, simplifyEpsilon);
    if (simplified.length < 3) continue;
    const scaled = simplified.map((pt) => ({
      x: Math.round(pt.x / glassScale),
      y: Math.round(pt.y / glassScale),
    }));
    const d =
      `M${scaled[0].x} ${scaled[0].y}` +
      scaled
        .slice(1)
        .map((p) => `L${p.x} ${p.y}`)
        .join("") +
      "Z";
    subpaths.push(d);
  }

  if (subpaths.length === 0) {
    throw new Error("No visible glass contours remained after simplification");
  }

  return {
    pathD: subpaths.join(" "),
    visibleGlassPixels,
  };
}
