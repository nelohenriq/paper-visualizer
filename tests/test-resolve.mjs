// Test for paper-sketch/resolve.mjs. Usage: node tests/test-resolve.mjs
import assert from "node:assert/strict";
import { classify, lookupS2, uploadId } from "../paper-sketch/resolve.mjs";

const id = v => classify(v).id;
// arXiv in every shape it comes in
for (const v of ["1706.03762", "1706.03762v7", "https://arxiv.org/abs/1706.03762v7", "https://arxiv.org/pdf/1706.03762v7.pdf",
  "https://arxiv.org/pdf/1706.03762", "https://huggingface.co/papers/1706.03762", "https://www.alphaxiv.org/abs/1706.03762?x=1"])
  assert.deepEqual(classify(v), { id: "1706.03762", arxiv: true }, v);
assert.equal(id("https://arxiv.org/abs/hep-th/9901001v2"), "hep-th/9901001");
// Semantic Scholar and DOI links are looked up later
const sha = "903fb78627f336841e7689c84d7b2576e9331f0a";
for (const v of [`https://www.semanticscholar.org/paper/${sha}`, `https://www.semanticscholar.org/paper/Recurrent-Attention-Zeng/${sha}`])
  assert.deepEqual(classify(v), { id: "s2_903fb78627f3", s2: sha, source: v }, v);
assert.deepEqual(classify("https://doi.org/10.18653/v1/2021.emnlp-main.258"),
  { id: "doi_10.18653-v1-2021.emnlp-main.258", s2: "DOI:10.18653/v1/2021.emnlp-main.258", source: "https://doi.org/10.18653/v1/2021.emnlp-main.258" });
// other links are PDFs, with known paper pages mapped to their PDF
const acl = classify("https://aclanthology.org/2021.emnlp-main.258/");
assert.equal(acl.pdf, "https://aclanthology.org/2021.emnlp-main.258.pdf");
assert.match(acl.id, /^aclanthology_2021\.emnlp-main\.258_[0-9a-f]{6}$/);
assert.equal(id("https://aclanthology.org/2021.emnlp-main.258.pdf"), acl.id, "page and PDF link give the same sketch");
const or = classify("https://openreview.net/forum?id=abc_XYZ");
assert.equal(or.pdf, "https://openreview.net/pdf?id=abc_XYZ");
assert.match(or.id, /^openreview_abc_XYZ_/, "OpenReview papers are named by their id");
assert.notEqual(id("https://openreview.net/forum?id=other"), or.id);
assert.match(id("https://example.com/papers/My Paper (final).pdf"), /^example_My-Paper-final_/);
assert.notEqual(id("https://a.org/x/paper.pdf"), id("https://a.org/y/paper.pdf"), "same file name, different PDFs");
assert.ok(!id("https://example.com/a/b.pdf").includes("/"), "ids are file names");
// rejected input
for (const v of ["", "hello", "javascript:alert(1)", "ftp://x.org/a.pdf"]) assert.ok(classify(v).error, v);

// uploads: named by file name, told apart by content
const pdfA = Buffer.from("%PDF-1.7 a"), pdfB = Buffer.from("%PDF-1.7 b");
assert.match(uploadId("My Paper (v2).pdf", pdfA), /^upload_My-Paper-v2_[0-9a-f]{6}$/);
assert.equal(uploadId("x.pdf", pdfA), uploadId("x.pdf", pdfA), "same file, same sketch");
assert.notEqual(uploadId("x.pdf", pdfA), uploadId("x.pdf", pdfB), "same name, different file");
assert.match(uploadId("..\\..\\evil/../.pdf", pdfA), /^upload_paper_[0-9a-f]{6}$/, "no path parts in the name");
assert.match(uploadId("统计.pdf", pdfA), /^upload_paper_/, "names with no usable characters fall back");

// lookup: arXiv id wins, then a free PDF; 429s are retried
const answers = (...list) => { let i = 0; return { fetch: async () => { const [status, body] = list[i++]; return { status, ok: status === 200, json: async () => body }; }, wait: async () => {} }; };
assert.deepEqual(await lookupS2(sha, answers([200, { title: "T", externalIds: { ArXiv: "2101.00001" }, openAccessPdf: { url: "u" } }])), { arxiv: "2101.00001", title: "T" });
assert.deepEqual(await lookupS2(sha, answers([429], [429], [200, { title: "T", externalIds: {}, openAccessPdf: { url: "https://x/p.pdf" } }])), { pdf: "https://x/p.pdf", title: "T" });
await assert.rejects(lookupS2(sha, answers([200, { title: "Closed", externalIds: {}, openAccessPdf: { url: "" } }])), /no free PDF/);
await assert.rejects(lookupS2(sha, answers([429], [429], [429], [429], [429], [429])), /busy/);
await assert.rejects(lookupS2(sha, answers([404])), /doesn't know/);

console.log("OK: arXiv/Semantic Scholar/DOI/PDF links, lookup with retries");
