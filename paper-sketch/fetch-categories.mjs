// Usage: node fetch-categories.mjs [out.json]
// Saves every arXiv category (code, name, description, a short brief) from arxiv.org/category_taxonomy,
// by default to paper-sketch/arxiv-categories.json. The list rarely changes: run it again when arXiv adds a category.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseTaxonomy } from "./categories.mjs";

const SOURCE = "https://arxiv.org/category_taxonomy";
const out = process.argv[2] || fileURLToPath(new URL("./arxiv-categories.json", import.meta.url));
const r = await fetch(SOURCE, { headers: { "user-agent": "paper-sketches-categories/1.0" }, signal: AbortSignal.timeout(30000) });
if (!r.ok) { console.error(`${SOURCE}: HTTP ${r.status}`); process.exit(1); }
const groups = parseTaxonomy(await r.text());
const n = groups.reduce((a, g) => a + g.categories.length, 0);
if (n < 100) { console.error(`only ${n} categories parsed: the page layout probably changed, keeping the old file`); process.exit(1); }
writeFileSync(out, JSON.stringify({ source: SOURCE, fetched: new Date().toISOString().slice(0, 10), groups }, null, 1) + "\n");
console.log(`saved ${n} categories in ${groups.length} groups to ${out}`);
