// Test helper: inject JSON into the template WITHOUT build-time validation, to test the page's own guards.
import { readFileSync, writeFileSync } from "node:fs";
const [src, out] = process.argv.slice(2);
const t = readFileSync(new URL("../paper-sketch/template.html", import.meta.url), "utf8");
const doodles = readFileSync(new URL("../paper-sketch/doodles.js", import.meta.url), "utf8");
writeFileSync(out, t.replace("__PAPER_TITLE__", "raw").replace("/*__DOODLES__*/", () => doodles)
  .replace("__PAPER_JSON__", () => readFileSync(src, "utf8").replace(/</g, "\\u003c")));
