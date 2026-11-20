// Usage: node build-site.mjs <papersDir> <outDir>
// Builds the library site: <outDir>/papers/<id>.html for every <papersDir>/<id>.json,
// <outDir>/library.json (index, category names, related papers) and <outDir>/index.html (the shell).
import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPage } from "./build.mjs";

const [srcDir, outDir] = process.argv.slice(2);
if (!srcDir || !outDir) { console.error("usage: node build-site.mjs <papersDir> <outDir>"); process.exit(2); }

// shortcut: common arXiv categories only; unknown codes show as-is. Extend when new fields appear.
const NAMES = {
  "cs.AI": "Artificial Intelligence", "cs.CL": "Computation and Language", "cs.CV": "Computer Vision",
  "cs.LG": "Machine Learning", "cs.NE": "Neural and Evolutionary Computing", "cs.IR": "Information Retrieval",
  "cs.RO": "Robotics", "cs.CR": "Cryptography and Security", "cs.DS": "Data Structures and Algorithms",
  "cs.HC": "Human-Computer Interaction", "cs.SE": "Software Engineering", "cs.DB": "Databases",
  "cs.DC": "Distributed Computing", "cs.MA": "Multiagent Systems", "cs.SD": "Sound", "eess.AS": "Audio and Speech",
  "eess.IV": "Image and Video Processing", "stat.ML": "Machine Learning (Statistics)", "math.OC": "Optimization and Control",
  "q-bio.QM": "Quantitative Methods (Biology)", "q-bio.NC": "Neurons and Cognition", "physics.comp-ph": "Computational Physics",
  "quant-ph": "Quantum Physics", "hep-th": "High Energy Physics (Theory)", "astro-ph": "Astrophysics", "econ.EM": "Econometrics"
};

const papers = [], failures = [];
for (const file of readdirSync(srcDir).filter(f => f.endsWith(".json")).sort()) {
  let data;
  try { data = JSON.parse(readFileSync(join(srcDir, file), "utf8")); }
  catch (e) { failures.push(`${file}: not valid JSON (${e.message})`); continue; }
  const { html, errors } = buildPage(data);
  if (errors.length) { failures.push(`${file}:\n  - ${errors.join("\n  - ")}`); continue; }
  const id = file.slice(0, -5);
  mkdirSync(join(outDir, "papers"), { recursive: true });
  // the artifact host adds this skeleton for single-page publishes; Pages serves files as they are
  writeFileSync(join(outDir, "papers", id + ".html"), '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>body{margin:0}</style></head><body>\n'
    + html + "\n</body></html>\n");
  papers.push({ id, data });
}
if (failures.length) { console.error("site build failed:\n" + failures.join("\n")); process.exit(1); }

const lower = xs => new Set((xs || []).map(x => String(x).toLowerCase()));
const shared = (a, b) => [...a].filter(x => b.has(x)).length;
const facts = papers.map(({ data: d }) => ({
  cats: lower(d.categories), tags: lower(d.tags), motifs: lower(d.motifs), terms: lower((d.glossary || []).map(g => g.term))
}));
// related score = 3 × shared categories + 2 × shared tags + shared motifs + shared glossary terms
const related = i => papers.map((p, j) => ({ id: p.id, title: p.data.title, score: i === j ? 0 :
  3 * shared(facts[i].cats, facts[j].cats) + 2 * shared(facts[i].tags, facts[j].tags) + shared(facts[i].motifs, facts[j].motifs) + shared(facts[i].terms, facts[j].terms) }))
  .filter(r => r.score > 0).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, 4).map(r => r.id);

const library = {
  categories: Object.fromEntries([...new Set(papers.flatMap(p => p.data.categories || []))].map(c => [c, NAMES[c] || c])),
  papers: papers.map(({ id, data: d }, i) => ({
    id, title: d.title, venue: d.venue || "", tldr: d.tldr, categories: d.categories || [], tags: d.tags || [],
    related: related(i), suggestions: d.suggestions || []
  })).sort((a, b) => a.title.localeCompare(b.title))
};
writeFileSync(join(outDir, "library.json"), JSON.stringify(library, null, 1));
copyFileSync(join(dirname(fileURLToPath(import.meta.url)), "library.html"), join(outDir, "index.html"));
console.log(`built ${papers.length} paper(s) into ${outDir}`);
