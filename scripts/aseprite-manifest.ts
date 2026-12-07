import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import {
  SEASONS,
  TIMES_OF_DAY,
  type AmbientEffect,
  type Point,
  type Rect,
  type Season,
  type TimeOfDay,
} from "../src/types.js";

export const ASEPRITE_BLEND_MODES = [
  "normal",
  "multiply",
  "addition",
  "screen",
  "soft_light",
  "overlay",
] as const;

export type AsepriteBlendMode = (typeof ASEPRITE_BLEND_MODES)[number];
export type Polygon = readonly Point[];

export interface MasterLayerNode {
  name: string;
  path: string;
  type: "group" | "layer";
  file?: string;
  blendMode?: AsepriteBlendMode;
  opacity?: number;
  visibleByDefault?: boolean;
  children?: MasterLayerNode[];
}

export interface PoseToggle {
  name: string;
  show: string[];
  hide: string[];
}

export interface AnimationGroupDef {
  roi: Rect;
  threshold?: number;
  padding?: number;
  poses: PoseToggle[];
}

export interface MasterScenePreset {
  season: Season;
  timeOfDay: TimeOfDay;
  show: string[];
  hide?: string[];
  animations: {
    fingers: AnimationGroupDef;
    blink: AnimationGroupDef;
    cat: AnimationGroupDef;
  };
  meta: {
    title: string;
    desc: string;
    steamEnabled: boolean;
    ambient: AmbientEffect[];
    monitorMatrix: string;
    steamOrigin: Point;
    glassClipPath: string;
    glassScale?: number;
  };
}

export interface MasterManifest {
  canvas: { width: number; height: number };
  stationaryKeyboard: Polygon[];
  layers: MasterLayerNode[];
  scenes: Record<string, MasterScenePreset>;
}

const VALID_BLEND_MODES = new Set<string>(ASEPRITE_BLEND_MODES);
const VALID_SEASONS = new Set<string>(SEASONS);
const VALID_TODS = new Set<string>(TIMES_OF_DAY);

export function flattenLayerNodes(
  layers: readonly MasterLayerNode[]
): Map<string, MasterLayerNode> {
  const result = new Map<string, MasterLayerNode>();
  const walk = (nodes: readonly MasterLayerNode[]) => {
    for (const node of nodes) {
      if (result.has(node.path)) {
        throw new Error(`Duplicate layer path in master manifest: "${node.path}"`);
      }
      result.set(node.path, node);
      if (node.children) {
        walk(node.children);
      }
    }
  };
  walk(layers);
  return result;
}

function assertRect(value: unknown, label: string): void {
  if (!value || typeof value !== "object") {
    throw new Error(`Invalid rect for ${label}`);
  }
  const r = value as Partial<Rect>;
  if (
    !Number.isFinite(r.x) ||
    !Number.isFinite(r.y) ||
    !Number.isFinite(r.width) ||
    !Number.isFinite(r.height) ||
    (r.width as number) <= 0 ||
    (r.height as number) <= 0
  ) {
    throw new Error(`Invalid rect bounds for ${label}`);
  }
}

function validateLayerTree(nodes: unknown, seen: Set<string>, parentPath = ""): void {
  if (!Array.isArray(nodes)) {
    throw new Error("Master manifest layers must be an array");
  }
  for (const rawNode of nodes) {
    if (!rawNode || typeof rawNode !== "object") {
      throw new Error("Master manifest layer entry must be an object");
    }
    const node = rawNode as Partial<MasterLayerNode>;
    if (typeof node.name !== "string" || !node.name.trim()) {
      throw new Error("Layer node missing non-empty name");
    }
    if (node.name.includes("/")) {
      throw new Error(`Layer name "${node.name}" must not contain "/"`);
    }
    if (typeof node.path !== "string" || !node.path.trim()) {
      throw new Error(`Layer node "${node.name}" missing non-empty path`);
    }
    const expectedPath = parentPath ? `${parentPath}/${node.name}` : node.name;
    if (node.path !== expectedPath) {
      throw new Error(
        `Layer path mismatch for "${node.name}": got "${node.path}", expected "${expectedPath}"`
      );
    }
    if (seen.has(node.path)) {
      throw new Error(`Duplicate layer path in master manifest: "${node.path}"`);
    }
    seen.add(node.path);

    if (node.type !== "group" && node.type !== "layer") {
      throw new Error(`Invalid layer type "${String(node.type)}" at "${node.path}"`);
    }
    if (node.blendMode !== undefined && !VALID_BLEND_MODES.has(node.blendMode)) {
      throw new Error(
        `Invalid blendMode "${String(node.blendMode)}" at "${node.path}" (expected one of: ${ASEPRITE_BLEND_MODES.join(", ")})`
      );
    }
    if (
      node.opacity !== undefined &&
      (!Number.isFinite(node.opacity) || node.opacity < 0 || node.opacity > 255)
    ) {
      throw new Error(`Invalid opacity ${String(node.opacity)} at "${node.path}" (expected 0..255)`);
    }

    if (node.type === "layer") {
      if (typeof node.file !== "string" || !node.file.trim()) {
        throw new Error(`Leaf layer "${node.path}" missing file path`);
      }
    } else if (node.children !== undefined) {
      validateLayerTree(node.children, seen, node.path);
    }
  }
}

function assertLayerPathsExist(
  paths: unknown,
  layerMap: Map<string, MasterLayerNode>,
  context: string
): void {
  if (!Array.isArray(paths)) {
    throw new Error(`${context} must be an array of layer paths`);
  }
  for (const p of paths) {
    if (typeof p !== "string" || !layerMap.has(p)) {
      throw new Error(`Unknown layer path "${String(p)}" referenced in ${context}`);
    }
  }
}

export function validateMasterManifest(raw: unknown): MasterManifest {
  if (!raw || typeof raw !== "object") {
    throw new Error("Master manifest must be a JSON object");
  }
  const m = raw as Partial<MasterManifest>;

  if (
    !m.canvas ||
    typeof m.canvas !== "object" ||
    m.canvas.width !== 1344 ||
    m.canvas.height !== 672
  ) {
    throw new Error(
      `Master manifest canvas must be 1344x672, got ${m.canvas?.width}x${m.canvas?.height}`
    );
  }

  if (!Array.isArray(m.stationaryKeyboard) || m.stationaryKeyboard.length === 0) {
    throw new Error("Master manifest stationaryKeyboard must contain at least one polygon");
  }
  for (const [idx, poly] of m.stationaryKeyboard.entries()) {
    if (!Array.isArray(poly) || poly.length < 3) {
      throw new Error(`stationaryKeyboard[${idx}] must have at least 3 points`);
    }
    for (const pt of poly) {
      if (!pt || typeof pt !== "object" || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
        throw new Error(`stationaryKeyboard[${idx}] contains invalid point`);
      }
    }
  }

  const seenPaths = new Set<string>();
  validateLayerTree(m.layers, seenPaths);
  const layerMap = flattenLayerNodes(m.layers as MasterLayerNode[]);

  if (!m.scenes || typeof m.scenes !== "object") {
    throw new Error("Master manifest scenes must be an object");
  }

  for (const [sceneKey, preset] of Object.entries(m.scenes)) {
    if (!preset || typeof preset !== "object") {
      throw new Error(`Scene preset "${sceneKey}" must be an object`);
    }
    if (!VALID_SEASONS.has(preset.season) || !VALID_TODS.has(preset.timeOfDay)) {
      throw new Error(
        `Scene preset "${sceneKey}" has invalid season/timeOfDay (${String(preset.season)}/${String(preset.timeOfDay)})`
      );
    }
    assertLayerPathsExist(preset.show, layerMap, `scenes.${sceneKey}.show`);
    if (preset.hide !== undefined) {
      assertLayerPathsExist(preset.hide, layerMap, `scenes.${sceneKey}.hide`);
    }

    if (!preset.animations || typeof preset.animations !== "object") {
      throw new Error(`Scene preset "${sceneKey}" missing animations`);
    }
    for (const groupName of ["fingers", "blink", "cat"] as const) {
      const group = preset.animations[groupName];
      if (!group || typeof group !== "object") {
        throw new Error(`Scene preset "${sceneKey}" missing animations.${groupName}`);
      }
      assertRect(group.roi, `scenes.${sceneKey}.animations.${groupName}.roi`);
      if (!Array.isArray(group.poses)) {
        throw new Error(`scenes.${sceneKey}.animations.${groupName}.poses must be an array`);
      }
      for (const pose of group.poses) {
        if (!pose || typeof pose.name !== "string" || !pose.name.trim()) {
          throw new Error(`Invalid pose entry in scenes.${sceneKey}.animations.${groupName}`);
        }
        assertLayerPathsExist(
          pose.show,
          layerMap,
          `scenes.${sceneKey}.animations.${groupName}.${pose.name}.show`
        );
        assertLayerPathsExist(
          pose.hide,
          layerMap,
          `scenes.${sceneKey}.animations.${groupName}.${pose.name}.hide`
        );
      }
    }

    if (!preset.meta || typeof preset.meta !== "object") {
      throw new Error(`Scene preset "${sceneKey}" missing meta`);
    }
    for (const reqStr of ["title", "desc", "monitorMatrix", "glassClipPath"] as const) {
      if (typeof preset.meta[reqStr] !== "string" || !preset.meta[reqStr].trim()) {
        throw new Error(`Scene preset "${sceneKey}" meta.${reqStr} must be a non-empty string`);
      }
    }
    if (typeof preset.meta.steamEnabled !== "boolean") {
      throw new Error(`Scene preset "${sceneKey}" meta.steamEnabled must be a boolean`);
    }
    if (!Array.isArray(preset.meta.ambient)) {
      throw new Error(`Scene preset "${sceneKey}" meta.ambient must be an array`);
    }
    if (
      !preset.meta.steamOrigin ||
      !Number.isFinite(preset.meta.steamOrigin.x) ||
      !Number.isFinite(preset.meta.steamOrigin.y)
    ) {
      throw new Error(`Scene preset "${sceneKey}" meta.steamOrigin must have finite x/y`);
    }
  }

  return m as MasterManifest;
}

export async function loadMasterManifest(manifestPath: string): Promise<MasterManifest> {
  const raw = JSON.parse(await readFile(manifestPath, "utf8")) as unknown;
  return validateMasterManifest(raw);
}

function isPointInPolygon(x: number, y: number, polygon: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersects =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

export function isPointInPolygons(
  x: number,
  y: number,
  polygons: readonly Polygon[]
): boolean {
  for (const poly of polygons) {
    if (isPointInPolygon(x, y, poly)) {
      return true;
    }
  }
  return false;
}

export async function maskStationaryKeyboardCanvas(
  pngPath: string,
  patchRect: Rect,
  polygons: readonly Polygon[]
): Promise<number> {
  const { data, info } = await sharp(pngPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let masked = 0;
  for (let py = 0; py < info.height; py++) {
    const cy = patchRect.y + py + 0.5;
    for (let px = 0; px < info.width; px++) {
      const idx = (py * info.width + px) * 4;
      if (data[idx + 3] === 0) continue;
      const cx = patchRect.x + px + 0.5;
      if (isPointInPolygons(cx, cy, polygons)) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        masked++;
      }
    }
  }

  if (masked > 0) {
    const outBuf = await sharp(data, {
      raw: { width: info.width, height: info.height, channels: 4 },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    await writeFile(pngPath, outBuf);
  }

  return masked;
}
