// Usage: node build-site.mjs <papersDir> <outDir>
// Builds the library site: <outDir>/papers/<id>.html for every <papersDir>/<id>.json (and <id>.pt.html for <papersDir>/pt/<id>.json),
// <outDir>/library.json (index, category names, related papers) and <outDir>/index.html (the shell).
import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPage } from "./build.mjs";
import { categoryName } from "./categories.mjs";
import { hashOf } from "./translate.mjs";

const [srcDir, outDir] = process.argv.slice(2);
if (!srcDir || !outDir) { console.error("usage: node build-site.mjs <papersDir> <outDir>"); process.exit(2); }


const papers = [], failures = [];
for (const file of readdirSync(srcDir).filter(f => f.endsWith(".json")).sort()) {
  let data;
  try { data = JSON.parse(readFileSync(join(srcDir, file), "utf8")); }
  catch (e) { failures.push(`${file}: not valid JSON (${e.message})`); continue; }
  const { html, errors } = buildPage(data);
  if (errors.length) { failures.push(`${file}:\n  - ${errors.join("\n  - ")}`); continue; }
  const id = file.slice(0, -5);
  mkdirSync(join(outDir, "papers"), { recursive: true });
  writeFileSync(join(outDir, "papers", id + ".html"), wrap(html, "en"));
  papers.push({ id, data, translations: translated(id, data) });
}
if (failures.length) { console.error("site build failed:\n" + failures.join("\n")); process.exit(1); }

// the artifact host adds this skeleton for single-page publishes; Pages serves files as they are
function wrap(html, lang) {
  return `<!doctype html>\n<html lang="${lang}"><head><meta charset="utf-8">\n`
    + '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>body{margin:0}</style></head><body>\n'
    + html + "\n</body></html>\n";
}
// a European Portuguese copy (<papersDir>/pt/<id>.json, made on demand by serve.mjs) becomes papers/<id>.pt.html;
// a broken one is skipped with a warning, so it never blocks the English site
function translated(id, data) {
  const file = join(srcDir, "pt", id + ".json");
  if (!existsSync(file)) return {};
  let pt;
  try { pt = JSON.parse(readFileSync(file, "utf8")); } catch (e) { console.warn(`pt/${id}.json skipped: not valid JSON (${e.message})`); return {}; }
  const { html, errors } = buildPage(pt);
  if (errors.length) { console.warn(`pt/${id}.json skipped:\n  - ${errors.join("\n  - ")}`); return {}; }
  writeFileSync(join(outDir, "papers", id + ".pt.html"), wrap(html, "pt-PT"));
  const t = pt.translation || {};
  return { pt: { stale: t.from !== hashOf(data), provider: t.provider || "", model: t.model || "", date: t.date || "", untranslated: t.untranslated || 0 } };
}

const lower = xs => new Set((xs || []).map(x => String(x).toLowerCase()));
const shared = (a, b) => [...a].filter(x => b.has(x)).length;
const facts = papers.map(({ data: d }) => ({
  cats: lower(d.categories), tags: lower(d.tags), motifs: lower(d.motifs), terms: lower((d.glossary || []).map(g => g.term))
}));
// related score = 3 × shared categories + 2 × shared tags + shared motifs + shared glossary terms
const related = i => papers.map((p, j) => ({ id: p.id, title: p.data.title, score: i === j ? 0 :
  3 * shared(facts[i].cats, facts[j].cats) + 2 * shared(facts[i].tags, facts[j].tags) + shared(facts[i].motifs, facts[j].motifs) + shared(facts[i].terms, facts[j].terms) }))
  .filter(r => r.score > 0).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, 4).map(r => r.id);

// everything a reader sees on a sketch, as one string: feeds library search and concept links
const fullText = d => [d.title, d.tldr, ...(d.bigPicture || []).map(b => `${b.label} ${b.text || ""}`),
  ...(d.panels || []).flatMap(p => [p.title, ...(p.notes || []), ...(p.flow || []).map(f => `${f.label} ${f.text || ""}`)]),
  ...(d.scoreboard || []).map(s => `${s.value} ${s.label} ${s.note || ""}`), ...(d.limitations || []),
  ...(d.glossary || []).map(g => `${g.term}: ${g.def}`)].join("\n");
const texts = papers.map(p => fullText(p.data));
// concepts: a glossary term one paper defines that another paper's sketch mentions ("RULER / LongBench" → either name)
const names = term => term.replace(/\([^)]*\)/g, " ").split("/").map(s => s.trim()).filter(s => s.length >= 3);
const mentions = (text, name) => new RegExp(`(^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(s|es)?(?![\\p{L}\\p{N}])`, "iu").test(text);
const concepts = papers.flatMap((p, i) => (p.data.glossary || []).map(g => ({
  term: g.term, def: g.def, from: p.id,
  in: papers.filter((q, j) => j !== i && names(g.term).some(n => mentions(texts[j], n))).map(q => q.id)
})).filter(c => c.in.length));

// pairs of papers that share terms, for the map's side panel: each term once (merged by name), with the papers that define it;
// the other paper of the pair only uses it
const pairs = new Map();
for (const c of concepts) for (const id of c.in) {
  const [a, b] = [c.from, id].sort(), key = a + "|" + b;
  if (!pairs.has(key)) pairs.set(key, { a, b, terms: new Map() });
  const terms = pairs.get(key).terms, name = c.term.toLowerCase();
  if (!terms.has(name)) terms.set(name, { term: c.term, defs: [] });
  if (!terms.get(name).defs.some(d => d.id === c.from)) terms.get(name).defs.push({ id: c.from, def: c.def });
}

const library = {
  categories: Object.fromEntries([...new Set(papers.flatMap(p => p.data.categories || []))].map(c => [c, categoryName(c)])),
  papers: papers.map(({ id, data: d, translations }, i) => ({
    id, title: d.title, authors: d.authors || [], venue: d.venue || "", tldr: d.tldr, categories: d.categories || [], tags: d.tags || [], translations,
    related: related(i), suggestions: d.suggestions || [],
    glossary: d.glossary || [], scoreboard: d.scoreboard || [], bigPicture: d.bigPicture || [], text: texts[i]
  })).sort((a, b) => a.title.localeCompare(b.title)),
  concepts,
  shared: [...pairs.values()].map(p => ({ a: p.a, b: p.b, terms: [...p.terms.values()].sort((x, y) => x.term.localeCompare(y.term)) }))
};
writeFileSync(join(outDir, "library.json"), JSON.stringify(library, null, 1));
copyFileSync(join(dirname(fileURLToPath(import.meta.url)), "library.html"), join(outDir, "index.html"));
copyFileSync(join(dirname(fileURLToPath(import.meta.url)), "arxiv-categories.json"), join(outDir, "arxiv-categories.json")); // the arXiv categories page
console.log(`built ${papers.length} paper(s) into ${outDir}`);
