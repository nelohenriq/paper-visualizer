// The sketch queue on disk (.work/jobs.json), so restarting serve.mjs doesn't lose it.
// restoreJobs is pure (tested in tests/test-serve.mjs); serve.mjs does the file moves it asks for.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const KEEP_FINISHED = 100; // finished jobs kept in the file; Sketch history (usage.jsonl) has every run
export const FINISHED = ["done", "failed", "cancelled"];
export const INTERRUPTED = "The server stopped while this paper was being sketched. The parsed paper is kept: try again below.";

// What each saved job becomes after a restart:
//   queued, ready, starting → as they were (a paper you pressed Start on starts again)
//   preparing → queued: download and parse run again, reusing a finished parse
//   writing → failed, with a retry: Claude's run can't be resumed, and starting it over unasked would spend usage again
//   done, failed, cancelled → kept, the newest KEEP_FINISHED
// → { jobs, seq, interrupted: [ids whose writing run was cut off] }
export function restoreJobs(saved, now = new Date().toISOString()) {
  const list = (Array.isArray(saved?.jobs) ? saved.jobs : [])
    .filter(j => j && typeof j.id === "string" && typeof j.key === "string" && typeof j.status === "string");
  const interrupted = [];
  const jobs = list.map(j => {
    if (j.status === "preparing") return { ...j, status: "queued", phase: "", log: "" };
    if (j.status === "writing") {
      interrupted.push(j.id);
      return { ...j, status: "failed", error: INTERRUPTED, limit: false, phase: "", finished: now };
    }
    return j;
  });
  const finished = jobs.filter(j => FINISHED.includes(j.status));
  const drop = new Set(finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED)));
  const seq = Math.max(Number(saved?.seq) || 0, ...jobs.map(j => Number(j.key) || 0));
  return { jobs: jobs.filter(j => !drop.has(j)), seq, interrupted };
}

export function readJobs(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

// written whole to a temporary file, then renamed over the old one: a crash mid-write leaves the previous queue
export function writeJobs(file, jobs, seq) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + ".tmp", JSON.stringify({ seq, jobs }));
  renameSync(file + ".tmp", file);
}
