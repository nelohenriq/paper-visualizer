// Test for paper-sketch/build-site.mjs. Usage: node tests/test-site.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashOf } from "../paper-sketch/translate.mjs";

const builder = fileURLToPath(new URL("../paper-sketch/build-site.mjs", import.meta.url));
const paper = (title, extra) => ({
  title, tldr: "t", bigPicture: [{ label: "A" }, { label: "B" }, { label: "C" }],
  panels: [{ title: "P", ref: "§1", notes: ["n"] }], ...extra
});
const run = dir => { const out = mkdtempSync(join(tmpdir(), "site-")); return { out, r: spawnSync(process.execPath, [builder, dir, out], { encoding: "utf8" }) }; };

const src = mkdtempSync(join(tmpdir(), "papers-"));
writeFileSync(join(src, "1111.00001.json"), JSON.stringify(paper("Alpha", { categories: ["cs.CL"], glossary: [{ term: "Attention", def: "x" }] })));
writeFileSync(join(src, "2222.00002.json"), JSON.stringify(paper("Beta", { categories: ["cs.CL", "cs.LG"], glossary: [{ term: "attention", def: "y" }] })));
writeFileSync(join(src, "hep-th_9901001.json"), JSON.stringify(paper("Gamma", { motifs: ["atom"], glossary: [{ term: "Attentional bias", def: "z" }] })));
writeFileSync(join(src, "3333.00003.json"), JSON.stringify(paper("Delta", { panels: [{ title: "P", ref: "§1", notes: ["two Attention heads", "scored on RULER"] }],
  glossary: [{ term: "Probe", def: "d" }], scoreboard: [{ value: "9", label: "score" }] })));
writeFileSync(join(src, "4444.00004.json"), JSON.stringify(paper("Epsilon", { glossary: [{ term: "RULER / LongBench (long context)", def: "benchmarks" }] })));

const { out, r } = run(src);
assert.equal(r.status, 0, r.stderr);
for (const id of ["1111.00001", "2222.00002", "hep-th_9901001"]) assert.ok(existsSync(join(out, "papers", id + ".html")), "missing page " + id);
assert.ok(existsSync(join(out, "index.html")), "missing index.html");

const lib = JSON.parse(readFileSync(join(out, "library.json"), "utf8"));
const byId = Object.fromEntries(lib.papers.map(p => [p.id, p]));
assert.deepEqual(lib.papers.map(p => p.title), ["Alpha", "Beta", "Delta", "Epsilon", "Gamma"], "papers sorted by title");
assert.equal(byId["1111.00001"].related[0], "2222.00002", "shared category + glossary term relate Alpha to Beta");
assert.equal(byId["2222.00002"].related[0], "1111.00001");
assert.deepEqual(byId["hep-th_9901001"].categories, [], "missing categories become []");
assert.deepEqual(byId["hep-th_9901001"].related, [], "nothing shared, nothing related");
assert.equal(lib.categories["cs.CL"], "Computation and Language", "known codes get readable names");

// library search text and study-card sources
assert.match(byId["3333.00003"].text, /two Attention heads/);
assert.deepEqual(byId["3333.00003"].scoreboard, [{ value: "9", label: "score" }]);
assert.deepEqual(byId["3333.00003"].glossary, [{ term: "Probe", def: "d" }]);
// concepts: a term one sketch defines that another mentions (plurals and "A / B" names count, longer words don't)
const concept = (from, term) => lib.concepts.find(c => c.from === from && c.term === term)?.in;
assert.deepEqual(concept("1111.00001", "Attention")?.sort(), ["2222.00002", "3333.00003"], "Alpha's term is used in Beta and Delta");
assert.deepEqual(concept("4444.00004", "RULER / LongBench (long context)"), ["3333.00003"], "either name of a slash term counts");
assert.equal(concept("3333.00003", "Probe"), undefined, "unused terms are not concepts");
assert.ok(!concept("1111.00001", "Attention").includes("hep-th_9901001"), "'Attentional' is not 'Attention'");

// shared terms per pair: a term both papers define is listed once, with both definitions
const pair = (a, b) => lib.shared.find(p => p.a === a && p.b === b)?.terms;
assert.deepEqual(pair("1111.00001", "2222.00002"), [{ term: "Attention", defs: [{ id: "1111.00001", def: "x" }, { id: "2222.00002", def: "y" }] }]);
assert.deepEqual(pair("1111.00001", "3333.00003"), [{ term: "Attention", defs: [{ id: "1111.00001", def: "x" }] }], "Delta only uses it");
assert.deepEqual(pair("3333.00003", "4444.00004")?.map(t => t.term), ["RULER / LongBench (long context)"]);
assert.equal(pair("1111.00001", "hep-th_9901001"), undefined, "no shared terms, no pair");

// the library page's script must at least parse (a broken line once stopped the whole page)
const shell = readFileSync(join(out, "index.html"), "utf8");
assert.doesNotThrow(() => new Function([...shell.matchAll(/<script>([\s\S]*?)<\/script>/g)].pop()[1]), "library.html script has a syntax error");

// a Portuguese copy in pt/ becomes papers/<id>.pt.html; it goes stale when the English sketch changes; a broken one is skipped
assert.equal(byId["1111.00001"].translations.pt, undefined, "no copy, no translation");
mkdirSync(join(src, "pt"));
const alpha = JSON.parse(readFileSync(join(src, "1111.00001.json"), "utf8"));
writeFileSync(join(src, "pt", "1111.00001.json"), JSON.stringify({ ...alpha, tldr: "em português",
  translation: { lang: "pt-PT", from: hashOf(alpha), provider: "OpenRouter", model: "x/y:free", date: "2026-11-21", untranslated: 2 } }));
writeFileSync(join(src, "pt", "2222.00002.json"), JSON.stringify({ title: "No body" }));
const withPt = run(src);
assert.equal(withPt.r.status, 0, withPt.r.stderr);
assert.match(withPt.r.stderr, /pt\/2222\.00002\.json skipped/);
assert.match(readFileSync(join(withPt.out, "papers", "1111.00001.pt.html"), "utf8"), /<html lang="pt-PT">[\s\S]*em português/);
assert.ok(!existsSync(join(withPt.out, "papers", "2222.00002.pt.html")));
const ptOf = o => JSON.parse(readFileSync(join(o, "library.json"), "utf8")).papers.find(p => p.id === "1111.00001").translations.pt;
assert.deepEqual(ptOf(withPt.out), { stale: false, provider: "OpenRouter", model: "x/y:free", date: "2026-11-21", untranslated: 2 });
writeFileSync(join(src, "1111.00001.json"), JSON.stringify({ ...alpha, tldr: "changed" }));
assert.equal(ptOf(run(src).out).stale, true, "an edited sketch makes its translation stale");

// an invalid paper stops the build and names the file
writeFileSync(join(src, "broken.json"), JSON.stringify({ title: "No body" }));
const bad = run(src).r;
assert.equal(bad.status, 1, "invalid paper must fail the build");
assert.match(bad.stderr, /broken\.json/);

console.log("OK: site build, related papers, concepts, search text, uncategorised fallback, invalid-file failure");
