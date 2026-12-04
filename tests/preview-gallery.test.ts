import { describe, it, expect } from "vitest";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildAllScenes } from "../src/compiler.js";
import { generatePreviewGallery } from "../scripts/preview-gallery.js";

describe("generatePreviewGallery", () => {
  it("writes a standalone preview gallery outside dist/scenes with debug, size, holiday, and reduced-motion controls", async () => {
    const tmp = await mkdtemp(path.join(tmpdir(), "desk-preview-"));
    const scenesOutDir = path.join(tmp, "scenes");
    const previewOutDir = path.join(tmp, "preview");

    const manifest = await buildAllScenes(path.resolve("scenes"), scenesOutDir);
    const htmlPath = await generatePreviewGallery({
      scenesDir: path.resolve("scenes"),
      scenesOutDir,
      previewOutDir,
      manifest,
    });

    expect(htmlPath).toBe(path.join(previewOutDir, "index.html"));
    const html = await readFile(htmlPath, "utf8");
    expect(html).toContain("autumn-dusk");
    expect(html).toContain("autumn-night");
    expect(html).toContain("1152");
    expect(html).toContain("1344");
    expect(html).toContain("data-toggle=\"debug\"");
    expect(html).toContain("data-toggle=\"reduced-motion\"");
    expect(html).toContain("data-filter=\"holiday\"");
    // Ensure preview HTML is NOT inside scenesOutDir (which gets deployed to Cloudflare ASSETS)
    await expect(stat(path.join(scenesOutDir, "index.html"))).rejects.toThrow();
  });
});
