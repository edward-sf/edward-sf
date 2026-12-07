import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

export const BLUEPRINT = {
  width: 1344,
  height: 672,
  // Single back-wall plane: symmetric left & right window jambs meeting ONE continuous bottom sill
  window: {
    leftJambOuterX: 16,
    leftJambInnerX: 54,
    rightJambInnerX: 584,
    rightJambOuterX: 622,
    archTopY: 16,
    archSpringY: 164,
    sillTopY: 350,
    sillBottomY: 368,
    mullionV1X: 224,
    mullionV2X: 414,
    mullionH1Y: 164,
    mullionH2Y: 318,
    mullionThickness: 10,
  },
  credenza: {
    x0: 0,
    x1: 560,
    topY: 368,
    frontLipBottomY: 408,
  },
  desk: {
    backTopY: 368,
    frontWingX0: 632,
    frontWingX1: 936,
    frontWingTopY: 416,
    frontWingApronBottomY: 444,
    frontLeftLegX0: 642,
    frontLeftLegX1: 662,
    frontRightLegX0: 896,
    frontRightLegX1: 916,
    backRightLegX0: 852,
    backRightLegX1: 868,
    backRightLegBottomY: 590,
  },
  stationaryKeyboard: [
    { x: 734, y: 392 },
    { x: 814, y: 392 },
    { x: 830, y: 422 },
    { x: 742, y: 422 },
  ],
} as const;

export function buildBlueprintSvg(): string {
  const { width, height, window: win, credenza, desk } = BLUEPRINT;
  const cx = (win.leftJambInnerX + win.rightJambInnerX) / 2; // 319
  const rx = (win.rightJambInnerX - win.leftJambInnerX) / 2; // 265
  const ry = win.archSpringY - win.archTopY; // 148
  const outerRx = (win.rightJambOuterX - win.leftJambOuterX) / 2; // 303
  const outerRy = ry + 32;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <!-- 02 Room back wall & floor -->
  <rect x="0" y="0" width="${width}" height="528" fill="#4f4048"/>
  <rect x="0" y="528" width="${width}" height="14" fill="#3a2c32"/>
  <rect x="0" y="542" width="${width}" height="130" fill="#332325"/>
  <rect x="20" y="608" width="1304" height="64" fill="#5e322c" opacity="0.65"/>

  <!-- 02 Window outer frame + symmetric left & right jambs meeting ONE continuous bottom sill on back wall -->
  <path d="M${win.leftJambOuterX} ${win.sillTopY} V${win.archSpringY} A${outerRx} ${outerRy} 0 0 1 ${win.rightJambOuterX} ${win.archSpringY} V${win.sillTopY} Z" fill="#8b4d2b" stroke="#2d150b" stroke-width="3"/>
  <!-- 02 Chroma-green glass opening -->
  <path d="M${win.leftJambInnerX} ${win.sillTopY} V${win.archSpringY} A${rx} ${ry} 0 0 1 ${win.rightJambInnerX} ${win.archSpringY} V${win.sillTopY} Z" fill="#00ff00"/>
  <!-- 02 Window mullions (3x3) -->
  <rect x="${win.mullionV1X - 5}" y="18" width="10" height="${win.sillTopY - 18}" fill="#6e3a1f"/>
  <rect x="${win.mullionV2X - 5}" y="18" width="10" height="${win.sillTopY - 18}" fill="#6e3a1f"/>
  <rect x="${win.leftJambInnerX}" y="${win.mullionH1Y - 5}" width="${win.rightJambInnerX - win.leftJambInnerX}" height="10" fill="#6e3a1f"/>
  <rect x="${win.leftJambInnerX}" y="${win.mullionH2Y - 5}" width="${win.rightJambInnerX - win.leftJambInnerX}" height="10" fill="#6e3a1f"/>
  <!-- 02 Continuous horizontal bottom sill spanning FULL window width left-jamb to right-jamb -->
  <rect x="${win.leftJambOuterX - 6}" y="${win.sillTopY}" width="${win.rightJambOuterX - win.leftJambOuterX + 12}" height="${win.sillBottomY - win.sillTopY}" fill="#9e5b34" stroke="#2d150b" stroke-width="2"/>

  <!-- 02 Wall print & upper bookshelf -->
  <rect x="688" y="76" width="112" height="148" fill="#d9c6a3" stroke="#5c3520" stroke-width="6"/>
  <rect x="866" y="148" width="478" height="18" fill="#7c4424" stroke="#2d150b" stroke-width="2"/>
  <rect x="900" y="78" width="140" height="70" fill="#5e4b45" opacity="0.7"/>
  <rect x="1075" y="96" width="106" height="52" fill="#82563a"/>
  <rect x="1205" y="70" width="110" height="78" fill="#55704a"/>

  <!-- 03 Left built-in credenza (in front of window sill) + potted plant + sill books -->
  <polygon points="0,${credenza.topY} ${credenza.x1},${credenza.topY} ${credenza.x1},${credenza.frontLipBottomY} 0,${credenza.frontLipBottomY}" fill="#a86336" stroke="#2d150b" stroke-width="2"/>
  <rect x="0" y="${credenza.frontLipBottomY}" width="420" height="218" fill="#5b331d" stroke="#2d150b" stroke-width="2"/>
  <!-- Plant pot & leaves overlapping left jamb & sill -->
  <ellipse cx="98" cy="312" rx="74" ry="52" fill="#4f7c3c" opacity="0.75"/>
  <rect x="64" y="370" width="68" height="62" rx="8" fill="#b85d38"/>
  <!-- Stacked books -->
  <rect x="200" y="370" width="84" height="24" fill="#5c6c4e"/>

  <!-- 03 Main walnut desk back surface + open back-right leg (NO stretchers) -->
  <polygon points="560,${desk.backTopY} 900,${desk.backTopY} ${desk.frontWingX1},${desk.frontWingTopY} ${desk.frontWingX0},${desk.frontWingTopY}" fill="#b36d39" stroke="#2d150b" stroke-width="2"/>
  <rect x="${desk.backRightLegX0}" y="${desk.frontWingApronBottomY}" width="${desk.backRightLegX1 - desk.backRightLegX0}" height="${desk.backRightLegBottomY - desk.frontWingApronBottomY}" fill="#6e3c1f" stroke="#2d150b" stroke-width="2"/>

  <!-- 03 Desk props: lamp, keyboard, mouse, monitor, mug -->
  <ellipse cx="716" cy="276" rx="34" ry="20" fill="#c79444"/>
  <polygon points="734,392 814,392 830,422 742,422" fill="#d8cfc4" stroke="#333" stroke-width="2"/>
  <ellipse cx="792" cy="432" rx="22" ry="10" fill="#d8cfc4"/>
  <rect x="818" y="196" width="66" height="162" rx="4" fill="#9ea3a6" stroke="#333" stroke-width="2"/>
  <rect x="832" y="396" width="36" height="40" rx="4" fill="#4b8d8b"/>

  <!-- 03 Cognac armchair -->
  <rect x="960" y="256" width="376" height="340" rx="46" fill="#8b4725" stroke="#2d150b" stroke-width="3"/>

  <!-- 04 Cat slots (dashed outlines) -->
  <rect x="296" y="294" width="84" height="92" rx="14" fill="none" stroke="#ffdd00" stroke-width="2.5" stroke-dasharray="6 4"/>
  <text x="302" y="312" fill="#ffdd00" font-size="13" font-family="monospace">04 CAT DESK</text>
  <rect x="1068" y="362" width="142" height="78" rx="20" fill="none" stroke="#ffdd00" stroke-width="2.5" stroke-dasharray="6 4"/>
  <text x="1076" y="382" fill="#ffdd00" font-size="13" font-family="monospace">04 CAT CHAIR</text>

  <!-- 05 Character & slim green office chair (behind 06 foreground desk) -->
  <rect x="466" y="328" width="28" height="164" rx="12" fill="#46725a" stroke="#182a20" stroke-width="2"/>
  <ellipse cx="598" cy="236" rx="40" ry="48" fill="#d79b78" stroke="#3a1e12" stroke-width="2"/>
  <path d="M510 300 Q595 292 612 372 L695 398 L695 426 L580 434 L505 434 Z" fill="#b44f2a" stroke="#3a1609" stroke-width="2"/>
  <rect x="525" y="472" width="136" height="130" fill="#2e3f52" opacity="0.85"/>

  <!-- 06 Foreground desk front wing & open front legs (IN FRONT of programmer's legs!) -->
  <rect x="${desk.frontWingX0}" y="${desk.frontWingTopY}" width="${desk.frontWingX1 - desk.frontWingX0}" height="${desk.frontWingApronBottomY - desk.frontWingTopY}" fill="#c47a41" stroke="#2d150b" stroke-width="2.5"/>
  <rect x="${desk.frontLeftLegX0}" y="${desk.frontWingApronBottomY}" width="${desk.frontLeftLegX1 - desk.frontLeftLegX0}" height="${height - desk.frontWingApronBottomY}" fill="#9b5629" stroke="#2d150b" stroke-width="2.5"/>
  <rect x="${desk.frontRightLegX0}" y="${desk.frontWingApronBottomY}" width="${desk.frontRightLegX1 - desk.frontRightLegX0}" height="${height - desk.frontWingApronBottomY}" fill="#9b5629" stroke="#2d150b" stroke-width="2.5"/>

  <!-- Plane callout lines -->
  <line x1="0" y1="${win.sillBottomY}" x2="960" y2="${win.sillBottomY}" stroke="#00ffff" stroke-width="1.5" stroke-dasharray="8 4"/>
  <text x="640" y="${win.sillBottomY - 6}" fill="#00ffff" font-size="13" font-family="monospace">BACK WALL / SILL PLANE (y=${win.sillBottomY})</text>
  <text x="${cx - 110}" y="120" fill="#003300" font-size="16" font-weight="bold" font-family="monospace">01 SKY VIEW (CHROMA #00FF00)</text>
</svg>`;
}

export async function generateBlueprint(
  outputPath: string,
  emptyRoom = false
): Promise<string> {
  await mkdir(path.dirname(outputPath), { recursive: true });
  let svg = buildBlueprintSvg();
  if (emptyRoom) {
    // Strip character, cat slots, plant/books, and text callouts for clean empty-room generation guide
    svg = svg
      .replace(/<!-- 04 Cat slots[\s\S]*?<!-- 06 Foreground desk/, "<!-- 06 Foreground desk")
      .replace(/<!-- Plane callout lines[\s\S]*?<\/svg>/, "</svg>")
      .replace(/<!-- Plant pot[\s\S]*?<!-- 03 Main walnut desk/, "<!-- 03 Main walnut desk");
  }
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(outputPath);
  return outputPath;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const empty = process.argv.includes("--empty");
  const posArgs = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const out = posArgs[0] ?? path.resolve("scenes/master/layers/blueprint.png");
  await generateBlueprint(out, empty);
  console.log(`Blueprint (${empty ? "empty-room" : "full"}) written to ${out}`);
}
