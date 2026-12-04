import { describe, it, expect } from "vitest";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { extractBaseline } from "../scripts/extract-baseline.js";
import type { Registry, SceneMeta } from "../src/types.js";

describe("extractBaseline", () => {
  it("extracts autumn-dusk and autumn-night rasters and seeds registry.json without modifying desk-loop.svg", async () => {
    const outDir = await mkdtemp(path.join(tmpdir(), "desk-extract-"));
    const srcSvg = path.resolve("assets/desk-loop.svg");
    const before = await readFile(srcSvg);

    const res = await extractBaseline(srcSvg, outDir);
    expect(res.extracted).toEqual(["autumn-dusk", "autumn-night"]);

    const registry = JSON.parse(await readFile(res.registryPath, "utf8")) as Registry;
    expect(registry.scenes).toHaveLength(16);
    expect(registry.scenes.filter((s) => s.status === "ready").map((s) => `${s.season}-${s.timeOfDay}`)).toEqual([
      "autumn-dusk",
      "autumn-night",
    ]);
    expect(registry.defaults.patches.fingers).toEqual({ x: 578, y: 376, width: 165, height: 66 });
    expect(registry.defaults.glassClipPath).toMatch(/^M60 226/);

    const expectedFiles = [
      "studio.webp",
      "fingers-0.png",
      "fingers-1.png",
      "fingers-2.png",
      "fingers-3.png",
      "blink.png",
      "cat-inhale.png",
      "cat-exhale.png",
      "meta.json",
    ];
    for (const scene of ["autumn-dusk", "autumn-night"]) {
      for (const file of expectedFiles) {
        const st = await stat(path.join(outDir, "bases", scene, file));
        expect(st.size).toBeGreaterThan(0);
      }
    }

    const nightMeta = JSON.parse(
      await readFile(path.join(outDir, "bases/autumn-night/meta.json"), "utf8")
    ) as SceneMeta;
    expect(nightMeta.ambient).toContain("stars");
    expect(await readFile(srcSvg)).toEqual(before);
  });
});
