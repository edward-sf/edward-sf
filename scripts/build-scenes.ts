import path from "node:path";
import { buildAllScenes } from "../src/compiler.js";
import { generatePreviewGallery } from "./preview-gallery.js";

const scenesDir = path.resolve("scenes");
const outDir = path.resolve("dist/scenes");
const previewOutDir = path.resolve("dist/preview");

const manifest = await buildAllScenes(scenesDir, outDir);
for (const entry of Object.values(manifest.scenes)) {
  console.log(`Built ${entry.file} (${(entry.bytes / 1024).toFixed(1)} KB, hash ${entry.hash})`);
}
console.log(`Manifest buildHash=${manifest.buildHash} (${Object.keys(manifest.scenes).length} scenes)`);

const previewPath = await generatePreviewGallery({
  scenesDir,
  scenesOutDir: outDir,
  previewOutDir,
  manifest,
});
console.log(`Preview gallery written to ${path.relative(process.cwd(), previewPath)}`);
