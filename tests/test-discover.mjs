// Test for paper-sketch/discover-lib.mjs. Usage: node tests/test-discover.mjs
import assert from "node:assert/strict";
import { parseRss, parseAtom, vocabulary, rank, chooseTopics, onTopic } from "../paper-sketch/discover-lib.mjs";
import { categoryName } from "../paper-sketch/categories.mjs";

const rss = `<?xml version="1.0"?><rss xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
<item><title>Attention &amp; Memory in $\\alpha$-Transformers</title><link>https://arxiv.org/abs/2611.00001</link>
<description>arXiv:2611.00001v1 Announce Type: new
Abstract: We study attention &lt;b&gt;with&lt;/b&gt; memory.</description>
<category>cs.CL</category><category>cs.LG</category><arxiv:announce_type>new</arxiv:announce_type>
<dc:creator>Ada Lovelace, Alan Turing, Grace Hopper, Edsger Dijkstra</dc:creator></item>
<item><title>Graph Kernels</title><link>https://arxiv.org/abs/2611.00002</link>
<description>arXiv:2611.00002v1 Announce Type: cross
Abstract: Kernels on graphs.</description><category>cs.LG</category><arxiv:announce_type>cross</arxiv:announce_type>
<dc:creator>Bo Sample</dc:creator></item>
<item><title>Old Paper Revised</title><link>https://arxiv.org/abs/2501.00003</link>
<description>arXiv:2501.00003v4 Announce Type: replace
Abstract: Revised.</description><category>cs.CL</category><arxiv:announce_type>replace</arxiv:announce_type>
<dc:creator>C. Only</dc:creator></item>
</channel></rss>`;

const items = parseRss(rss);
assert.equal(items.length, 3);
assert.deepEqual(items.map(i => i.type), ["new", "cross", "replace"]);
assert.equal(items[0].id, "2611.00001");
assert.equal(items[0].title, "Attention & Memory in $\\alpha$-Transformers", "entities decoded, LaTeX kept as text");
assert.equal(items[0].abstract, "We study attention <b>with</b> memory.", "prefix stripped, entities decoded to plain text");
assert.deepEqual(items[0].authors, ["Ada Lovelace", "Alan Turing", "Grace Hopper", "Edsger Dijkstra"]);
assert.deepEqual(items[0].categories, ["cs.CL", "cs.LG"]);
const tex = parseRss(`<item><title>T</title><link>https://arxiv.org/abs/2611.00004</link><description>Abstract: x</description>
<dc:creator>Nata\\v{s}a Kovač, Jos\\'e Mu\\~noz, G\\"unter Ü</dc:creator></item>`);
assert.deepEqual(tex[0].authors, ["Nataša Kovač", "José Muñoz", "Günter Ü"], "TeX accents in author names decoded");
assert.equal(items[0].url, "https://arxiv.org/abs/2611.00001");

const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/2611.00009v2</id>
<published>2026-11-14T18:00:00Z</published><title>Weekend
  Paper</title><summary>  A summary.  </summary><author><name>D. One</name></author><author><name>E. Two</name></author>
<category term="cs.CL" scheme="x"/><category term="cs.AI" scheme="x"/></entry></feed>`;
const [a] = parseAtom(atom);
assert.equal(a.id, "2611.00009");
assert.equal(a.title, "Weekend Paper", "whitespace collapsed");
assert.equal(a.abstract, "A summary.");
assert.equal(a.date, "2026-11-14");
assert.deepEqual(a.authors, ["D. One", "E. Two"]);
assert.deepEqual(a.categories, ["cs.CL", "cs.AI"]);

const vocab = vocabulary([{ title: "Attention Is All You Need", glossary: [{ term: "Self-attention", def: "x" }], panels: [{ title: "Multi-head attention" }] }]);
assert.ok(vocab.has("attention") && vocab.has("self-attention") && vocab.has("multi-head attention"));
assert.ok(!vocab.has("is") && !vocab.has("all") && !vocab.has("you") && !vocab.has("need"), "stop-words removed");

const pool = [
  { id: "B", title: "Unrelated title", abstract: "uses attention somewhere", authors: [], categories: [] },
  { id: "C", title: "Viral thing", abstract: "nothing shared", authors: [], categories: [] },
  { id: "A", title: "Better attention", abstract: "more", authors: [], categories: [] },
  { id: "D", title: "Plain", abstract: "plain", authors: [], categories: [] }
];
const hf = new Map([["C", { upvotes: 50, comments: 3, stars: 900 }]]);
const ranked = rank(pool, new Set(["attention"]), hf, new Set(["B"]), 3);
assert.deepEqual(ranked.map(c => c.id), ["A", "C", "B"], "title match > trending boost > abstract match; n respected");
assert.deepEqual(ranked[0].matches, ["attention"]);
assert.equal(ranked[1].upvotes, 50); assert.equal(ranked[1].stars, 900); assert.deepEqual(ranked[1].matches, []);
assert.equal(ranked[2].sketched, true); assert.equal(ranked[0].sketched, false);

const plain = rank(pool, new Set(), new Map(), new Set(), 4);
assert.deepEqual(plain.map(c => c.id), ["B", "C", "A", "D"], "no vocabulary, no upvotes: feed order (newest first)");

// topic selection: interests.json wins; otherwise sketched categories by recency; otherwise defaults
const last = new Map([["cs.HC", "2026-11-18"], ["cs.CL", "2026-11-20"], ["cs.LG", "2026-11-19"]]);
const DEF = ["cs.CL", "cs.LG", "cs.CV", "cs.AI"];
const followed = chooseTopics({ categories: ["cs.RO", "cs.CL", "cs.CL", "bad code!"] }, last, DEF);
assert.deepEqual(followed.codes, ["cs.RO", "cs.CL"], "interests in file order, deduped, invalid codes dropped");
assert.equal(followed.followed, true);
assert.deepEqual(followed.unfollowed, ["cs.LG", "cs.HC"], "sketched but not followed, most recent first");
assert.deepEqual(followed.invalid, ["bad code!"]);
const fromSketches = chooseTopics(null, last, DEF);
assert.deepEqual(fromSketches.codes, ["cs.CL", "cs.LG", "cs.HC"]); assert.equal(fromSketches.followed, false);
assert.deepEqual(chooseTopics({ categories: [] }, last, DEF).codes, ["cs.CL", "cs.LG", "cs.HC"], "empty list falls back to sketches");
const fresh = chooseTopics(undefined, new Map(), DEF);
assert.deepEqual(fresh.codes, DEF); assert.equal(fresh.personal, false);
assert.equal(onTopic({ categories: ["cs.RO", "cs.AI"] }, ["cs.CL", "cs.AI"]), true);
assert.equal(onTopic({ categories: ["q-fin.TR"] }, ["cs.CL"]), false);

assert.equal(categoryName("cs.CL"), "Computation and Language");
assert.equal(categoryName("xx.YY"), "xx.YY");

console.log("OK: RSS/Atom parsing, vocabulary, ranking, sketched flag, category names");
