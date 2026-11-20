// Usage: node build.mjs <paper.json> <out.html>
// Validates the paper JSON, then injects it, the title and doodles.js into template.html next to this script.
// Also exports buildPage(data) for build-site.mjs.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const template = readFileSync(join(here, "template.html"), "utf8");
const doodles = readFileSync(join(here, "doodles.js"), "utf8");

// Run the template's own validate() so the page and the build share one set of rules.
const m = template.match(/\/\*validate:start\*\/([\s\S]*?)\/\*validate:end\*\//);
if (!m) throw new Error("template.html has no validate block");
export const validate = new Function(m[1] + "\nreturn validate;")();

const escHtml = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function buildPage(data) {
  const errors = validate(data);
  if (errors.length) return { html: "", errors };
  // "<" escaped so text like "</script>" inside the JSON can't close the tag.
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const html = template
    .replace("__PAPER_TITLE__", () => escHtml(data.title))
    .replace("__PAPER_JSON__", () => json)
    .replace("/*__DOODLES__*/", () => doodles);
  if (/__PAPER_JSON__|__PAPER_TITLE__|__DOODLES__/.test(html)) return { html: "", errors: ["placeholder left in output"] };
  return { html, errors: [] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [src, out] = process.argv.slice(2);
  if (!src || !out) { console.error("usage: node build.mjs <paper.json> <out.html>"); process.exit(2); }
  const data = JSON.parse(readFileSync(src, "utf8")); // throws on invalid JSON: fail loudly before publishing
  const { html, errors } = buildPage(data);
  if (errors.length) { console.error("paper JSON has problems:\n- " + errors.join("\n- ")); process.exit(1); }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  console.log("wrote", out);
}
