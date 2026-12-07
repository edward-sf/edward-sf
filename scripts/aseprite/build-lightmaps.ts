import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  validateMasterManifest,
  type MasterLayerNode,
  type MasterManifest,
} from "../aseprite-manifest.js";
import { buildGlassClipPath } from "../glass-clippath.js";
import { STATIONARY_KEYBOARD_POLYGONS } from "./isolate-layers.js";

const W = 1344;
const H = 672;
const GLASS_SCALE = 0.7576099210822999;

// Brass desk lamp bulb center in canonical day coordinates
const LAMP_X = 684;
const LAMP_Y = 297;

function clamp(v: number, lo = 0, hi = 255): number {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

async function loadAlpha(filePath: string): Promise<Uint8Array> {
  const raw = await sharp(filePath).ensureAlpha().raw().toBuffer();
  const out = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    out[i] = raw[i * 4 + 3];
  }
  return out;
}

async function saveRgba(buf: Buffer, outPath: string): Promise<void> {
  await mkdir(path.dirname(outPath), { recursive: true });
  await sharp(buf, { raw: { width: W, height: H, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toFile(outPath);
}

/**
 * Computes a soft radial/directional lamp illumination field in [0..1] centered at the brass banker lamp bulb.
 * Physically respects the opaque brass shade above the bulb (soft upward bounce only, strong downward/side cone).
 */
function lampField(x: number, y: number): number {
  const dx = x - LAMP_X;
  const dy = y - LAMP_Y;
  // Smoothly interpolate horizontal/vertical cone radii across dy=0 so there is ZERO horizontal seam!
  const t = smoothstep(-50, 50, dy);
  const rx = 145 + (255 - 145) * t;
  const ry = 100 + (185 - 100) * t;
  const r = Math.hypot(dx / rx, dy / ry);
  let cone = Math.pow(Math.max(0, 1 - r), 1.65);

  // Shade blocks direct harsh beam straight upward above bulb, keeping smooth soft upward wall bounce
  const upFade = 1 - smoothstep(-5, -72, dy) * 0.68;
  cone *= upFade;

  // Extra warm desktop & face focus right under the lamp shade (y=290..435, x=590..830)
  const deskFocus = Math.pow(Math.max(0, 1 - Math.hypot((x - 695) / 145, (y - 365) / 88)), 1.5);
  return Math.min(1, cone * 0.85 + deskFocus * 0.45);
}

/**
 * Computes a soft directional window-rim illumination field in [0..1] along the inner window arch,
 * mullions, left plant leaves, sitting cat back, and programmer's back/hair facing the window.
 */
function windowRimField(x: number, y: number, glassDist: Float32Array): number {
  const d = glassDist[y * W + x];
  // Strongest within 1..28px of an open glass pane, gently falling off across the room toward x=720
  const nearRim = Math.exp(-d / 16);
  const leftRoomBias = 1 - smoothstep(420, 920, x);
  return Math.min(1, nearRim * 0.78 + leftRoomBias * 0.22 * (1 - smoothstep(380, 560, y)));
}

/**
 * Approximate Euclidean distance from each pixel to the nearest glass pixel (2-pass Chamfer distance).
 */
function computeDistanceToGlass(glassAlpha: Uint8Array): Float32Array {
  const dist = new Float32Array(W * H);
  const INF = 1e6;
  for (let i = 0; i < W * H; i++) {
    dist[i] = glassAlpha[i] >= 128 ? 0 : INF;
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let d = dist[i];
      if (x > 0) d = Math.min(d, dist[i - 1] + 1);
      if (y > 0) d = Math.min(d, dist[i - W] + 1);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - W - 1] + 1.414);
      if (x + 1 < W && y > 0) d = Math.min(d, dist[i - W + 1] + 1.414);
      dist[i] = d;
    }
  }
  for (let y = H - 1; y >= 0; y--) {
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x;
      let d = dist[i];
      if (x + 1 < W) d = Math.min(d, dist[i + 1] + 1);
      if (y + 1 < H) d = Math.min(d, dist[i + W] + 1);
      if (x + 1 < W && y + 1 < H) d = Math.min(d, dist[i + W + 1] + 1.414);
      if (x > 0 && y + 1 < H) d = Math.min(d, dist[i + W - 1] + 1.414);
      dist[i] = d;
    }
  }
  return dist;
}

interface MoodLightingConfig {
  tod: "dawn" | "day" | "dusk" | "night";
  hasSittingCat: boolean;
  hasLamp: boolean;
  // Ambient MULTIPLY colors (0..255): deep room shadow -> near-window fill -> near-lamp lift
  ambientDeep: [number, number, number];
  ambientWindow: [number, number, number];
  ambientLampLift: [number, number, number];
  // Lamp ADDITION bounce peak color
  lampAddRgb: [number, number, number];
  lampAddStrength: number;
  // Window rim SCREEN color
  rimScreenRgb: [number, number, number];
  rimScreenStrength: number;
}

const MOOD_CONFIGS: MoodLightingConfig[] = [
  {
    tod: "dawn",
    hasSittingCat: true,
    hasLamp: true,
    ambientDeep: [192, 184, 214],
    ambientWindow: [232, 214, 232],
    ambientLampLift: [244, 224, 212],
    lampAddRgb: [165, 96, 42],
    lampAddStrength: 0.72,
    rimScreenRgb: [145, 118, 138],
    rimScreenStrength: 0.55,
  },
  {
    tod: "day",
    hasSittingCat: false,
    hasLamp: false,
    ambientDeep: [242, 240, 242],
    ambientWindow: [255, 254, 252],
    ambientLampLift: [252, 250, 248],
    lampAddRgb: [0, 0, 0],
    lampAddStrength: 0,
    rimScreenRgb: [110, 122, 128],
    rimScreenStrength: 0.32,
  },
  {
    tod: "dusk",
    hasSittingCat: true,
    hasLamp: true,
    ambientDeep: [174, 134, 148],
    ambientWindow: [228, 178, 152],
    ambientLampLift: [242, 198, 162],
    lampAddRgb: [196, 110, 38],
    lampAddStrength: 0.85,
    rimScreenRgb: [175, 110, 72],
    rimScreenStrength: 0.62,
  },
  {
    tod: "night",
    hasSittingCat: false,
    hasLamp: true,
    ambientDeep: [76, 86, 124],
    ambientWindow: [94, 112, 154],
    ambientLampLift: [176, 142, 122],
    lampAddRgb: [232, 124, 34],
    lampAddStrength: 1.0,
    rimScreenRgb: [72, 108, 158],
    rimScreenStrength: 0.48,
  },
];

export async function buildAllLightmapsAndManifest(opts: {
  layersDir: string;
  manifestOutPath: string;
}): Promise<MasterManifest> {
  const { layersDir, manifestOutPath } = opts;

  const glassAlpha = await loadAlpha(path.join(layersDir, "02-room-shell/glass-mask.png"));
  const deskPropsAlpha = await loadAlpha(path.join(layersDir, "03-midground-furniture/desk-props.png"));
  const sitCatAlpha = await loadAlpha(path.join(layersDir, "04-cat/desk-sitting/rest.png"));
  const charAlpha = await loadAlpha(path.join(layersDir, "05-character/chair-and-body.png"));
  const handsAlpha = await loadAlpha(path.join(layersDir, "05-character/hands-rest.png"));

  const glassDist = computeDistanceToGlass(glassAlpha);

  for (const cfg of MOOD_CONFIGS) {
    const multBuf = Buffer.alloc(W * H * 4, 0);
    const lampBuf = Buffer.alloc(W * H * 4, 0);
    const rimBuf = Buffer.alloc(W * H * 4, 0);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        // Interior alpha: 1 everywhere EXCEPT unobstructed exterior glass panes!
        const isOccludedGlass =
          deskPropsAlpha[i] >= 128 ||
          charAlpha[i] >= 128 ||
          handsAlpha[i] >= 128 ||
          (cfg.hasSittingCat && sitCatAlpha[i] >= 128);
        const isExteriorSky = glassAlpha[i] >= 128 && !isOccludedGlass;
        if (isExteriorSky) continue;

        const lf = cfg.hasLamp ? lampField(x, y) : 0;
        const wf = windowRimField(x, y, glassDist);

        // 1. Ambient MULTIPLY pass (interpolated smoothly between deep shadow, window bounce, and lamp lift)
        const baseR = cfg.ambientDeep[0] * (1 - wf * 0.6) + cfg.ambientWindow[0] * (wf * 0.6);
        const baseG = cfg.ambientDeep[1] * (1 - wf * 0.6) + cfg.ambientWindow[1] * (wf * 0.6);
        const baseB = cfg.ambientDeep[2] * (1 - wf * 0.6) + cfg.ambientWindow[2] * (wf * 0.6);

        const mR = baseR * (1 - lf) + cfg.ambientLampLift[0] * lf;
        const mG = baseG * (1 - lf) + cfg.ambientLampLift[1] * lf;
        const mB = baseB * (1 - lf) + cfg.ambientLampLift[2] * lf;

        multBuf[i * 4] = clamp(mR);
        multBuf[i * 4 + 1] = clamp(mG);
        multBuf[i * 4 + 2] = clamp(mB);
        multBuf[i * 4 + 3] = 255;

        // 2. Lamp bounce ADDITION pass (warm tungsten pool — masked off far-left credenza & sky)
        if (cfg.hasLamp && lf > 0.01) {
          // Attenuate lamp bounce behind programmer's back (x < 570) so it lights his front, face, hands, desk, and right jamb naturally!
          const frontMask = smoothstep(540, 615, x);
          const s = lf * cfg.lampAddStrength * (0.18 + 0.82 * frontMask);
          lampBuf[i * 4] = clamp(cfg.lampAddRgb[0] * s);
          lampBuf[i * 4 + 1] = clamp(cfg.lampAddRgb[1] * s);
          lampBuf[i * 4 + 2] = clamp(cfg.lampAddRgb[2] * s);
          lampBuf[i * 4 + 3] = 255;
        }

        // 3. Window rim SCREEN pass (subtle directional light along inner arch, plant leaves, cat rim, hair)
        if (wf > 0.02) {
          const rs = wf * cfg.rimScreenStrength;
          rimBuf[i * 4] = clamp(cfg.rimScreenRgb[0] * rs);
          rimBuf[i * 4 + 1] = clamp(cfg.rimScreenRgb[1] * rs);
          rimBuf[i * 4 + 2] = clamp(cfg.rimScreenRgb[2] * rs);
          rimBuf[i * 4 + 3] = 255;
        }
      }
    }

    const dir = path.join(layersDir, "07-lighting", cfg.tod);
    await saveRgba(multBuf, path.join(dir, "ambient-multiply.png"));
    if (cfg.hasLamp) {
      await saveRgba(lampBuf, path.join(dir, "lamp-bounce-add.png"));
    }
    await saveRgba(rimBuf, path.join(dir, "window-rim-screen.png"));
  }

  // Derive exact #glass SVG clipPaths for both cat variants from real RGBA layers!
  const glassMaskPath = path.join(layersDir, "02-room-shell/glass-mask.png");
  const baseOccluders = [
    path.join(layersDir, "03-midground-furniture/desk-props.png"),
    path.join(layersDir, "05-character/chair-and-body.png"),
  ];
  const glassWithCat = await buildGlassClipPath({
    glassMaskPath,
    occluderPaths: [...baseOccluders, path.join(layersDir, "04-cat/desk-sitting/rest.png")],
    glassScale: GLASS_SCALE,
    simplifyEpsilon: 1.8,
  });
  const glassOpen = await buildGlassClipPath({
    glassMaskPath,
    occluderPaths: baseOccluders,
    glassScale: GLASS_SCALE,
    simplifyEpsilon: 1.8,
  });

  // Complete bottom-to-top canonical layer stack for desk-scene.aseprite
  const layers: MasterLayerNode[] = [
    {
      name: "01-sky-view",
      path: "01-sky-view",
      type: "group",
      children: [
        { name: "autumn-dawn", path: "01-sky-view/autumn-dawn", type: "layer", file: "layers/01-sky-view/autumn-dawn.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
        { name: "autumn-day", path: "01-sky-view/autumn-day", type: "layer", file: "layers/01-sky-view/autumn-day.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
        { name: "autumn-dusk", path: "01-sky-view/autumn-dusk", type: "layer", file: "layers/01-sky-view/autumn-dusk.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
        { name: "autumn-night", path: "01-sky-view/autumn-night", type: "layer", file: "layers/01-sky-view/autumn-night.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
      ],
    },
    {
      name: "02-room-shell",
      path: "02-room-shell",
      type: "group",
      children: [
        { name: "room-wall-and-floor", path: "02-room-shell/room-wall-and-floor", type: "layer", file: "layers/02-room-shell/room-wall-and-floor.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
        { name: "window-frame-and-sill", path: "02-room-shell/window-frame-and-sill", type: "layer", file: "layers/02-room-shell/window-frame-and-sill.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
      ],
    },
    {
      name: "03-midground-furniture",
      path: "03-midground-furniture",
      type: "group",
      children: [
        { name: "armchair", path: "03-midground-furniture/armchair", type: "layer", file: "layers/03-midground-furniture/armchair.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
        { name: "desk-and-credenza", path: "03-midground-furniture/desk-and-credenza", type: "layer", file: "layers/03-midground-furniture/desk-and-credenza.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
        { name: "desk-props", path: "03-midground-furniture/desk-props", type: "layer", file: "layers/03-midground-furniture/desk-props.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
        { name: "lamp-bulb-on", path: "03-midground-furniture/lamp-bulb-on", type: "layer", file: "layers/03-midground-furniture/lamp-bulb-on.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
      ],
    },
    {
      name: "04-cat",
      path: "04-cat",
      type: "group",
      children: [
        {
          name: "desk-sitting",
          path: "04-cat/desk-sitting",
          type: "group",
          visibleByDefault: false,
          children: [
            { name: "rest", path: "04-cat/desk-sitting/rest", type: "layer", file: "layers/04-cat/desk-sitting/rest.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
            { name: "anim-inhale", path: "04-cat/desk-sitting/anim-inhale", type: "layer", file: "layers/04-cat/desk-sitting/anim-inhale.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
            { name: "anim-exhale", path: "04-cat/desk-sitting/anim-exhale", type: "layer", file: "layers/04-cat/desk-sitting/anim-exhale.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
          ],
        },
        {
          name: "chair-sleeping",
          path: "04-cat/chair-sleeping",
          type: "group",
          visibleByDefault: true,
          children: [
            { name: "rest", path: "04-cat/chair-sleeping/rest", type: "layer", file: "layers/04-cat/chair-sleeping/rest.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
            { name: "anim-inhale", path: "04-cat/chair-sleeping/anim-inhale", type: "layer", file: "layers/04-cat/chair-sleeping/anim-inhale.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
            { name: "anim-exhale", path: "04-cat/chair-sleeping/anim-exhale", type: "layer", file: "layers/04-cat/chair-sleeping/anim-exhale.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
          ],
        },
      ],
    },
    {
      name: "05-character",
      path: "05-character",
      type: "group",
      children: [
        { name: "chair-and-body", path: "05-character/chair-and-body", type: "layer", file: "layers/05-character/chair-and-body.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
        { name: "hands-rest", path: "05-character/hands-rest", type: "layer", file: "layers/05-character/hands-rest.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
        { name: "anim-blink", path: "05-character/anim-blink", type: "layer", file: "layers/05-character/anim-blink.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
        { name: "anim-fingers-0", path: "05-character/anim-fingers-0", type: "layer", file: "layers/05-character/anim-fingers-0.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
        { name: "anim-fingers-1", path: "05-character/anim-fingers-1", type: "layer", file: "layers/05-character/anim-fingers-1.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
        { name: "anim-fingers-2", path: "05-character/anim-fingers-2", type: "layer", file: "layers/05-character/anim-fingers-2.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
        { name: "anim-fingers-3", path: "05-character/anim-fingers-3", type: "layer", file: "layers/05-character/anim-fingers-3.png", blendMode: "normal", opacity: 255, visibleByDefault: false },
      ],
    },
    {
      name: "06-foreground-desk",
      path: "06-foreground-desk",
      type: "group",
      children: [
        { name: "desk-contact-shadow", path: "06-foreground-desk/desk-contact-shadow", type: "layer", file: "layers/06-foreground-desk/desk-contact-shadow.png", blendMode: "multiply", opacity: 200, visibleByDefault: true },
        { name: "desk-front-wing", path: "06-foreground-desk/desk-front-wing", type: "layer", file: "layers/06-foreground-desk/desk-front-wing.png", blendMode: "normal", opacity: 255, visibleByDefault: true },
      ],
    },
    {
      name: "07-lighting",
      path: "07-lighting",
      type: "group",
      children: [
        {
          name: "dawn",
          path: "07-lighting/dawn",
          type: "group",
          visibleByDefault: false,
          children: [
            { name: "ambient-multiply", path: "07-lighting/dawn/ambient-multiply", type: "layer", file: "layers/07-lighting/dawn/ambient-multiply.png", blendMode: "multiply", opacity: 255, visibleByDefault: true },
            { name: "lamp-bounce-add", path: "07-lighting/dawn/lamp-bounce-add", type: "layer", file: "layers/07-lighting/dawn/lamp-bounce-add.png", blendMode: "addition", opacity: 215, visibleByDefault: true },
            { name: "window-rim-screen", path: "07-lighting/dawn/window-rim-screen", type: "layer", file: "layers/07-lighting/dawn/window-rim-screen.png", blendMode: "screen", opacity: 92, visibleByDefault: true },
          ],
        },
        {
          name: "day",
          path: "07-lighting/day",
          type: "group",
          visibleByDefault: true,
          children: [
            { name: "ambient-multiply", path: "07-lighting/day/ambient-multiply", type: "layer", file: "layers/07-lighting/day/ambient-multiply.png", blendMode: "multiply", opacity: 255, visibleByDefault: true },
            { name: "window-rim-screen", path: "07-lighting/day/window-rim-screen", type: "layer", file: "layers/07-lighting/day/window-rim-screen.png", blendMode: "screen", opacity: 85, visibleByDefault: true },
          ],
        },
        {
          name: "dusk",
          path: "07-lighting/dusk",
          type: "group",
          visibleByDefault: false,
          children: [
            { name: "ambient-multiply", path: "07-lighting/dusk/ambient-multiply", type: "layer", file: "layers/07-lighting/dusk/ambient-multiply.png", blendMode: "multiply", opacity: 255, visibleByDefault: true },
            { name: "lamp-bounce-add", path: "07-lighting/dusk/lamp-bounce-add", type: "layer", file: "layers/07-lighting/dusk/lamp-bounce-add.png", blendMode: "addition", opacity: 230, visibleByDefault: true },
            { name: "window-rim-screen", path: "07-lighting/dusk/window-rim-screen", type: "layer", file: "layers/07-lighting/dusk/window-rim-screen.png", blendMode: "screen", opacity: 102, visibleByDefault: true },
          ],
        },
        {
          name: "night",
          path: "07-lighting/night",
          type: "group",
          visibleByDefault: false,
          children: [
            { name: "ambient-multiply", path: "07-lighting/night/ambient-multiply", type: "layer", file: "layers/07-lighting/night/ambient-multiply.png", blendMode: "multiply", opacity: 255, visibleByDefault: true },
            { name: "lamp-bounce-add", path: "07-lighting/night/lamp-bounce-add", type: "layer", file: "layers/07-lighting/night/lamp-bounce-add.png", blendMode: "addition", opacity: 255, visibleByDefault: true },
            { name: "window-rim-screen", path: "07-lighting/night/window-rim-screen", type: "layer", file: "layers/07-lighting/night/window-rim-screen.png", blendMode: "screen", opacity: 95, visibleByDefault: true },
          ],
        },
      ],
    },
  ];

  const commonShow = [
    "02-room-shell/room-wall-and-floor",
    "02-room-shell/window-frame-and-sill",
    "03-midground-furniture/armchair",
    "03-midground-furniture/desk-and-credenza",
    "03-midground-furniture/desk-props",
    "05-character/chair-and-body",
    "05-character/hands-rest",
    "06-foreground-desk/desk-contact-shadow",
    "06-foreground-desk/desk-front-wing",
  ];

  const fingersAnim = {
    roi: { x: 590, y: 365, width: 180, height: 74 },
    threshold: 14,
    padding: 2,
    poses: [0, 1, 2, 3].map((i) => ({
      name: `fingers-${i}`,
      show: [`05-character/anim-fingers-${i}`],
      hide: ["05-character/hands-rest"],
    })),
  };

  const blinkAnim = {
    roi: { x: 595, y: 222, width: 28, height: 24 },
    threshold: 10,
    padding: 1,
    poses: [{ name: "blink", show: ["05-character/anim-blink"], hide: [] }],
  };

  const sitCatAnim = {
    roi: { x: 324, y: 348, width: 70, height: 72 },
    threshold: 10,
    padding: 2,
    poses: [
      { name: "cat-inhale", show: ["04-cat/desk-sitting/anim-inhale"], hide: ["04-cat/desk-sitting/rest"] },
      { name: "cat-exhale", show: ["04-cat/desk-sitting/anim-exhale"], hide: ["04-cat/desk-sitting/rest"] },
    ],
  };

  const sleepCatAnim = {
    roi: { x: 1096, y: 362, width: 104, height: 74 },
    threshold: 8,
    padding: 2,
    poses: [
      { name: "cat-inhale", show: ["04-cat/chair-sleeping/anim-inhale"], hide: ["04-cat/chair-sleeping/rest"] },
      { name: "cat-exhale", show: ["04-cat/chair-sleeping/anim-exhale"], hide: ["04-cat/chair-sleeping/rest"] },
    ],
  };

  const monitorMatrix = "matrix(.29 -.035 0 .85 1060 376)";
  const steamOrigin = { x: 1076, y: 535 };

  const manifest: MasterManifest = {
    canvas: { width: W, height: H },
    stationaryKeyboard: STATIONARY_KEYBOARD_POLYGONS,
    layers,
    scenes: {
      "autumn-dawn": {
        season: "autumn",
        timeOfDay: "dawn",
        show: [
          "01-sky-view/autumn-dawn",
          ...commonShow,
          "03-midground-furniture/lamp-bulb-on",
          "04-cat/desk-sitting/rest",
          "07-lighting/dawn",
        ],
        animations: { fingers: fingersAnim, blink: blinkAnim, cat: sitCatAnim },
        meta: {
          title: "The window seat — Autumn Dawn",
          desc: "A bearded programmer in a rust sweater types at a walnut desk by warm lamplight as a misty peach-and-lavender sunrise breaks over the mountain town and a tuxedo cat sits on the desk watching birds glide past the window.",
          steamEnabled: true,
          ambient: ["birds", "leaves"],
          monitorMatrix,
          steamOrigin,
          glassClipPath: glassWithCat.pathD,
        },
      },
      "autumn-day": {
        season: "autumn",
        timeOfDay: "day",
        show: [
          "01-sky-view/autumn-day",
          ...commonShow,
          "04-cat/chair-sleeping/rest",
          "07-lighting/day",
        ],
        animations: { fingers: fingersAnim, blink: blinkAnim, cat: sleepCatAnim },
        meta: {
          title: "The window seat — Autumn Day",
          desc: "A bearded programmer in a rust sweater types at a sunlit walnut desk under a crisp blue autumn sky with drifting clouds and leaves while a tuxedo cat sleeps on a cognac armchair.",
          steamEnabled: true,
          ambient: ["clouds", "leaves"],
          monitorMatrix,
          steamOrigin,
          glassClipPath: glassOpen.pathD,
        },
      },
      "autumn-dusk": {
        season: "autumn",
        timeOfDay: "dusk",
        show: [
          "01-sky-view/autumn-dusk",
          ...commonShow,
          "03-midground-furniture/lamp-bulb-on",
          "04-cat/desk-sitting/rest",
          "07-lighting/dusk",
        ],
        animations: { fingers: fingersAnim, blink: blinkAnim, cat: sitCatAnim },
        meta: {
          title: "The window seat — Autumn Dusk",
          desc: "A bearded programmer in a rust sweater types at a walnut desk at sunset by warm lamplight while a tuxedo cat sits on the desk watching birds glide past the mountain town and steam rises from a mug.",
          steamEnabled: true,
          ambient: ["birds", "leaves"],
          monitorMatrix,
          steamOrigin,
          glassClipPath: glassWithCat.pathD,
        },
      },
      "autumn-night": {
        season: "autumn",
        timeOfDay: "night",
        show: [
          "01-sky-view/autumn-night",
          ...commonShow,
          "03-midground-furniture/lamp-bulb-on",
          "04-cat/chair-sleeping/rest",
          "07-lighting/night",
        ],
        animations: { fingers: fingersAnim, blink: blinkAnim, cat: sleepCatAnim },
        meta: {
          title: "The window seat — Autumn Night",
          desc: "A bearded programmer in a rust sweater types by warm desk lamplight at night while a tuxedo cat sleeps on a cognac armchair and stars twinkle over the lit mountain town.",
          steamEnabled: true,
          ambient: ["stars"],
          monitorMatrix,
          steamOrigin,
          glassClipPath: glassOpen.pathD,
        },
      },
    },
  };

  validateMasterManifest(manifest);
  await mkdir(path.dirname(manifestOutPath), { recursive: true });
  await writeFile(manifestOutPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  return manifest;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const layersDir = process.argv[2] ?? path.resolve("scenes/master/layers");
  const manifestOutPath = process.argv[3] ?? path.resolve("scenes/master/manifest.json");
  await buildAllLightmapsAndManifest({ layersDir, manifestOutPath });
  console.log(`Built 07-lighting passes and validated ${manifestOutPath}`);
}
