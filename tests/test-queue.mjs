// Test for the job queue in serve.mjs and jobstore.mjs: cancelling a writing run, the time limit, and the queue surviving a restart.
// A stand-in for Claude Code (PS_CLAUDE_BIN) answers the model check at once and "writes" for ever until killed.
// Usage: node tests/test-queue.mjs   (starts servers on 127.0.0.1:18777; needs Linux or macOS for the stand-in script)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { restoreJobs, KEEP_FINISHED } from "../paper-sketch/jobstore.mjs";

// ---- restoreJobs (pure) ----
const job = (id, status, key) => ({ id, key: String(key), status, log: "x" });
const back = restoreJobs({ seq: 7, jobs: [job("a", "queued", 1), job("b", "preparing", 2), job("c", "writing", 3), job("d", "ready", 4), job("e", "done", 5), { nonsense: 1 }, null] }, "T");
assert.deepEqual(back.jobs.map(j => [j.id, j.status]), [["a", "queued"], ["b", "queued"], ["c", "failed"], ["d", "ready"], ["e", "done"]], "preparing starts over, writing is a failure to retry");
assert.equal(back.jobs[2].finished, "T"); assert.match(back.jobs[2].error, /server stopped/); assert.deepEqual(back.interrupted, ["c"]);
assert.equal(back.seq, 7);
assert.equal(restoreJobs({ seq: 2, jobs: [job("a", "queued", 9)] }).seq, 9, "new keys never repeat an old one");
assert.deepEqual(restoreJobs(null).jobs, []); assert.deepEqual(restoreJobs({ jobs: "x" }).jobs, []);
const many = restoreJobs({ jobs: [...Array.from({ length: KEEP_FINISHED + 5 }, (_, i) => job("f" + i, "done", i + 1)), job("q", "queued", 999)] });
assert.equal(many.jobs.length, KEEP_FINISHED + 1); assert.equal(many.jobs[0].id, "f5", "the oldest finished jobs go first, waiting ones stay");

// ---- the server ----
const repo = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "ps-serve-")), work = join(dir, "work"), port = 18777, base = `http://127.0.0.1:${port}`;
const fake = join(dir, "claude");
writeFileSync(fake, `#!${process.execPath}
const a = process.argv;
if (a.includes("json")) console.log(JSON.stringify({ is_error: false, usage: {}, result: "OK" }));
else setInterval(() => {}, 1000); // a sketch run that never finishes
`); chmodSync(fake, 0o755);

const paper = id => { mkdirSync(join(work, id), { recursive: true }); writeFileSync(join(work, id, "paper.md"), "# A test paper\n\nSome text.\n"); };
const ready = (id, key) => ({ id, key: String(key), upload: true, source: id + ".pdf", title: id, status: "ready", queued: new Date().toISOString(), paperTokens: 10, paperLines: 3, estimates: [], log: "" });
const sketchFile = id => join(repo, "paper-sketches", id + ".json");
const api = (path, body) => fetch(base + "/api/" + path, { method: "POST", headers: { "content-type": "application/json", "x-paper-sketch": "1", origin: base }, body: JSON.stringify(body) })
  .then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const jobsNow = () => fetch(base + "/api/jobs").then(r => r.json());
const until = async (what, fn, ms = 15000) => { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error("timed out waiting for " + what); await new Promise(r => setTimeout(r, 100)); } };
const servers = [];
async function serve(env = {}) {
  const child = spawn(process.execPath, [join(repo, "paper-sketch/serve.mjs"), String(port)], { cwd: repo, stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, PS_WORK_DIR: work, PS_CLAUDE_BIN: fake, PS_NO_DISCOVER: "1", ...env } });
  servers.push(child);
  await until("the server", () => fetch(base + "/api/health").then(r => r.ok));
  await until("the model check", async () => (await (await fetch(base + "/api/models")).json()).some(m => m.ok));
  return child;
}
const exited = c => new Promise(r => c.exitCode !== null ? r() : c.on("close", r));
const model = "claude-sonnet-5-5";
try {
  // 1. a writing run is cancelled: its process stops, the job is cancelled, nothing half-written is left
  mkdirSync(work, { recursive: true });
  paper("t_cancel"); writeFileSync(join(work, "jobs.json"), JSON.stringify({ seq: 1, jobs: [ready("t_cancel", 1)] }));
  let s = await serve();
  assert.equal((await jobsNow())[0].status, "ready", "a job waiting for Start is back after a start");
  assert.equal((await api("start", { id: "t_cancel", model })).status, 202);
  await until("writing", async () => (await jobsNow())[0].status === "writing");
  writeFileSync(sketchFile("t_cancel"), "{half"); // what a killed run can leave behind
  assert.equal((await api("cancel", { id: "t_cancel" })).status, 202);
  const c = await until("cancelled", async () => (await jobsNow()).find(j => j.status === "cancelled"));
  assert.ok(c.finished); assert.ok(!existsSync(sketchFile("t_cancel")), "the half-written sketch is removed");
  assert.equal((await api("cancel", { id: "t_cancel" })).status, 409, "nothing left to cancel");

  // 2. the time limit: stopped, failed with a retry, the parse kept
  paper("t_slow");
  s.kill(); await exited(s);
  writeFileSync(join(work, "jobs.json"), JSON.stringify({ seq: 2, jobs: [ready("t_slow", 2)] }));
  s = await serve({ PS_WRITE_TIMEOUT_MIN: "0.03" }); // 1.8 s
  await api("start", { id: "t_slow", model });
  const f = await until("the time limit", async () => (await jobsNow()).find(j => j.status === "failed"), 20000);
  assert.match(f.error, /stopped after/); assert.ok(f.paperTokens, "so it can be retried");

  // 3. a restart in the middle of writing: the queue comes back, the cut-off run is a failure to retry
  s.kill(); await exited(s);
  writeFileSync(join(work, "jobs.json"), JSON.stringify({ seq: 3, jobs: [ready("t_a", 3), { ...ready("t_b", 4), status: "writing" }] }));
  paper("t_a"); paper("t_b");
  s = await serve();
  const back2 = await jobsNow();
  assert.deepEqual(back2.map(j => [j.id, j.status]), [["t_a", "ready"], ["t_b", "failed"]]);
  assert.match(back2[1].error, /server stopped/);
  // the cut-off run can be retried with any model
  assert.equal((await api("retry", { id: "t_b", model })).status, 202);
  await until("writing again", async () => (await jobsNow()).find(j => j.id === "t_b").status === "writing");
  s.kill("SIGTERM"); await exited(s); // Ctrl+C while writing saves the queue
  const saved = JSON.parse(readFileSync(join(work, "jobs.json"), "utf8"));
  assert.equal(saved.jobs.find(j => j.id === "t_b").status, "writing"); assert.ok(saved.seq >= 4);
  console.log("serve tests passed");
} finally {
  for (const c of servers) c.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true }); for (const id of ["t_cancel", "t_slow", "t_a", "t_b"]) rmSync(sketchFile(id), { force: true });
}
