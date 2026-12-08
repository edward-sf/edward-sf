import { describe, it, expect } from "vitest";
import { cp, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildAllScenes, compileScene, MAX_SVG_BYTES } from "../src/compiler.js";
import type { OverlayDef, Registry } from "../src/types.js";

describe("SVG compiler", () => {
  it("compiles all ready scenes deterministically under 600 KB with self-contained URIs and reduced-motion CSS", async () => {
    const out1 = await mkdtemp(path.join(tmpdir(), "desk-build-1-"));
    const out2 = await mkdtemp(path.join(tmpdir(), "desk-build-2-"));
    const registry = JSON.parse(
      await readFile(path.resolve("scenes", "registry.json"), "utf8")
    ) as Registry;
    const readyScenes = registry.scenes.filter((s) => s.status === "ready");
    const overlays: OverlayDef[] = [];
    try {
      for (const dir of await readdir(path.resolve("scenes", "holidays"))) {
        try {
          overlays.push(
            JSON.parse(
              await readFile(path.resolve("scenes", "holidays", dir, "overlay.json"), "utf8")
            ) as OverlayDef
          );
        } catch {
          // ignore non-overlay directories
        }
      }
    } catch {
      // no holidays dir
    }
    const expectedKeys = readyScenes
      .flatMap((s) => [
        `${s.season}-${s.timeOfDay}`,
        ...overlays
          .filter((o) => o.seasons.includes(s.season))
          .map((o) => `${s.season}-${s.timeOfDay}-${o.holiday}`),
      ])
      .sort();

    const m1 = await buildAllScenes(path.resolve("scenes"), out1);
    const m2 = await buildAllScenes(path.resolve("scenes"), out2);

    expect(Object.keys(m1.scenes).sort()).toEqual(expectedKeys);
    expect(m1.buildHash).toBe(m2.buildHash);

    for (const key of expectedKeys) {
      const svg1 = await readFile(path.join(out1, `${key}.svg`), "utf8");
      const svg2 = await readFile(path.join(out2, `${key}.svg`), "utf8");
      expect(svg1).toBe(svg2);
      expect(Buffer.byteLength(svg1, "utf8")).toBeLessThanOrEqual(MAX_SVG_BYTES);
      expect(svg1).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg1).toContain('<title id="title">');
      expect(svg1).toContain('<desc id="desc">');
      expect(svg1).toContain("prefers-reduced-motion:reduce");
      expect(svg1).not.toContain("<script");
      expect(svg1).not.toMatch(/href="https?:\/\//);
      expect(svg1).toContain("data:image/webp;base64,");
      expect(svg1).toContain("data:image/png;base64,");
    }

    // Single time-of-day mood: autumn-dusk must not embed nightfall crossfade
    const duskSvg = await readFile(path.join(out1, "autumn-dusk.svg"), "utf8");
    expect(duskSvg).not.toContain("@keyframes nightfall");
    const nightSvg = await readFile(path.join(out1, "autumn-night.svg"), "utf8");
    expect(nightSvg).toContain('class="stars"');
  });

  it("layers additive holiday overlays with per-time-of-day raster asset selection and fails on missing asset or >600KB SVG (Review Focus #5)", async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), "desk-holiday-"));
    await cp(path.resolve("scenes"), workDir, { recursive: true });
    const holidayDir = path.join(workDir, "holidays/halloween");
    await mkdir(path.join(holidayDir, "assets"), { recursive: true });

    // 1x1 transparent PNG fixture
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64"
    );
    await writeFile(path.join(holidayDir, "assets/pumpkin-dusk.png"), tinyPng);
    await writeFile(path.join(holidayDir, "assets/pumpkin-night.png"), tinyPng);

    const overlay: OverlayDef = {
      holiday: "halloween",
      seasons: ["autumn"],
      windowSvg: `<g class="holiday-window"><circle cx="120" cy="120" r="3" fill="#222"/></g>`,
      interiorSvg: `<g class="holiday-interior" data-tod="{{tod}}"></g>`,
      rasterProps: [
        {
          anchor: "windowsill",
          width: 40,
          height: 40,
          files: {
            default: "assets/pumpkin-dusk.png",
            dusk: "assets/pumpkin-dusk.png",
            night: "assets/pumpkin-night.png",
          },
        },
      ],
    };
    await writeFile(path.join(holidayDir, "overlay.json"), JSON.stringify(overlay, null, 2));

    const outDir = await mkdtemp(path.join(tmpdir(), "desk-holiday-out-"));
    const manifest = await buildAllScenes(workDir, outDir);
    expect(manifest.scenes["autumn-dusk-halloween"]).toBeDefined();
    expect(manifest.scenes["autumn-night-halloween"]).toBeDefined();

    const halloweenSvg = await readFile(path.join(outDir, "autumn-night-halloween.svg"), "utf8");
    expect(halloweenSvg).toContain('class="holiday-window"');
    expect(halloweenSvg).toContain('data-tod="night"');

    // Missing asset file must fail loudly
    const brokenOverlay: OverlayDef = {
      ...overlay,
      rasterProps: [{ anchor: "windowsill", width: 40, height: 40, files: { night: "assets/does-not-exist.png" } }],
    };
    await writeFile(path.join(holidayDir, "overlay.json"), JSON.stringify(brokenOverlay));
    const registry = JSON.parse(await readFile(path.join(workDir, "registry.json"), "utf8")) as Registry;
    await expect(
      compileScene({ scenesDir: workDir, registry, season: "autumn", timeOfDay: "night", holiday: "halloween" })
    ).rejects.toThrow(/missing overlay asset/i);

    // Oversized SVG (>600KB) must fail loudly
    const hugeOverlay: OverlayDef = {
      holiday: "halloween",
      seasons: ["autumn"],
      interiorSvg: `<g>${"a".repeat(MAX_SVG_BYTES)}</g>`,
    };
    await writeFile(path.join(holidayDir, "overlay.json"), JSON.stringify(hugeOverlay));
    await expect(
      compileScene({ scenesDir: workDir, registry, season: "autumn", timeOfDay: "night", holiday: "halloween" })
    ).rejects.toThrow(/exceeds 600 KB budget/i);
  });

  it("fails loudly on malformed meta.json, malformed overlay.json, and mismatched patch PNG dimensions", async () => {
    // Malformed overlay.json must not be silently skipped
    const badOverlayDir = await mkdtemp(path.join(tmpdir(), "desk-bad-overlay-"));
    await cp(path.resolve("scenes"), badOverlayDir, { recursive: true });
    await mkdir(path.join(badOverlayDir, "holidays/halloween"), { recursive: true });
    await writeFile(path.join(badOverlayDir, "holidays/halloween/overlay.json"), "{ bad json", "utf8");
    await expect(
      buildAllScenes(badOverlayDir, path.join(badOverlayDir, "out"))
    ).rejects.toThrow(/overlay\.json/i);

    // Malformed meta.json must not be silently ignored
    const badMetaDir = await mkdtemp(path.join(tmpdir(), "desk-bad-meta-"));
    await cp(path.resolve("scenes"), badMetaDir, { recursive: true });
    await writeFile(path.join(badMetaDir, "bases/autumn-dusk/meta.json"), "{ bad json", "utf8");
    await expect(
      buildAllScenes(badMetaDir, path.join(badMetaDir, "out"))
    ).rejects.toThrow(/meta\.json/i);

    // Mismatched patch PNG dimensions must fail loudly instead of silently stretching
    const badPatchDir = await mkdtemp(path.join(tmpdir(), "desk-bad-patch-"));
    await cp(path.resolve("scenes"), badPatchDir, { recursive: true });
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64"
    );
    await writeFile(path.join(badPatchDir, "bases/autumn-dusk/fingers-1.png"), tinyPng);
    await expect(
      buildAllScenes(badPatchDir, path.join(badPatchDir, "out"))
    ).rejects.toThrow(/dimensions mismatch|fingers-1\.png/i);
  });

  it("wraps CSS in CDATA, rejects invalid overlay anchors cleanly, and prunes stale SVGs from outDir", async () => {
    const outDir = await mkdtemp(path.join(tmpdir(), "desk-prune-"));
    const stalePath = path.join(outDir, "stale-scene.svg");
    await writeFile(stalePath, "<svg/>", "utf8");

    await buildAllScenes(path.resolve("scenes"), outDir);
    await expect(stat(stalePath)).rejects.toThrow();

    const duskSvg = await readFile(path.join(outDir, "autumn-dusk.svg"), "utf8");
    expect(duskSvg).toContain("<style>\n/*<![CDATA[*/");
    expect(duskSvg).toContain("/*]]>*/\n</style>");

    // Invalid anchor name should throw an actionable error instead of raw TypeError
    const workDir = await mkdtemp(path.join(tmpdir(), "desk-bad-anchor-"));
    await cp(path.resolve("scenes"), workDir, { recursive: true });
    const holidayDir = path.join(workDir, "holidays/halloween");
    await mkdir(path.join(holidayDir, "assets"), { recursive: true });
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64"
    );
    await writeFile(path.join(holidayDir, "assets/prop.png"), tinyPng);
    await writeFile(
      path.join(holidayDir, "overlay.json"),
      JSON.stringify({
        holiday: "halloween",
        seasons: ["autumn"],
        rasterProps: [
          { anchor: "nonexistentAnchor", width: 20, height: 20, files: { default: "assets/prop.png" } },
        ],
      })
    );
    const registry = JSON.parse(await readFile(path.join(workDir, "registry.json"), "utf8")) as Registry;
    await expect(
      compileScene({ scenesDir: workDir, registry, season: "autumn", timeOfDay: "night", holiday: "halloween" })
    ).rejects.toThrow(/unknown overlay anchor/i);
  });
});
