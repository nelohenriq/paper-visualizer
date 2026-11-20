// Test helper: a small demo library (the real Attention paper + fixtures given categories/tags) in tests/out/demo-papers.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
const out = new URL("./out/demo-papers/", import.meta.url);
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
writeFileSync(new URL("1706.03762.json", out), JSON.stringify(read("../paper-sketches/1706.03762.json")));
writeFileSync(new URL("0000.00001.json", out), JSON.stringify({ ...read("./fixture-full.json"), title: "Sketching Papers Saves Time", categories: ["cs.CL", "cs.HC"], tags: ["reading"] }));
writeFileSync(new URL("hep-th_9901001.json", out), JSON.stringify(read("./fixture-minimal.json")));
console.log("demo library written");
