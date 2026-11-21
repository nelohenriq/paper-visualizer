// arXiv categories: readable names, shared by build-site.mjs, fetch-discover.mjs and serve.mjs,
// and the parser for arXiv's taxonomy page (fetch-categories.mjs saves it to arxiv-categories.json).
import { readFileSync } from "node:fs";

// short names for common categories, kept where they read better than arXiv's own (and keep cs.LG and stat.ML apart)
export const CATEGORY_NAMES = {
  "cs.AI": "Artificial Intelligence", "cs.CL": "Computation and Language", "cs.CV": "Computer Vision",
  "cs.LG": "Machine Learning", "cs.NE": "Neural and Evolutionary Computing", "cs.IR": "Information Retrieval",
  "cs.RO": "Robotics", "cs.CR": "Cryptography and Security", "cs.DS": "Data Structures and Algorithms",
  "cs.HC": "Human-Computer Interaction", "cs.SE": "Software Engineering", "cs.DB": "Databases",
  "cs.DC": "Distributed Computing", "cs.MA": "Multiagent Systems", "cs.SD": "Sound", "eess.AS": "Audio and Speech",
  "eess.IV": "Image and Video Processing", "stat.ML": "Machine Learning (Statistics)", "math.OC": "Optimization and Control",
  "q-bio.QM": "Quantitative Methods (Biology)", "q-bio.NC": "Neurons and Cognition", "physics.comp-ph": "Computational Physics",
  "quant-ph": "Quantum Physics", "hep-th": "High Energy Physics (Theory)", "astro-ph": "Astrophysics", "econ.EM": "Econometrics"
};

// every arXiv category ({groups: [{name, categories: [{code, name, archive?, description, brief}]}]}); empty if the file is missing
export const TAXONOMY = (() => {
  try { return JSON.parse(readFileSync(new URL("./arxiv-categories.json", import.meta.url), "utf8")); }
  catch { return { groups: [] }; }
})();
const ARXIV_NAMES = new Map(TAXONOMY.groups.flatMap(g => g.categories.map(c => [c.code, c.name])));
export const isCategory = code => ARXIV_NAMES.has(code);
export const categoryName = code => CATEGORY_NAMES[code] || ARXIV_NAMES.get(code) || code;

const decode = s => s.replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|middot|nbsp);/gi, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", middot: "·", nbsp: " " }[e.toLowerCase()]);
const text = html => decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

// a sentence or two for a card: drops the ACM/MSC cross-references and a leading repeat of the name
export function briefOf(name, description) {
  let d = description.startsWith(name) ? description.slice(name.length).replace(/^[\s.:;-]+/, "") : description;
  const sentences = d.split(/(?<=[.!?])\s+(?=[A-Z(])/).filter(s => !/ACM Subject Class|MSC class|Roughly includes/i.test(s));
  let brief = "";
  for (const s of sentences) { if (brief && (brief + " " + s).length > 220) break; brief = brief ? brief + " " + s : s; }
  return brief || d;
}

// arxiv.org/category_taxonomy: <h2> per group, <h3> per archive (physics only), <h4>code <span>(name)</span></h4> + <p>description</p>
export function parseTaxonomy(html) {
  const start = html.indexOf('id="category_taxonomy_list"');
  const body = start >= 0 ? html.slice(start) : html;
  const groups = []; let archive = null;
  const re = /<h2 class="accordion-head"[^>]*>([\s\S]*?)<\/h2>|<h3>([\s\S]*?)<\/h3>|<h4>([^<]+)<span>\(([\s\S]*?)\)<\/span><\/h4>(?:\s*<\/div>\s*<div class="column">\s*<p>([\s\S]*?)<\/p>)?/g;
  for (const m of body.matchAll(re)) {
    if (m[1] != null) { groups.push({ name: text(m[1]), categories: [] }); archive = null; }
    else if (m[2] != null) archive = text(m[2].replace(/<br\s*\/?>[\s\S]*$/i, ""));
    else if (groups.length) {
      const code = text(m[3]), name = text(m[4]), description = text(m[5] || "");
      groups.at(-1).categories.push({ code, name, ...(archive ? { archive } : {}), description, brief: briefOf(name, description) });
    }
  }
  return groups.filter(g => g.categories.length);
}
