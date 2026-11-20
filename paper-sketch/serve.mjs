// Local library server: serves site/ and runs sketch jobs with Claude Code on this machine.
// Usage (from the repo root): node paper-sketch/serve.mjs [port] [--refresh]
//   --refresh  fetch fresh Discover data before serving (about a minute)
// Jobs: queued → preparing (download + parse, no Claude) → ready (shows an estimate, waits for Start)
//       → starting → writing (Claude Code) → done | failed | cancelled
// Only for local use: listens on 127.0.0.1, and job requests must come from this page (see allowed()).
import { createServer } from "node:http";
import { readFile, stat, writeFile, mkdir, appendFile } from "node:fs/promises";
import { existsSync, readFileSync, statSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join, extname, resolve, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const siteDir = join(repo, "site"), workDir = join(repo, ".work"), usageLog = join(workDir, "usage.jsonl");
const args = process.argv.slice(2);
const port = Number(args.find(a => /^\d+$/.test(a)) || 8000);
const node = process.execPath;

function rebuild() {
  const r = spawnSync(node, [join(repo, "paper-sketch/build-site.mjs"), join(repo, "paper-sketches"), siteDir], { cwd: repo, encoding: "utf8" });
  if (r.status !== 0) throw new Error("site build failed:\n" + r.stderr);
}
rebuild();
// Discover data: no CI refreshes it in local-only use, so refresh when missing or older than 12 hours, then twice a day
const discoverFile = join(siteDir, "discover.json");
function refreshDiscover() {
  console.log("fetching Discover data…");
  spawn(node, [join(repo, "paper-sketch/fetch-discover.mjs"), join(repo, "paper-sketches"), discoverFile], { cwd: repo, stdio: "inherit" });
}
const stale = () => { try { return Date.now() - statSync(discoverFile).mtimeMs > 12 * 3600e3; } catch { return true; } };
if (args.includes("--refresh") || stale()) refreshDiscover();
setInterval(() => { if (stale()) refreshDiscover(); }, 3600e3).unref();

// ---- models: checked once at startup with a one-line prompt; only the ones that answer are offered ----
// weight is a plain-language hint: Claude Pro usage limits aren't published per model, so no numbers.
const MODELS = [
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", weight: "lighter on your usage limits; usually enough for this task" },
  { id: "claude-opus-5-5", label: "Opus 5.5", weight: "uses your limits faster; best for dense, math-heavy papers" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5", weight: "lightest; more likely to miss details" },
  { id: "claude-fable-5-2", label: "Fable 5.2", weight: "heaviest; rarely needed for a sketch" }
].map(m => ({ ...m, ok: null }));
const run = (cmd, argv, onData) => new Promise(done => {
  const child = spawn(cmd, argv, { cwd: repo, windowsHide: true });
  let out = "";
  child.stdout?.on("data", d => { out += d; onData?.(d); }); child.stderr?.on("data", d => onData?.(d));
  child.on("error", e => done({ code: -1, out, error: e }));
  child.on("close", code => done({ code, out }));
});
(async () => {
  for (const m of MODELS) {
    const r = await run("claude", ["-p", "Reply with exactly: OK", "--model", m.id, "--max-turns", "1", "--output-format", "json"]);
    let j = {}; try { j = JSON.parse(r.out); } catch {}
    m.ok = r.code === 0 && !j.is_error;
    if (!m.ok) m.note = r.error?.code === "ENOENT" ? "Claude Code CLI not found" : "not available on this account";
  }
  console.log("models:", MODELS.map(m => `${m.label} ${m.ok ? "ok" : "unavailable"}`).join(", "));
})();

// ---- estimates: tokens processed per paper token, from past runs (.work/usage.jsonl) ----
const ROUGH_RATIO = 12; // shortcut: first-run guess (a run re-reads the paper ~a dozen times, mostly cached); replaced by real runs
function estimate(paperTokens) {
  let rows = [];
  try { rows = readFileSync(usageLog, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch {}
  const ratio = list => { const r = list.map(x => x.totalTokens / x.paperTokens).sort((a, b) => a - b); return r[Math.floor(r.length / 2)]; };
  return MODELS.filter(m => m.ok !== false).map(m => {
    const mine = rows.filter(x => x.model === m.id), any = rows;
    const [r, basis] = mine.length ? [ratio(mine), `from ${mine.length} past run${mine.length > 1 ? "s" : ""}`]
      : any.length ? [ratio(any), "from runs with other models"] : [ROUGH_RATIO, "rough guess until your first sketch"];
    return { model: m.id, tokens: Math.round(paperTokens * r), basis };
  });
}

// ---- jobs ----
const ARXIV_ID = /^(\d{4}\.\d{4,5}|[a-z-]+(\.[A-Z]{2})?\/\d{7})$/; // new-style or old-style ids, version stripped
const LIMIT = /usage limit|limit reached|rate limit|out of (extra )?usage|resets? (at|in) /i;
const jobs = []; // {id, status, phase, queued, started, finished, paperTokens, estimates, model, usage, log, error}
const name = id => id.replace("/", "_");
const fileFor = id => join(repo, "paper-sketches", name(id) + ".json");
const python = join(repo, "paper-sketch", ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const keep = job => d => { job.log = (job.log + d).slice(-6000); };

// Claude does only the writing; tools are pre-approved one by one (headless runs deny anything else).
const CLAUDE_FLAGS = ["--permission-mode", "acceptEdits", "--max-turns", "80", "--output-format", "json",
  "--allowedTools", "Read,Write,Edit,Glob,Grep,Bash(curl *),Bash(node *),Bash(wc *),Bash(head *),Bash(ls *)"];
const claudePrompt = (id, md) => `sketch this paper https://arxiv.org/abs/${id}\n\n`
  + "This is an unattended run started from the local library. The PDF is already downloaded and parsed with the skill's "
  + `Docling parser: read ${md} instead of doing steps 1 and 2 (it is the parser's output; read it all in chunks). `
  + `Then follow the paper-sketch skill: write paper-sketches/${name(id)}.json, including the library fields from step 3b, `
  + `check it as in step 4, and make sure \`node paper-sketch/build.mjs paper-sketches/${name(id)}.json .work/${name(id)}/check.html\` passes. `
  + "Do not publish an artifact, do not commit or push, and do not ask questions: if something blocks you, stop and explain why.";

async function prepare(job) {
  const dir = join(workDir, name(job.id)), pdf = join(dir, "paper.pdf"), md = join(dir, "paper.md");
  await mkdir(dir, { recursive: true });
  if (!existsSync(md)) { // parsed output is reused after a cancel, failure or usage-limit stop
    job.phase = "downloading";
    const r = await fetch(`https://arxiv.org/pdf/${job.id}`, { headers: { "user-agent": "paper-sketches-local/1.0" }, signal: AbortSignal.timeout(60000) });
    const bytes = Buffer.from(await r.arrayBuffer());
    if (!r.ok || bytes.subarray(0, 4).toString() !== "%PDF") throw new Error(`arXiv did not return a PDF (HTTP ${r.status}).`);
    await writeFile(pdf, bytes);
    job.phase = "parsing the PDF";
    if ((await run(python, [join(repo, "paper-sketch/parse.py"), pdf, md], keep(job))).code !== 0) throw new Error("The Docling parser failed (see log).");
  }
  job.paperTokens = Math.round((await readFile(md, "utf8")).length / 4); // ~4 characters per token
  job.estimates = estimate(job.paperTokens);
}

async function write(job) {
  job.phase = "writing the sketch";
  const r = await run("claude", ["-p", claudePrompt(job.id, `.work/${name(job.id)}/paper.md`), "--model", job.model, ...CLAUDE_FLAGS], keep(job));
  let res = {}; try { res = JSON.parse(r.out); } catch {}
  const u = res.usage || {};
  job.usage = { input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0,
    output: u.output_tokens || 0, turns: res.num_turns || 0 };
  job.usage.total = job.usage.input + job.usage.cacheRead + job.usage.cacheWrite + job.usage.output;
  const text = `${res.result || ""}\n${job.log}`;
  if (r.code !== 0 || res.is_error) throw new Error(LIMIT.test(text) ? "Usage limit reached: try again after your limit resets (the parsed paper is kept)."
    : `Claude stopped with an error: ${String(res.result || "").slice(0, 300) || "see log"}`);
  if (!existsSync(fileFor(job.id))) throw new Error("Claude finished without writing the sketch file: " + String(res.result || "").slice(0, 300));
  await appendFile(usageLog, JSON.stringify({ id: job.id, model: job.model, paperTokens: job.paperTokens, totalTokens: job.usage.total,
    ...job.usage, date: new Date().toISOString() }) + "\n");
  job.phase = "rebuilding the site";
  rebuild();
}

let preparing = false, writing = false;
async function pump() {
  if (!preparing) { const job = jobs.find(j => j.status === "queued"); if (job) {
    preparing = true; Object.assign(job, { status: "preparing", started: new Date().toISOString(), log: "" });
    try { await prepare(job); job.status = "ready"; job.phase = ""; } catch (e) { job.status = "failed"; job.error = e.message; }
    preparing = false; pump();
  } }
  if (!writing) { const job = jobs.find(j => j.status === "starting"); if (job) {
    writing = true; job.status = "writing"; job.writeStarted = new Date().toISOString();
    try { await write(job); job.status = "done"; } catch (e) { job.status = "failed"; job.error = e.message; }
    job.finished = new Date().toISOString(); job.phase = ""; writing = false; pump();
  } }
}

// CSRF guard: browsers won't let another site send this custom header without a preflight we never answer,
// and the Origin must be this server's own page.
const allowed = req => req.headers["x-paper-sketch"] === "1"
  && [`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin);
const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const send = (res, code, body, type = "application/json; charset=utf-8") => { res.writeHead(code, { "content-type": type, "cache-control": "no-store" }); res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const readBody = async req => { let b = ""; for await (const c of req) { b += c; if (b.length > 1000) break; } try { return JSON.parse(b); } catch { return {}; } };
const cleanId = v => String(v || "").trim().replace(/^https?:\/\/arxiv\.org\/(abs|pdf)\//, "").replace(/(v\d+|\.pdf)$/, "");
const active = j => !["done", "failed", "cancelled"].includes(j.status);

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === "/api/health") return send(res, 200, { ok: true, local: true });
  if (url.pathname === "/api/models") return send(res, 200, MODELS);
  if (url.pathname === "/api/jobs") return send(res, 200, jobs.map(({ log, ...j }) => ({ ...j, tail: j.status === "failed" ? log.slice(-600) : "" })));
  if (url.pathname.startsWith("/api/") && req.method === "POST") {
    if (!allowed(req)) return send(res, 403, { error: "Requests are only accepted from this library page." });
    const body = await readBody(req), id = cleanId(body.id);
    if (!ARXIV_ID.test(id)) return send(res, 400, { error: "That is not an arXiv id or link." });
    const job = jobs.findLast(j => j.id === id && active(j));
    if (url.pathname === "/api/sketch") {
      if (existsSync(fileFor(id))) return send(res, 409, { error: "Already sketched.", id });
      if (!job) jobs.push({ id, status: "queued", queued: new Date().toISOString(), log: "" });
      pump(); return send(res, 202, { id });
    }
    if (url.pathname === "/api/start") {
      const model = MODELS.find(m => m.id === body.model && m.ok);
      if (!job || job.status !== "ready") return send(res, 409, { error: "This paper isn't waiting to start." });
      if (!model) return send(res, 400, { error: "That model isn't available." });
      Object.assign(job, { status: "starting", model: model.id }); pump(); return send(res, 202, { id });
    }
    if (url.pathname === "/api/cancel") {
      if (!job || !["queued", "ready"].includes(job.status)) return send(res, 409, { error: "Only waiting jobs can be cancelled." });
      job.status = "cancelled"; job.finished = new Date().toISOString(); return send(res, 200, { id });
    }
  }
  // static files from site/
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "") || "index.html";
  const file = join(siteDir, rel);
  if (!file.startsWith(siteDir)) return send(res, 403, "forbidden", "text/plain");
  try {
    const target = (await stat(file)).isDirectory() ? join(file, "index.html") : file;
    send(res, 200, await readFile(target), TYPES[extname(target)] || "application/octet-stream");
  } catch { send(res, 404, "not found", "text/plain"); }
}).listen(port, "127.0.0.1", () => console.log(`library at http://localhost:${port}  (Ctrl+C to stop)`));
