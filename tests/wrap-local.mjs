// Test helper: wrap a built page in the same skeleton the Artifact host adds, so it can be opened as a local file.
// Usage: node wrap-local.mjs <in.html> <out.html>
import { readFileSync, writeFileSync } from "node:fs";
const [src, out] = process.argv.slice(2);
writeFileSync(out, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>body{margin:0}</style></head><body>'
  + readFileSync(src, "utf8") + "</body></html>");
