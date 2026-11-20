import { readFileSync, writeFileSync } from "node:fs";
const d = JSON.parse(readFileSync("fixture-full.json", "utf8"));
d.panels[0].ref = "";
writeFileSync("fixture-badref.json", JSON.stringify(d));
