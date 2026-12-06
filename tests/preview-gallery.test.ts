import { describe, it, expect } from "vitest";
import { cp, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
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
    expect(html).not.toContain('loading="lazy"');
    expect(html).toContain('addEventListener("load"');
    // Ensure preview HTML is NOT inside scenesOutDir (which gets deployed to Cloudflare ASSETS)
    await expect(stat(path.join(scenesOutDir, "index.html"))).rejects.toThrow();
  });

  it("renders monitorMatrix and steamOrigin debug markers inside the glassScale transform group", async () => {
    const tmp = await mkdtemp(path.join(tmpdir(), "desk-preview-scale-"));
    const scenesOutDir = path.join(tmp, "scenes");
    const previewOutDir = path.join(tmp, "preview");

    const manifest = await buildAllScenes(path.resolve("scenes"), scenesOutDir);
    const htmlPath = await generatePreviewGallery({
      scenesDir: path.resolve("scenes"),
      scenesOutDir,
      previewOutDir,
      manifest,
    });
    const html = await readFile(htmlPath, "utf8");

    const scaledGroupMatch = html.match(
      /<g data-layer="glass-scaled" transform="scale\([^)]+\)">([\s\S]*?)<\/g><!-- \/glass-scaled -->/
    );
    expect(scaledGroupMatch).not.toBeNull();
    const scaledContent = scaledGroupMatch![1];
    expect(scaledContent).toContain("matrix(.29 -.035 0 .85 1049 387)");
    expect(scaledContent).toContain('cx="1071" cy="544"');
  });

  it("fails loudly on malformed meta.json instead of silently ignoring it", async () => {
    const tmp = await mkdtemp(path.join(tmpdir(), "desk-preview-badmeta-"));
    const workScenes = path.join(tmp, "src-scenes");
    await cp(path.resolve("scenes"), workScenes, { recursive: true });
    const scenesOutDir = path.join(tmp, "scenes");
    const previewOutDir = path.join(tmp, "preview");
    const manifest = await buildAllScenes(path.resolve("scenes"), scenesOutDir);

    await writeFile(path.join(workScenes, "bases/autumn-dusk/meta.json"), "{ invalid json", "utf8");
    await expect(
      generatePreviewGallery({
        scenesDir: workScenes,
        scenesOutDir,
        previewOutDir,
        manifest,
      })
    ).rejects.toThrow(/meta\.json/i);
  });
});
