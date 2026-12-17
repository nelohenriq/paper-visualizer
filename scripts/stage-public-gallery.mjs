// Usage: node scripts/stage-public-gallery.mjs [srcDir=paper-sketches] [outDir=gallery-sketches]
// Copies sketches for the PUBLIC GitHub Pages gallery, excluding private
// uploads (upload_*, s2_*), which stay local-only. PT translations are copied
// only for sketches that made the cut. Wire into .github/workflows/pages.yml:
//   - run: node scripts/stage-public-gallery.mjs
//   - run: node paper-sketch/build-site.mjs gallery-sketches site
//   - run: node paper-sketch/fetch-discover.mjs gallery-sketches site/discover.json || true
import { cpSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const [src = "paper-sketches", out = "gallery-sketches"] = process.argv.slice(2);
const isPrivate = f => f.startsWith("upload_") || f.startsWith("s2_");
mkdirSync(join(out, "pt"), { recursive: true });
let kept = 0;
for (const f of readdirSync(src).filter(f => f.endsWith(".json"))) {
  if (isPrivate(f)) { console.log("excluding private upload:", f); continue; }
  cpSync(join(src, f), join(out, f)); kept++;
  const pt = join(src, "pt", f);
  if (existsSync(pt)) cpSync(pt, join(out, "pt", f));
}
console.log(`staged ${kept} public sketch(es) into ${out}/`);
