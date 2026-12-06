export const SEASONS = ["spring", "summer", "autumn", "winter"] as const;
export type Season = (typeof SEASONS)[number];

export const TIMES_OF_DAY = ["dawn", "day", "dusk", "night"] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];

export const HOLIDAYS = ["halloween", "thanksgiving", "christmas"] as const;
export type Holiday = (typeof HOLIDAYS)[number];

export type SceneKey = `${Season}-${TimeOfDay}` | `${Season}-${TimeOfDay}-${Holiday}`;

export type SceneStatus = "draft" | "workshopped" | "ready";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface AnchorSlots {
  windowArch: Point;
  windowsill: Point;
  shelf: Point;
  deskProp: Point;
  catCorner: Point;
}

export interface PatchLayout {
  fingers: Rect;
  blink: Rect;
  cat: Rect;
}

export type AmbientEffect =
  | "stars"
  | "birds"
  | "snow"
  | "leaves"
  | "petals"
  | "fireflies"
  | "clouds";

export interface SceneDefaults {
  width: number;
  height: number;
  viewBox: string;
  glassClipPath: string;
  glassScale: number;
  patches: PatchLayout;
  monitorMatrix: string;
  steamOrigin: Point;
  anchors: AnchorSlots;
}

export interface SceneMeta {
  title?: string;
  desc?: string;
  steamEnabled?: boolean;
  ambient?: AmbientEffect[];
  patches?: Partial<PatchLayout>;
  glassClipPath?: string;
  glassScale?: number;
  monitorMatrix?: string;
  steamOrigin?: Point;
  anchors?: Partial<AnchorSlots>;
}

export interface RegistryEntry {
  season: Season;
  timeOfDay: TimeOfDay;
  status: SceneStatus;
}

export interface Registry {
  defaults: SceneDefaults;
  scenes: RegistryEntry[];
  holidays: Holiday[];
}

export interface OverlayAssetRef {
  anchor: keyof AnchorSlots;
  offset?: Point;
  width: number;
  height: number;
  files: Partial<Record<TimeOfDay, string>> & { default?: string };
}

export interface OverlayDef {
  holiday: Holiday;
  seasons: Season[];
  windowSvg?: string;
  interiorSvg?: string;
  css?: string;
  rasterProps?: OverlayAssetRef[];
}

export interface ManifestEntry {
  key: SceneKey;
  file: string;
  bytes: number;
  hash: string;
}

export interface Manifest {
  buildHash: string;
  scenes: Record<string, ManifestEntry>;
}
