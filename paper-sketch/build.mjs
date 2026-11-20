// Usage: node build.mjs <paper.json> <out.html>
// Validates the paper JSON, then injects it and the title into template.html next to this script.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [src, out] = process.argv.slice(2);
if (!src || !out) { console.error("usage: node build.mjs <paper.json> <out.html>"); process.exit(2); }

const data = JSON.parse(readFileSync(src, "utf8")); // throws on invalid JSON: fail loudly before publishing
const template = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "template.html"), "utf8");

// Run the template's own validate() so the page and the build share one set of rules.
const m = template.match(/\/\*validate:start\*\/([\s\S]*?)\/\*validate:end\*\//);
if (!m) { console.error("template.html has no validate block"); process.exit(1); }
const errors = new Function(m[1] + "\nreturn validate;")()(data);
if (errors.length) { console.error("paper JSON has problems:\n- " + errors.join("\n- ")); process.exit(1); }

const escHtml = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// "<" escaped so text like "</script>" inside the JSON can't close the tag.
const json = JSON.stringify(data).replace(/</g, "\\u003c");

const doodles = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "doodles.js"), "utf8");
const html = template
  .replace("__PAPER_TITLE__", () => escHtml(data.title))
  .replace("__PAPER_JSON__", () => json)
  .replace("/*__DOODLES__*/", () => doodles);

if (/__PAPER_JSON__|__PAPER_TITLE__|__DOODLES__/.test(html)) { console.error("placeholder left in output"); process.exit(1); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log("wrote", out);
