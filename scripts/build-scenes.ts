import path from "node:path";
import { buildAllScenes } from "../src/compiler.js";

const scenesDir = path.resolve("scenes");
const outDir = path.resolve("dist/scenes");

const manifest = await buildAllScenes(scenesDir, outDir);
for (const entry of Object.values(manifest.scenes)) {
  console.log(`Built ${entry.file} (${(entry.bytes / 1024).toFixed(1)} KB, hash ${entry.hash})`);
}
console.log(`Manifest buildHash=${manifest.buildHash} (${Object.keys(manifest.scenes).length} scenes)`);
