#!/usr/bin/env node
// One-command install + launch:  npx paper-visualizer [--port 8000] [--no-open] [--setup-only]
// Checks Node, prepares the Docling parser environment (via uv when available, so no
// system Python 3.12 is needed; otherwise a detected python3.12), installs the
// paper-sketch skill into ~/.claude/skills, starts the library and opens the browser
// (first run lands on the guided /setup page). Everything stays on this machine.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DOCLING_PIN = "docling==2.148.0";
export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const venvPython = (base = root, plat = platform()) =>
  join(base, "paper-sketch", ".venv", plat === "win32" ? "Scripts/python.exe" : "bin/python");
export const skillTarget = (home = homedir()) => join(home, ".claude", "skills", "paper-sketch");
export const nodeOk = (version = process.versions.node) => Number(version.split(".")[0]) >= 22;
export const openCommand = (url, plat = platform()) =>
  plat === "win32" ? ["cmd", ["/c", "start", "", url]]
  : plat === "darwin" ? ["open", [url]] : ["xdg-open", [url]];

const run = (cmd, argv, opts = {}) => spawnSync(cmd, argv, { stdio: "inherit", windowsHide: true, ...opts });
const has = cmd => spawnSync(cmd, ["--version"], { stdio: "ignore", windowsHide: true }).status === 0;
const step = msg => console.log("\n▸ " + msg);

function ensureParser() {
  const python = venvPython();
  if (existsSync(python) && spawnSync(python, ["-c", "import docling"], { stdio: "ignore" }).status === 0) {
    step("Docling parser already installed."); return true;
  }
  const venv = join(root, "paper-sketch", ".venv");
  if (has("uv")) {
    step("Preparing the Docling parser with uv (downloads Python 3.12 + Docling; a few hundred MB, once)…");
    if (run("uv", ["venv", "--python", "3.12", venv]).status !== 0) return false;
    return run("uv", ["pip", "install", "--python", python, DOCLING_PIN]).status === 0;
  }
  const py = ["python3.12", "py"].find(c => has(c));
  if (py) {
    step(`Preparing the Docling parser with ${py} (downloads Docling; a few hundred MB, once)…`);
    const argv = py === "py" ? ["-3.12", "-m", "venv", venv] : ["-m", "venv", venv];
    if (run(py, argv).status !== 0) return false;
    return run(python, ["-m", "pip", "install", DOCLING_PIN]).status === 0;
  }
  console.error(`\nNo uv and no Python 3.12 found. Install uv (https://docs.astral.sh/uv/) — it fetches
Python for you — or Python 3.12 (https://www.python.org/downloads/), then run this again.
The library still starts below; sketching new papers needs the parser.`);
  return false;
}

function installSkill() {
  const target = skillTarget();
  try {
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(root, "paper-sketch"), target, { recursive: true,
      filter: src => !src.includes(`${join("paper-sketch", ".venv")}`) && !src.endsWith(".venv") });
    // the skill shares the parser environment: point it at the repo venv via a marker file
    step(`Skill installed to ${target} (say "sketch this paper <link>" in Claude Code).`);
  } catch (e) { console.error("Skill install skipped: " + e.message); }
}

function main() {
  const args = process.argv.slice(2);
  const port = Number((args.find(a => a.startsWith("--port=")) || "").split("=")[1]) || 8000;
  if (!nodeOk()) { console.error(`Paper Visualizer needs Node.js 22+ (you have ${process.versions.node}). https://nodejs.org`); process.exit(1); }
  ensureParser();
  installSkill();
  if (args.includes("--setup-only")) { step("Setup done. Start the library with: npx paper-visualizer"); return; }
  const firstRun = !existsSync(join(root, ".work", "setup-done"));
  const url = `http://localhost:${port}${firstRun ? "/setup" : ""}`;
  step(`Starting the library at ${url}  (Ctrl+C to stop)`);
  const server = spawn(process.execPath, [join(root, "paper-sketch", "serve.mjs"), String(port)],
    { cwd: root, stdio: "inherit", windowsHide: true });
  if (!args.includes("--no-open")) {
    setTimeout(() => { const [cmd, argv] = openCommand(url); spawn(cmd, argv, { stdio: "ignore", detached: true }).unref(); }, 1500);
  }
  server.on("exit", code => process.exit(code ?? 0));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
