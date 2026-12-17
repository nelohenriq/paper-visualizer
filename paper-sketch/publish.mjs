// Publishing sketches to the public gallery: the gallery is built by CI from committed
// paper-sketches/*.json, so a locally generated sketch only appears once it is committed
// and pushed. This module reports which publishable sketches are waiting (untracked or
// modified) and, on request, adds exactly those files, commits and pushes. Private
// uploads (upload_*, s2_*) are never publishable, matching scripts/stage-public-gallery.mjs.
// PT translations under paper-sketches/pt/ ride along with their sketch.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const isPrivate = base => /^(upload_|s2_)/.test(base);

// git in the repo; returns {ok, out, err}. Never throws: git may be missing entirely.
export function git(repo, args) {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", windowsHide: true });
  if (r.error) return { ok: false, missing: r.error.code === "ENOENT", out: "", err: String(r.error.message || r.error) };
  return { ok: r.status === 0, out: r.stdout || "", err: (r.stderr || "").trim() };
}

// Sketch files waiting to be published: untracked/modified paper-sketches/*.json (and pt/),
// private uploads excluded. Titles come from the sketch JSON when readable.
export function pendingSketches(repo, run = git) {
  const probe = run(repo, ["rev-parse", "--is-inside-work-tree"]);
  if (!probe.ok) return { available: false, reason: probe.missing ? "git is not installed or not on PATH." : "This folder is not a git repository, so sketches can't be published from here.", pending: [] };
  const st = run(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", "paper-sketches"]);
  if (!st.ok) return { available: false, reason: "git status failed: " + (st.err || "unknown error"), pending: [] };
  const pending = [];
  for (const entry of st.out.split("\0").filter(Boolean)) {
    const code = entry.slice(0, 2), path = entry.slice(3).replace(/\\/g, "/");
    if (!/^paper-sketches\/(pt\/)?[^/]+\.json$/.test(path)) continue;
    const base = path.split("/").pop().replace(/\.json$/, "");
    if (isPrivate(base)) continue;
    let title = base;
    try { title = JSON.parse(readFileSync(join(repo, path), "utf8")).title || base; } catch {}
    pending.push({ path, title, pt: path.includes("/pt/"), state: code.includes("?") ? "new" : "modified" });
  }
  pending.sort((a, b) => a.path.localeCompare(b.path));
  const branch = run(repo, ["branch", "--show-current"]).out.trim();
  const remote = run(repo, ["remote", "get-url", "origin"]).out.trim();
  return { available: true, pending, count: pending.filter(p => !p.pt).length, branch, remote };
}

// Add only the pending sketch files, commit naming their titles, push (never force).
// Returns {ok, message, ...}; on push failure the commit stays local and we say so.
export function publishSketches(repo, run = git) {
  const { available, reason, pending, branch } = pendingSketches(repo, run);
  if (!available) return { ok: false, error: reason };
  if (!pending.length) return { ok: true, published: 0, message: "Nothing to publish — every sketch is already committed." };
  const add = run(repo, ["add", "--", ...pending.map(p => p.path)]);
  if (!add.ok) return { ok: false, error: "git add failed: " + (add.err || "unknown error") };
  const titles = pending.filter(p => !p.pt).map(p => p.title);
  const subject = titles.length === 1 ? `Sketch: ${titles[0]}` : `Sketches: ${titles.length} papers`;
  const body = titles.length > 1 ? "\n\n" + titles.map(t => "- " + t).join("\n") : "";
  const commit = run(repo, ["commit", "-m", subject + body, "--", ...pending.map(p => p.path)]);
  if (!commit.ok) return { ok: false, error: "git commit failed: " + (commit.err || commit.out.trim() || "unknown error") };
  const push = run(repo, ["push", "origin", branch || "HEAD"]);
  if (!push.ok) return { ok: false, committed: true, error: `Committed locally, but the push failed — nothing was published yet. ${push.err || ""}`.trim() };
  return { ok: true, published: pending.length, message: `Published ${pending.length} file(s); the public gallery rebuilds in about a minute.` };
}
