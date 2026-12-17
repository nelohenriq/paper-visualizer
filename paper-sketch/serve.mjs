// Local library server: serves site/ and runs sketch jobs with Claude Code on this machine.
// Usage (from the repo root): node paper-sketch/serve.mjs [port] [--refresh]
//   --refresh  fetch fresh Discover data before serving (about a minute)
// Jobs: queued → preparing (download + parse, no Claude) → ready (shows an estimate, waits for Start)
//       → starting → writing (Claude Code) → done | failed | cancelled
// A writing run can be cancelled and is stopped after WRITE_TIMEOUT (PS_WRITE_TIMEOUT_MIN, default 30 minutes).
// The queue is kept in .work/jobs.json, so restarting this server keeps it (see jobstore.mjs).
// Only for local use: listens on 127.0.0.1, and job requests must come from this page (see allowed()).
import { createServer } from "node:http";
import { readFile, stat, writeFile, mkdir, appendFile, rm } from "node:fs/promises";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join, extname, resolve, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { classify, lookupS2, uploadId } from "./resolve.mjs";
import { paperPreview, describeStep } from "./preview.mjs";
import { estimateTokens, median } from "./estimate.mjs";
import * as P from "./providers.mjs";
import { detectLocalServers, localProvider } from "./local-models.mjs";
import { isCategory } from "./categories.mjs";
import { translateSketch, freeModel } from "./translate.mjs";
import { discoverStale } from "./discover-lib.mjs";
import { pendingSketches, publishSketches } from "./publish.mjs";
import { restoreJobs, readJobs, writeJobs } from "./jobstore.mjs";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const siteDir = join(repo, "site"), workDir = process.env.PS_WORK_DIR ? resolve(process.env.PS_WORK_DIR) : join(repo, ".work"), usageLog = join(workDir, "usage.jsonl");
const args = process.argv.slice(2);
const port = Number(args.find(a => /^\d+$/.test(a)) || 8000);
const node = process.execPath;
const CLAUDE = process.env.PS_CLAUDE_BIN || "claude"; // tests swap in a stand-in
// how long Claude may spend writing one sketch; a stuck or looping run is stopped instead of using usage for ever
const WRITE_TIMEOUT = Math.round((Number(process.env.PS_WRITE_TIMEOUT_MIN) || 30) * 60e3);

function rebuild() {
  const r = spawnSync(node, [join(repo, "paper-sketch/build-site.mjs"), join(repo, "paper-sketches"), siteDir], { cwd: repo, encoding: "utf8" });
  if (r.status !== 0) throw new Error("site build failed:\n" + r.stderr);
}
rebuild();
// Discover data: no CI refreshes it in local-only use, so refresh it here: when missing or 12 hours old, and when arXiv has
// announced a mailing that discover.json does not hold yet (see discoverStale), checked every 10 minutes
const discoverFile = join(siteDir, "discover.json");
let discoverRun = null, discoverAgain = false; // one fetch at a time; a change of topics during a fetch runs it once more after
function refreshDiscover() {
  if (discoverRun) { discoverAgain = true; return; }
  console.log("fetching Discover data…");
  discoverRun = spawn(node, [join(repo, "paper-sketch/fetch-discover.mjs"), join(repo, "paper-sketches"), discoverFile], { cwd: repo, stdio: "inherit" });
  discoverRun.on("close", () => { discoverRun = null; if (discoverAgain) { discoverAgain = false; refreshDiscover(); } });
}
const stale = () => { let d = null; try { d = JSON.parse(readFileSync(discoverFile, "utf8")); } catch {} return discoverStale(d); };
// the arXiv categories Discover follows (interests.json), changed one at a time from the categories page
const interestsFile = join(repo, "interests.json");
const readInterests = () => { try { const c = JSON.parse(readFileSync(interestsFile, "utf8")).categories; return Array.isArray(c) ? c.filter(x => typeof x === "string") : []; } catch { return []; } };
function writeInterests(list) {
  let data = {}; try { data = JSON.parse(readFileSync(interestsFile, "utf8")); } catch {}
  const oneLine = "[" + list.map(c => JSON.stringify(c)).join(", ") + "]"; // keeps the file as it was written by hand
  writeFileSync(interestsFile, JSON.stringify({ ...data, categories: list }, null, 2).replace(/"categories": \[[\s\S]*?\]/, `"categories": ${oneLine}`) + "\n");
}
let discoverTimer = null; // several clicks in a row make one fetch
const scheduleDiscover = () => { clearTimeout(discoverTimer); discoverTimer = setTimeout(() => { discoverTimer = null; refreshDiscover(); }, 3000); };
const interestsView = () => ({ categories: readInterests(), refreshing: !!(discoverRun || discoverTimer), updated: (() => { try { return statSync(discoverFile).mtime.toISOString(); } catch { return null; } })() });
if (!process.env.PS_NO_DISCOVER && (args.includes("--refresh") || stale())) refreshDiscover(); // PS_NO_DISCOVER: tests stay offline
setInterval(() => { if (!process.env.PS_NO_DISCOVER && !discoverRun && !discoverTimer && stale()) refreshDiscover(); }, 600e3).unref();

// ---- models: checked once at startup with a one-line prompt; only the ones that answer are offered ----
// weight is a plain-language hint: Claude Pro usage limits aren't published per model, so no numbers.
const MODELS = [
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", weight: "lighter on your usage limits; usually enough for this task" },
  { id: "claude-opus-5-5", label: "Opus 5.5", weight: "uses your limits faster; best for dense, math-heavy papers" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5", weight: "lightest; more likely to miss details" },
  { id: "claude-fable-5-2", label: "Fable 5.2", weight: "heaviest; rarely needed for a sketch" }
].map(m => ({ ...m, ok: null }));
// onData gets stdout and stderr; onOut, when given, gets stdout instead
// opts.env replaces the environment (another provider); opts.timeout kills the run after that many ms;
// opts.onChild gets the process, so a run can be cancelled
const stop = child => { child.kill(); setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); }, 5000).unref(); };
const run = (cmd, argv, onData, onOut, opts = {}) => new Promise(done => {
  // stdin closed: Claude Code otherwise waits 3 s for piped input on every run
  const child = spawn(cmd, argv, { cwd: repo, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], ...(opts.env ? { env: opts.env } : {}) });
  let out = "", timedOut = false;
  opts.onChild?.(child);
  const timer = opts.timeout ? setTimeout(() => { timedOut = true; stop(child); }, opts.timeout) : null;
  child.stdout?.on("data", d => { out += d; (onOut || onData)?.(d); }); child.stderr?.on("data", d => onData?.(d));
  child.on("error", e => { clearTimeout(timer); done({ code: -1, out, error: e }); });
  child.on("close", code => { clearTimeout(timer); done({ code, out, timedOut }); });
});
// Headless runs leave out the user's MCP servers, user-level hooks and plugins, and all but the tools a sketch needs:
// together they were ~58k tokens re-sent on every turn (measured 2026-11-20), against ~9k without them.
const SLIM = ["--strict-mcp-config", "--setting-sources", "project,local", "--tools", "Read,Write,Edit,Glob,Grep,Bash"];
(async () => {
  for (const m of MODELS) {
    const r = await run(CLAUDE, ["-p", "Reply with exactly: OK", "--model", m.id, "--max-turns", "1", "--output-format", "json", ...SLIM]);
    let j = {}; try { j = JSON.parse(r.out); } catch {}
    m.ok = r.code === 0 && !j.is_error;
    const u = j.usage || {}; // what one turn costs before any paper: system prompt, tools, instructions in context
    if (m.ok) m.overhead = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    if (!m.ok) m.note = r.error?.code === "ENOENT" ? "Claude Code CLI not found" : "not available on this account";
  }
  console.log("models:", MODELS.map(m => `${m.label} ${m.ok ? "ok" : "unavailable"}`).join(", "));
})();

// ---- other providers (see providers.mjs): checked when saved, not at startup, so free request quotas aren't spent ----
const providersFile = join(workDir, "providers.json");
let providers = P.load(providersFile);
const providerOf = id => providers.find(p => P.pickerId(p) === id);
const allModels = () => [...MODELS, ...providers.map(p => ({ id: P.pickerId(p), label: `${p.name} · ${p.model}`, provider: p.name,
  weight: `through ${p.name}, nothing comes off your Claude limits; free models are weaker at long tasks and may fail the build check`,
  ok: p.ok === true }))];
async function probe(p) {
  const first = await P.ping(p);
  if (!first.ok) { Object.assign(p, first, { checked: new Date().toISOString() }); await P.save(providersFile, providers); return p; }
  const word = P.probeWord(), rel = `.work/probe-${p.id}.txt`;
  await mkdir(workDir, { recursive: true });
  await writeFile(join(repo, rel), `The answer word is ${word}.\n`);
  const r = await run(CLAUDE, ["-p", `Use the Read tool to open ${rel}, then reply with only the answer word written in it.`,
    "--model", p.model, "--max-turns", "4", "--output-format", "json", "--allowedTools", "Read", ...SLIM], null, null, { env: P.envFor(p), timeout: 120000 });
  await rm(join(repo, rel), { force: true });
  Object.assign(p, P.judgeProbe(r, word), { checked: new Date().toISOString() });
  await P.save(providersFile, providers);
  return p;
}

// ---- estimates (see estimate.mjs) ----
const instructionTokens = () => { try { return Math.round(readFileSync(join(repo, "paper-sketch/SKILL.md"), "utf8").length / 4); } catch { return 4000; } };
function estimate(paperTokens) {
  let rows = [];
  try { rows = readFileSync(usageLog, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch {}
  return allModels().filter(m => m.ok !== false).map(m => {
    const mine = rows.filter(x => x.model === m.id), use = mine.length ? mine : rows;
    const basis = mine.length ? `from ${mine.length} past run${mine.length > 1 ? "s" : ""}` : rows.length ? "from runs with other models" : "rough guess until your first sketch";
    // time: seconds per paper token from timed runs (logged since the waiting panel), this model's first
    const timed = (mine.some(x => x.seconds) ? mine : rows).filter(x => x.seconds);
    return { model: m.id, ...estimateTokens(use, paperTokens, m.overhead ?? 10000, instructionTokens()), basis,
      seconds: timed.length ? Math.round(paperTokens * median(timed.map(x => x.seconds / x.paperTokens))) : null };
  });
}

// ---- jobs ----
const LIMIT = /usage limit|limit reached|rate limit|out of (extra )?usage|resets? (at|in) /i;
const jobs = []; let seq = 0; const children = new Map(); // children: a writing job → its Claude process // {key, id, arxiv | s2 | pdf, source, title, status, phase, queued, started, finished, paperTokens, estimates, model, usage, log, error}
const active = j => !["done", "failed", "cancelled"].includes(j.status);
const name = id => id.replace("/", "_");
const fileFor = id => join(repo, "paper-sketches", name(id) + ".json");
const python = join(repo, "paper-sketch", ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const keep = job => d => { job.log = (job.log + d).slice(-6000); };

// Claude does only the writing; tools are pre-approved one by one (headless runs deny anything else).
const CLAUDE_FLAGS = ["--permission-mode", "acceptEdits", "--max-turns", "80", "--output-format", "stream-json", "--verbose", // one event per step, for the waiting panel
  "--allowedTools", "Read,Write,Edit,Glob,Grep,Bash(curl *),Bash(node *),Bash(wc *),Bash(head *),Bash(ls *)", ...SLIM];
// SLIM leaves skills out, so the prompt names the skill's file instead of the skill
const claudePrompt = (job, md, id = job.id) => `Sketch this paper: ${job.arxiv ? "https://arxiv.org/abs/" + id : job.upload ? `the PDF the user uploaded (${job.source})` : job.source}\n\n`
  + "Read paper-sketch/SKILL.md first and follow it: it is the paper-sketch skill. "
  + "This is an unattended run started from the local library. The paper is already downloaded and parsed with the skill's "
  + `Docling parser: read ${md} instead of doing steps 1 and 2 (it is the parser's output; read it all in chunks). `
  + `Then follow the skill: write paper-sketches/${name(id)}.json, including the library fields from step 3b, `
  + `check it as in step 4, and make sure \`node paper-sketch/build.mjs paper-sketches/${name(id)}.json .work/${name(id)}/check.html\` passes. `
  + (job.arxiv ? "" : job.upload ? "This paper was uploaded, not linked: leave out url, categories, suggestions and tags. "
    : `This paper is not on arXiv: set "url" to ${job.source} and leave out categories, suggestions and tags. `)
  + "Do not publish an artifact, do not commit or push, and do not ask questions: if something blocks you, stop and explain why.";

async function prepare(job) {
  if (job.s2) { // a Semantic Scholar or DOI link: find the arXiv id, or failing that a free PDF
    job.phase = "looking it up on Semantic Scholar";
    const r = await lookupS2(job.s2);
    job.title = r.title; delete job.s2;
    if (r.arxiv) {
      if (existsSync(fileFor(r.arxiv))) throw new Error(`Already in your library as ${r.arxiv}.`);
      if (jobs.some(j => j !== job && j.id === r.arxiv && active(j))) throw new Error(`Already in the queue as ${r.arxiv}.`);
      Object.assign(job, { id: r.arxiv, arxiv: true });
    } else job.pdf = r.pdf;
  }
  const dir = join(workDir, name(job.id)), pdf = join(dir, "paper.pdf"), md = join(dir, "paper.md");
  await mkdir(dir, { recursive: true });
  const UA = { "user-agent": "paper-sketches-local/1.0" };
  if (!existsSync(md) && job.arxiv) { // arXiv's own HTML: exact text, LaTeX and tables, parsed in seconds instead of minutes
    job.phase = "fetching arXiv's HTML version";
    const r = await fetch(`https://arxiv.org/html/${job.id}`, { headers: UA, signal: AbortSignal.timeout(60000) }).catch(() => null);
    const page = r?.ok ? await r.text() : "";
    if (page.includes("ltx_document")) { // a LaTeXML conversion, not arXiv's "no HTML for this paper" page
      const file = join(dir, "paper.html");
      await writeFile(file, page);
      job.phase = "parsing the HTML";
      const ok = (await run(python, [join(repo, "paper-sketch/parse.py"), file, md], keep(job))).code === 0;
      if (!ok || (await stat(md)).size < 5000) { job.log += "\nThe HTML version gave too little text; using the PDF.\n"; await rm(md, { force: true }); }
    }
  }
  if (!existsSync(md)) { // parsed output is reused after a cancel, failure or usage-limit stop
    if (!job.upload) { // an uploaded PDF is already in place
      job.phase = "downloading the PDF";
      const r = await fetch(job.arxiv ? `https://arxiv.org/pdf/${job.id}` : job.pdf, { headers: UA, signal: AbortSignal.timeout(90000) });
      const bytes = Buffer.from(await r.arrayBuffer());
      if (!r.ok || bytes.subarray(0, 4).toString() !== "%PDF") throw new Error(job.arxiv ? `arXiv did not return a PDF (HTTP ${r.status}).`
        : `That link did not give a PDF (HTTP ${r.status}). If it is a paper's web page, paste the link to its PDF instead.`);
      await writeFile(pdf, bytes);
    }
    job.phase = "parsing the PDF (a few minutes on this machine)";
    const r = await run(python, [join(repo, "paper-sketch/parse.py"), pdf, md], keep(job));
    if (r.code !== 0) throw new Error(/parse\.py: (.*)/.exec(job.log)?.[1] || "The Docling parser failed (see log)."); // its own message for bad PDFs
  }
  const text = await readFile(md, "utf8");
  job.paperTokens = Math.round(text.length / 4); // ~4 characters per token
  job.paperLines = text.split("\n").length;
  job.estimates = estimate(job.paperTokens);
}

async function write(job) {
  job.steps = [];
  const step = text => { if (job.steps.at(-1)?.text !== text) job.steps = [...job.steps, { text, at: new Date().toISOString() }].slice(-40); job.phase = text; };
  const prov = providerOf(job.model), who = prov ? prov.name : "Claude";
  step("Starting " + who);
  job.expectSeconds = job.estimates?.find(e => e.model === job.model)?.seconds ?? null;
  let res = {}, buf = "";
  const onEvent = line => { // stream-json: one JSON object per line
    let ev; try { ev = JSON.parse(line); } catch { return; }
    if (ev.type === "result") res = ev;
    else if (ev.type === "assistant") for (const c of ev.message?.content || []) {
      if (c.type === "tool_use") step(describeStep(c, job.paperLines));
      else if (c.type === "thinking") step("Thinking it over");
    }
  };
  const r = await run(CLAUDE, ["-p", claudePrompt(job, `.work/${name(job.id)}/paper.md`), "--model", prov ? prov.model : job.model, ...CLAUDE_FLAGS], keep(job),
    d => { buf += d; const lines = buf.split("\n"); buf = lines.pop(); lines.forEach(onEvent); },
    { ...(prov ? { env: P.envFor(prov) } : {}), timeout: WRITE_TIMEOUT, onChild: c => children.set(job, c) });
  children.delete(job);
  onEvent(buf);
  job.seconds = Math.round((Date.now() - new Date(job.writeStarted)) / 1000);
  const u = res.usage || {};
  job.usage = { input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0,
    output: u.output_tokens || 0, turns: res.num_turns || 0 };
  job.usage.total = job.usage.input + job.usage.cacheRead + job.usage.cacheWrite + job.usage.output;
  if (job.cancelRequested || r.timedOut) { // a half-written sketch would break the library build and block a new try
    await rm(fileFor(job.id), { force: true });
    if (job.cancelRequested) throw Object.assign(new Error("Cancelled while writing."), { cancelled: true });
    throw new Error(`${who} was stopped after ${Math.round(WRITE_TIMEOUT / 60e3)} minutes without finishing the sketch (the parsed paper is kept: try again below, or with another model).`);
  }
  const text = `${res.result || ""}\n${job.log}`;
  if (r.code !== 0 || res.is_error) {
    job.limit = LIMIT.test(text);
    throw new Error(job.limit ? (prov ? `${who} says a rate or usage limit was reached: try later or with another model below.`
      : "Usage limit reached: try again after your limit resets, or with another provider below (the parsed paper is kept).")
      : `${who} stopped with an error: ${String(res.result || "").slice(0, 300) || "see log"}`);
  }
  if (!existsSync(fileFor(job.id))) throw new Error(`${who} finished without writing the sketch file: ` + String(res.result || "").slice(0, 300));
  await appendFile(usageLog, JSON.stringify({ id: job.id, model: job.model, ...(prov ? { provider: prov.name, modelName: prov.model } : {}), paperTokens: job.paperTokens, totalTokens: job.usage.total,
    ...job.usage, seconds: job.seconds, overhead: prov ? undefined : MODELS.find(m => m.id === job.model)?.overhead,
    estimated: job.estimates?.find(e => e.model === job.model)?.tokens, date: new Date().toISOString() }) + "\n");
  step("Adding it to your library");
  rebuild();
}

// ---- the queue on disk (see jobstore.mjs) ----
const jobsFile = join(workDir, "jobs.json");
function persist() { try { writeJobs(jobsFile, jobs, seq); } catch (e) { console.error("couldn't save the queue:", e.message); } }
{
  const back = restoreJobs(readJobs(jobsFile));
  for (const j of back.jobs) {
    // a paper that was waiting for Start, or about to start, is asked about again: models are checked after a restart,
    // and a parse that is gone has to be redone
    if (["ready", "starting"].includes(j.status)) Object.assign(j, existsSync(join(workDir, name(j.id), "paper.md")) ? { status: "ready" } : { status: "queued", log: "" });
    if (active(j) && existsSync(fileFor(j.id))) Object.assign(j, { status: "cancelled", finished: new Date().toISOString() }); // sketched meanwhile
    jobs.push(j);
  }
  seq = back.seq;
  if (jobs.length) console.log(`restored ${jobs.length} job${jobs.length > 1 ? "s" : ""} from .work/jobs.json` + (back.interrupted.length ? ` (${back.interrupted.length} interrupted while writing)` : ""));
}
let preparing = false, writing = false;
async function pump() {
  if (!preparing) { const job = jobs.find(j => j.status === "queued"); if (job) {
    preparing = true; Object.assign(job, { status: "preparing", started: new Date().toISOString(), log: "" });
    persist();
    try { await prepare(job); job.status = "ready"; job.phase = ""; } catch (e) { job.status = "failed"; job.error = e.message; }
    preparing = false; persist(); pump();
  } }
  if (!writing) { const job = jobs.find(j => j.status === "starting"); if (job) {
    writing = true; job.status = "writing"; job.writeStarted = new Date().toISOString();
    persist();
    try { await write(job); job.status = "done"; } catch (e) { if (e.cancelled) job.status = "cancelled"; else { job.status = "failed"; job.error = e.message; } }
    job.finished = new Date().toISOString(); job.phase = ""; writing = false; persist(); pump();
  } }
}


// ---- first-run guided setup (P1): detect Claude Code + local models (Ollama / LM Studio) ----
// Local models join as ordinary providers (localhost, dummy key "local") and must pass the
// same tool-use probe; weak models are reported honestly, never silently offered.
const setupDoneFile = join(workDir, "setup-done");
async function setupView() {
  const local = await detectLocalServers();
  return { firstRun: !existsSync(setupDoneFile),
    claude: { found: MODELS.some(m => m.note !== "Claude Code CLI not found"),
              modelsOk: MODELS.some(m => m.ok) },
    local, providers: providers.map(P.publicView), demo: "papers/1706.03762.html" };
}
async function setupLocal(body, res) {
  const wanted = localProvider(String(body.server || ""), String(body.model || ""));
  if (!wanted.model) return send(res, 400, { error: "Pick a local model first." });
  const v = P.validate(wanted, providers.find(p => p.baseUrl === wanted.baseUrl && p.model === wanted.model));
  if (v.error) return send(res, 400, { error: v.error });
  const existing = providers.find(p => p.id === v.value.id);
  if (existing) Object.assign(existing, v.value); else providers.push(v.value);
  const p = existing || v.value;
  await P.save(providersFile, providers);
  await probe(p); // ping + tool-use test, same gate as cloud providers
  return send(res, 200, P.publicView(p));
}

// /api/providers/<action>: save (and check), test, remove, models (list what a provider offers)
async function providerApi(action, body, res) {
  const existing = providers.find(p => p.id === String(body.id || ""));
  if (action === "save") {
    const v = P.validate(body, existing);
    if (v.error) return send(res, 400, { error: v.error });
    if (existing) Object.assign(existing, v.value); else providers.push(v.value);
    const p = existing || v.value;
    await P.save(providersFile, providers);
    if (p.ok === null) await probe(p);
    return send(res, 200, P.publicView(p));
  }
  if (!existing && action !== "models") return send(res, 404, { error: "No such provider." });
  if (action === "test") return send(res, 200, P.publicView(await probe(existing)));
  if (action === "remove") { providers = providers.filter(p => p !== existing); await P.save(providersFile, providers); return send(res, 200, { ok: true }); }
  if (action === "translate-model") { // the free model this provider translates sketches with (its sketch model stays as it is)
    const m = String(body.model || "").trim();
    if (!/^[\w.:/@+-]{1,120}$/.test(m) || !freeModel(m)) return send(res, 400, { error: "Pick a free, non-Claude model (an id ending in :free)." });
    existing.translateModel = m; await P.save(providersFile, providers);
    return send(res, 200, P.publicView(existing));
  }
  if (action === "models") {
    const base = P.normalizeBase(body.baseUrl || existing?.baseUrl), key = String(body.apiKey || "").trim() || existing?.apiKey || "";
    if (!base) return send(res, 400, { error: "Enter an https base URL first." });
    try {
      const r = await fetch(base + "/v1/models", { headers: key ? { authorization: "Bearer " + key } : {}, signal: AbortSignal.timeout(20000) });
      if (!r.ok) return send(res, 502, { error: `The provider answered ${r.status} for its model list.` });
      return send(res, 200, { models: P.parseModels(await r.json()) });
    } catch { return send(res, 502, { error: "Couldn't reach the provider's model list." }); }
  }
  return send(res, 404, { error: "Unknown action." });
}

// ---- translations (see translate.mjs): one sketch at a time into European Portuguese, with a free model on a saved
// provider, never Claude; the result is paper-sketches/pt/<id>.json, built into papers/<id>.pt.html ----
const translations = new Map(); // sketch id → { status: running | done | failed, done, total, error, pt }
let translating = null;
async function translate(id, p) {
  const t = { status: "running", done: 0, total: 0 };
  translations.set(id, t); translating = id;
  try {
    const d = JSON.parse(await readFile(fileFor(id), "utf8"));
    const out = await translateSketch(d, p, { onProgress: (done, total) => Object.assign(t, { done, total }) });
    await mkdir(join(repo, "paper-sketches", "pt"), { recursive: true });
    await writeFile(join(repo, "paper-sketches", "pt", name(id) + ".json"), JSON.stringify(out, null, 2) + "\n");
    rebuild();
    const { provider, model, date, untranslated } = out.translation;
    Object.assign(t, { status: "done", pt: { stale: false, provider, model, date, untranslated } });
  } catch (e) { Object.assign(t, { status: "failed", error: String(e?.message || e) }); }
  finally { translating = null; }
}

// CSRF guard: browsers won't let another site send this custom header without a preflight we never answer,
// and the Origin must be this server's own page.
const allowed = req => req.headers["x-paper-sketch"] === "1"
  && [`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin);
const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const send = (res, code, body, type = "application/json; charset=utf-8") => { res.writeHead(code, { "content-type": type, "cache-control": "no-store" }); res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const readBody = async req => { let b = ""; for await (const c of req) { b += c; if (b.length > 1000) break; } try { return JSON.parse(b); } catch { return {}; } };
const MAX_UPLOAD = 100e6;

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === "/api/health") return send(res, 200, { ok: true, local: true });
  if (url.pathname === "/api/models") return send(res, 200, allModels());
  if (url.pathname === "/setup") { try { return send(res, 200, await readFile(join(repo, "paper-sketch/setup.html")), "text/html; charset=utf-8"); } catch { return send(res, 404, "not found", "text/plain"); } }
  if (url.pathname === "/api/setup" && req.method === "GET") return send(res, 200, await setupView());
  if (url.pathname === "/api/providers") return send(res, 200, { providers: providers.map(P.publicView), presets: P.PRESETS });
  if (url.pathname === "/api/preview") { // the parsed paper at a glance, for the waiting panel; only for a paper in the queue
    const job = jobs.findLast(j => j.id === url.searchParams.get("id") && j.paperTokens);
    if (!job) return send(res, 404, { error: "No parsed paper for that id." });
    try { return send(res, 200, paperPreview(await readFile(join(workDir, name(job.id), "paper.md"), "utf8"))); }
    catch { return send(res, 404, { error: "The parsed paper is gone." }); }
  }
  if (url.pathname === "/api/history") { // every finished sketch run, newest first
    let rows = [];
    try { rows = (await readFile(usageLog, "utf8")).split("\n").filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch {}
    return send(res, 200, rows.reverse());
  }
  if (url.pathname === "/api/interests" && req.method === "GET") return send(res, 200, interestsView());
  if (url.pathname === "/api/translate" && req.method === "GET") return send(res, 200, translations.get(url.searchParams.get("id")) || { status: "none" });
  if (url.pathname === "/api/jobs") return send(res, 200, jobs.map(({ log, ...j }) => ({ ...j, tail: j.status === "failed" ? log.slice(-600) : "" })));
  if (url.pathname === "/api/publish" && req.method === "GET") return send(res, 200, pendingSketches(repo)); // sketches waiting to reach the public gallery
  if (url.pathname.startsWith("/api/") && req.method === "POST") {
    if (!allowed(req)) return send(res, 403, { error: "Requests are only accepted from this library page." });
    if (url.pathname === "/api/upload") { // the raw PDF bytes; its file name in x-filename (URI-encoded)
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > MAX_UPLOAD) return send(res, 413, { error: `That file is over ${MAX_UPLOAD / 1e6} MB.` }); chunks.push(c); }
      const bytes = Buffer.concat(chunks);
      if (bytes.subarray(0, 5).toString() !== "%PDF-") return send(res, 400, { error: "That file is not a PDF." });
      let filename = "paper.pdf"; try { filename = decodeURIComponent(req.headers["x-filename"] || "") || filename; } catch {}
      const id = uploadId(filename, bytes);
      if (existsSync(fileFor(id))) return send(res, 409, { error: "Already sketched.", id });
      if (!jobs.some(j => j.id === id && active(j))) {
        await mkdir(join(workDir, id), { recursive: true });
        await writeFile(join(workDir, id, "paper.pdf"), bytes);
        jobs.push({ id, upload: true, source: filename, title: filename.replace(/\.pdf$/i, ""), key: String(++seq), status: "queued", queued: new Date().toISOString(), log: "" });
        persist();
      }
      pump(); return send(res, 202, { id });
    }
    const body = await readBody(req);
    if (url.pathname === "/api/interests") { // follow or unfollow one arXiv category for Discover: {code, follow}
      const code = String(body.code || "");
      if (!isCategory(code)) return send(res, 400, { error: "That is not an arXiv category." });
      const list = readInterests().filter(c => c !== code);
      if (body.follow) list.push(code);
      writeInterests(list); scheduleDiscover();
      return send(res, 200, interestsView());
    }
    if (url.pathname === "/api/sketch") {
      const c = classify(body.id);
      if (c.error) return send(res, 400, { error: c.error });
      if (existsSync(fileFor(c.id))) return send(res, 409, { error: "Already sketched.", id: c.id });
      if (!jobs.some(j => j.id === c.id && active(j))) jobs.push({ ...c, key: String(++seq), status: "queued", queued: new Date().toISOString(), log: "" });
      persist(); pump(); return send(res, 202, { id: c.id });
    }
    if (url.pathname === "/api/publish") { // add + commit + push the pending sketches (UI confirms first; never force)
      const r = publishSketches(repo);
      return send(res, r.ok ? 200 : 502, r);
    }
    if (url.pathname === "/api/setup/local") return setupLocal(body, res);
    if (url.pathname === "/api/setup/done") { await mkdir(workDir, { recursive: true }); await writeFile(setupDoneFile, new Date().toISOString() + "\n"); return send(res, 200, { ok: true }); }
    if (url.pathname.startsWith("/api/providers/")) return providerApi(url.pathname.slice(15), body, res);
    if (url.pathname === "/api/translate") { // {id, provider}: translate one sketch in the background; GET /api/translate?id= follows it
      const id = String(body.id || ""), saved = providerOf(String(body.provider || ""));
      if (!/^[\w.-]+$/.test(id) || !existsSync(fileFor(id))) return send(res, 404, { error: "No such sketch." });
      if (!saved) return send(res, 400, { error: "Pick a saved provider." });
      const p = { ...saved, model: saved.translateModel || saved.model }; // its translation model, else its sketch model
      if (!freeModel(p.model)) return send(res, 400, { error: "Only free models translate (a model id ending in :free), so nothing comes off your Claude plan." });
      if (translating === id) return send(res, 202, { started: true }); // a second click (or a reloaded page) follows the same run
      if (translating) return send(res, 409, { error: "Another sketch is being translated; try again when it's done." });
      translate(id, p); return send(res, 202, { started: true });
    }
    const id = String(body.id || ""), job = jobs.findLast(j => j.id === id && active(j)); // start/cancel name a job the server listed
    if (url.pathname === "/api/retry") { // a run that failed after the paper was parsed: run it again, any model
      const failed = jobs.findLast(j => j.id === id && j.status === "failed" && j.paperTokens), model = allModels().find(m => m.id === body.model && m.ok);
      if (!failed || job) return send(res, 409, { error: "That paper isn't waiting for a retry." });
      if (existsSync(fileFor(id))) return send(res, 409, { error: "Already sketched.", id });
      if (!model) return send(res, 400, { error: "That model isn't available." });
      Object.assign(failed, { status: "starting", model: model.id, error: "", limit: false, log: "", steps: [], finished: null, cancelRequested: false }); persist(); pump(); return send(res, 202, { id });
    }
    if (url.pathname === "/api/start") {
      const model = allModels().find(m => m.id === body.model && m.ok);
      if (!job || job.status !== "ready") return send(res, 409, { error: "This paper isn't waiting to start." });
      if (!model) return send(res, 400, { error: "That model isn't available." });
      Object.assign(job, { status: "starting", model: model.id }); persist(); pump(); return send(res, 202, { id });
    }
    if (url.pathname === "/api/cancel") {
      if (!job || !["queued", "ready", "starting", "writing"].includes(job.status)) return send(res, 409, { error: "This paper can't be cancelled right now." });
      if (job.status === "writing") { // the run's process is stopped; write() then deletes any half-written sketch and pump() marks the job cancelled
        const child = children.get(job);
        if (!child) return send(res, 409, { error: "The sketch is already being added to the library." });
        job.cancelRequested = true; stop(child); return send(res, 202, { id });
      }
      job.status = "cancelled"; job.finished = new Date().toISOString(); persist(); return send(res, 200, { id });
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
}).listen(port, process.env.PS_HOST || "127.0.0.1", () => { console.log(`library at http://localhost:${port}  (Ctrl+C to stop)`); pump(); });

// Ctrl+C or a stop signal: Claude's process goes with the server (it can't be resumed anyway), and the queue is saved
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { persist(); for (const c of children.values()) c.kill(); process.exit(0); });
