// Test for paper-sketch/serve.mjs's job queue, against tests/fake-claude.mjs instead of Claude Code.
// Usage: node tests/test-serve.mjs
// Runs a copy of the repo in a temp folder, so the real paper-sketches/, site/ and .work/ are never touched, and
// never goes online: each paper's parsed text is put in .work/ first (so no download or Docling run) and
// site/discover.json is marked fresh (so no Discover fetch).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("..", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "serve-"));
cpSync(join(src, "paper-sketch"), join(root, "paper-sketch"), { recursive: true, filter: f => !/[/\\](\.venv|__pycache__)$/.test(f) });
cpSync(join(src, "interests.json"), join(root, "interests.json"));
mkdirSync(join(root, "paper-sketches"));
mkdirSync(join(root, "site"));
writeFileSync(join(root, "site", "discover.json"), JSON.stringify({ updated: new Date().toISOString(), mailing: "9999-12-31", papers: [] }));
const fake = join(src, "tests", "fake-claude.mjs");
chmodSync(fake, 0o755);
const paperText = "# A Paper\n\n" + "Some parsed text about the method. ".repeat(400); // ~14k characters, ~3.5k tokens
const parsed = id => { mkdirSync(join(root, ".work", id), { recursive: true }); writeFileSync(join(root, ".work", id, "paper.md"), paperText); };

const port = await new Promise(ok => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const base = `http://127.0.0.1:${port}`;
let log = "";
const server = spawn(process.execPath, [join(root, "paper-sketch", "serve.mjs"), String(port)], { cwd: root, env: { ...process.env, PS_CLAUDE_BIN: fake } });
server.stdout.on("data", d => { log += d; }); server.stderr.on("data", d => { log += d; });

const get = async path => (await fetch(base + path)).json();
const post = async (path, body, headers = { "x-paper-sketch": "1", origin: base }) => {
  const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
async function until(what, check, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}\nserver output:\n${log}`);
    await new Promise(r => setTimeout(r, 100));
  }
}
const job = async id => (await get("/api/jobs")).findLast(j => j.id === id);
const status = (id, want) => until(`${id} to be ${want}`, async () => { const j = await job(id); return j?.status === want && j; });

try {
  // startup: the site is built, and the model check ran every model through the fake CLI
  await until("the server", () => get("/api/health").then(h => h.ok));
  const models = await until("the model check", async () => { const m = await get("/api/models"); return m.every(x => x.ok !== null) && m; });
  assert.ok(models.every(m => m.ok), "every model answered OK");
  const sonnet = models.find(m => m.id === "claude-sonnet-5-5");
  assert.equal(sonnet.overhead, 2000, "overhead is input + cache tokens from the check");
  assert.ok(existsSync(join(root, "site", "index.html")));

  // the CSRF guard: no custom header, or another page's origin, is refused
  assert.equal((await post("/api/sketch", { id: "2401.00001" }, {})).status, 403);
  assert.equal((await post("/api/sketch", { id: "2401.00001" }, { "x-paper-sketch": "1", origin: "http://evil.example" })).status, 403);
  assert.equal((await post("/api/sketch", { id: "not a paper" })).status, 400);

  // queue → preparing → ready: the parsed paper is reused, so it is measured and given estimates
  parsed("2401.00001");
  let r = await post("/api/sketch", { id: "https://arxiv.org/abs/2401.00001v2" });
  assert.deepEqual([r.status, r.body], [202, { id: "2401.00001" }]);
  assert.equal((await post("/api/sketch", { id: "2401.00001" })).status, 202, "queueing it twice is fine");
  let j = await status("2401.00001", "ready");
  assert.equal((await get("/api/jobs")).filter(x => x.id === "2401.00001").length, 1, "…and makes only one job");
  assert.equal(j.paperTokens, Math.round(paperText.length / 4));
  assert.ok(j.estimates.some(e => e.model === "claude-sonnet-5-5" && e.basis === "rough guess until your first sketch"));
  const preview = await fetch(`${base}/api/preview?id=2401.00001`);
  assert.equal(preview.status, 200);

  // start: an unknown model is refused; a ready job runs to done, its sketch is built into the site and logged
  assert.equal((await post("/api/start", { id: "2401.00001", model: "claude-nonexistent" })).status, 400);
  assert.equal((await post("/api/start", { id: "9999.99999", model: sonnet.id })).status, 409);
  r = await post("/api/start", { id: "2401.00001", model: sonnet.id });
  assert.equal(r.status, 202);
  j = await status("2401.00001", "done");
  assert.equal(j.model, sonnet.id);
  assert.deepEqual(j.usage, { input: 3000, cacheRead: 20000, cacheWrite: 4000, output: 2500, turns: 5, total: 29500 });
  assert.ok(j.steps.some(s => s.text === "Thinking it over"), "stream-json events become waiting-panel steps");
  assert.equal(j.steps.at(-1).text, "Adding it to your library");
  assert.ok(j.finished && !j.error);
  assert.ok(existsSync(join(root, "site", "papers", "2401.00001.html")), "the new sketch is built into the site");
  const call = readFileSync(join(root, ".work", "fake-claude.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).at(-1);
  assert.match(call.prompt, /^Sketch this paper: https:\/\/arxiv\.org\/abs\/2401\.00001/);
  assert.ok(call.argv.includes("stream-json") && call.argv.includes("--strict-mcp-config"));
  assert.equal(call.argv[call.argv.indexOf("--model") + 1], sonnet.id);
  const history = await get("/api/history");
  assert.equal(history.length, 1);
  assert.deepEqual([history[0].id, history[0].model, history[0].totalTokens, history[0].overhead], ["2401.00001", sonnet.id, 29500, 2000]);
  r = await post("/api/sketch", { id: "2401.00001" });
  assert.deepEqual([r.status, r.body.error], [409, "Already sketched."]);

  // the estimate for the next paper now comes from that run
  parsed("2401.00002");
  writeFileSync(join(root, ".work", "2401.00002", "fail"), "");
  await post("/api/sketch", { id: "2401.00002" });
  j = await status("2401.00002", "ready");
  assert.equal(j.estimates.find(e => e.model === sonnet.id).basis, "from 1 past run");

  // failed: a usage-limit stop fails the job with a plain message and keeps the end of the log
  assert.equal((await post("/api/retry", { id: "2401.00002", model: sonnet.id })).status, 409, "a ready job is not waiting for a retry");
  await post("/api/start", { id: "2401.00002", model: sonnet.id });
  j = await status("2401.00002", "failed");
  assert.equal(j.limit, true);
  assert.match(j.error, /^Usage limit reached/);
  assert.match(j.tail, /usage limit reached/);
  assert.ok(!existsSync(join(root, "paper-sketches", "2401.00002.json")));
  assert.equal((await post("/api/start", { id: "2401.00002", model: sonnet.id })).status, 409, "a failed job can't be started, only retried");
  assert.equal((await post("/api/cancel", { id: "2401.00002" })).status, 409);

  // retry: with another model, the same job runs again and is done; the failed run was not logged as usage
  const opus = models.find(m => m.id === "claude-opus-5-5");
  assert.equal((await post("/api/retry", { id: "2401.00002", model: "claude-nonexistent" })).status, 400);
  r = await post("/api/retry", { id: "2401.00002", model: opus.id });
  assert.equal(r.status, 202);
  j = await status("2401.00002", "done");
  assert.equal(j.model, opus.id);
  assert.equal(j.error, "");
  assert.equal(j.limit, false);
  assert.equal((await get("/api/jobs")).filter(x => x.id === "2401.00002").length, 1, "a retry reuses the job");
  assert.ok(existsSync(join(root, "site", "papers", "2401.00002.html")));
  assert.deepEqual((await get("/api/history")).map(h => [h.id, h.model]), [["2401.00002", opus.id], ["2401.00001", sonnet.id]]);
  assert.equal((await post("/api/retry", { id: "2401.00002", model: opus.id })).status, 409, "a done job is not retried");

  // cancel: a job waiting to start can be cancelled, and is not started after
  parsed("2401.00003");
  await post("/api/sketch", { id: "2401.00003" });
  await status("2401.00003", "ready");
  assert.equal((await post("/api/cancel", { id: "2401.00003" })).status, 200);
  j = await status("2401.00003", "cancelled");
  assert.ok(j.finished);
  assert.equal((await post("/api/start", { id: "2401.00003", model: sonnet.id })).status, 409);
  console.log("serve.mjs job queue: all tests passed");
} finally {
  server.kill();
  rmSync(root, { recursive: true, force: true });
}
