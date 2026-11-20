// Test for paper-sketch/build-site.mjs. Usage: node tests/test-site.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const builder = fileURLToPath(new URL("../paper-sketch/build-site.mjs", import.meta.url));
const paper = (title, extra) => ({
  title, tldr: "t", bigPicture: [{ label: "A" }, { label: "B" }, { label: "C" }],
  panels: [{ title: "P", ref: "§1", notes: ["n"] }], ...extra
});
const run = dir => { const out = mkdtempSync(join(tmpdir(), "site-")); return { out, r: spawnSync(process.execPath, [builder, dir, out], { encoding: "utf8" }) }; };

const src = mkdtempSync(join(tmpdir(), "papers-"));
writeFileSync(join(src, "1111.00001.json"), JSON.stringify(paper("Alpha", { categories: ["cs.CL"], glossary: [{ term: "Attention", def: "x" }] })));
writeFileSync(join(src, "2222.00002.json"), JSON.stringify(paper("Beta", { categories: ["cs.CL", "cs.LG"], glossary: [{ term: "attention", def: "y" }] })));
writeFileSync(join(src, "hep-th_9901001.json"), JSON.stringify(paper("Gamma", { motifs: ["atom"] })));

const { out, r } = run(src);
assert.equal(r.status, 0, r.stderr);
for (const id of ["1111.00001", "2222.00002", "hep-th_9901001"]) assert.ok(existsSync(join(out, "papers", id + ".html")), "missing page " + id);
assert.ok(existsSync(join(out, "index.html")), "missing index.html");

const lib = JSON.parse(readFileSync(join(out, "library.json"), "utf8"));
const byId = Object.fromEntries(lib.papers.map(p => [p.id, p]));
assert.deepEqual(lib.papers.map(p => p.title), ["Alpha", "Beta", "Gamma"], "papers sorted by title");
assert.equal(byId["1111.00001"].related[0], "2222.00002", "shared category + glossary term relate Alpha to Beta");
assert.equal(byId["2222.00002"].related[0], "1111.00001");
assert.deepEqual(byId["hep-th_9901001"].categories, [], "missing categories become []");
assert.deepEqual(byId["hep-th_9901001"].related, [], "nothing shared, nothing related");
assert.equal(lib.categories["cs.CL"], "Computation and Language", "known codes get readable names");

// an invalid paper stops the build and names the file
writeFileSync(join(src, "broken.json"), JSON.stringify({ title: "No body" }));
const bad = run(src).r;
assert.equal(bad.status, 1, "invalid paper must fail the build");
assert.match(bad.stderr, /broken\.json/);

console.log("OK: site build, related papers, uncategorised fallback, invalid-file failure");
