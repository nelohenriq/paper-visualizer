// Test for paper-sketch/categories.mjs (the arXiv taxonomy parser and names). Usage: node tests/test-categories.mjs
import assert from "node:assert/strict";
import { parseTaxonomy, briefOf, categoryName, isCategory, TAXONOMY } from "../paper-sketch/categories.mjs";

// the shape of arxiv.org/category_taxonomy: a legend first, then <h2> groups, <h3> archives (physics), <h4> categories
const page = `<h4>Category ID <span>(Category Name)</span></h4>
<div id="category_taxonomy_list" class="large-data-list"><h2 class="accordion-head" id="accordion-head-grp_cs">
  <button type="button" class="accordion-toggle"><span class="accordion-caret"></span>
      Computer Science
  </button></h2>
  <div class="accordion-body"><div class=" columns "><div class="column">
    <div class="columns divided"><div class="column is-one-fifth">
      <h4>cs.AI <span>(Artificial Intelligence)</span></h4>
    </div>
    <div class="column"><p>Covers all areas of AI except Vision. Roughly includes material in ACM Subject Classes I.2.0, I.2.1.</p></div></div>
    <div class="columns divided"><div class="column is-one-fifth">
      <h4>cs.CL <span>(Computation and Language)</span></h4>
    </div>
    <div class="column"><p>Natural language processing &amp; &#34;speech&#34;.</p></div></div>
  </div></div></div>
<h2 class="accordion-head" id="accordion-head-grp_physics"><button>Physics</button></h2>
  <div class="accordion-body"><div class="physics  columns "><div class="column is-one-fifth">
    <h3>General Relativity and Quantum Cosmology<br><span>(gr-qc)</span></h3>
  </div><div class="column"><div class="columns divided"><div class="column is-one-fifth">
    <h4>gr-qc <span>(General Relativity and Quantum Cosmology)</span></h4>
  </div>
  <div class="column"><p>General Relativity and Quantum Cosmology Areas of gravitational physics.</p></div></div></div></div></div></div>`;

const groups = parseTaxonomy(page);
assert.deepEqual(groups.map(g => g.name), ["Computer Science", "Physics"], "groups in page order; the legend before the list is skipped");
assert.deepEqual(groups[0].categories.map(c => c.code), ["cs.AI", "cs.CL"]);
const [ai, cl] = groups[0].categories;
assert.equal(ai.name, "Artificial Intelligence");
assert.equal(ai.brief, "Covers all areas of AI except Vision.", "the ACM cross-reference is dropped from the brief");
assert.ok(ai.description.includes("ACM Subject Classes"), "the full description keeps it");
assert.equal(cl.description, 'Natural language processing & "speech".', "entities decoded");
assert.equal(ai.archive, undefined, "no archive outside physics");
const gr = groups[1].categories[0];
assert.equal(gr.archive, "General Relativity and Quantum Cosmology");
assert.equal(gr.brief, "Areas of gravitational physics.", "a leading repeat of the name is dropped");

// a long description is cut at a sentence end, near 220 characters
const long = Array.from({ length: 8 }, (_, i) => `Sentence number ${i} talks about one more topic in this field.`).join(" ");
assert.ok(briefOf("X", long).length <= 220 && briefOf("X", long).endsWith("."));

// names: the short local names win, then arXiv's, then the bare code
assert.equal(categoryName("cs.CV"), "Computer Vision");
assert.equal(categoryName("stat.ML"), "Machine Learning (Statistics)", "keeps stat.ML apart from cs.LG");
assert.equal(categoryName("zz.NOPE"), "zz.NOPE");
if (TAXONOMY.groups.length) { // the saved list (paper-sketch/arxiv-categories.json)
  assert.equal(categoryName("q-fin.TR"), "Trading and Market Microstructure", "names come from arXiv when there is no short one");
  assert.ok(isCategory("cs.AI") && isCategory("gr-qc") && !isCategory("cs.NOPE"));
  assert.ok(TAXONOMY.groups.reduce((a, g) => a + g.categories.length, 0) > 100);
}
console.log("test-categories: ok");
