// Offline: pending/publish against a temp git repo with a local bare remote.
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";
import { pendingSketches, publishSketches } from "../paper-sketch/publish.mjs";

const root = mkdtempSync(join(tmpdir(), "pv-publish-"));
const repo = join(root, "repo"), remote = join(root, "remote.git");
const g = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8" });
try {
  mkdirSync(join(repo, "paper-sketches", "pt"), { recursive: true });
  g(root, "init", "--bare", "-q", remote);
  g(repo, "init", "-q", "-b", "main");
  g(repo, "config", "user.email", "t@t.t"); g(repo, "config", "user.name", "T");
  g(repo, "remote", "add", "origin", remote);
  writeFileSync(join(repo, "paper-sketches", "1111.00001.json"), JSON.stringify({ title: "Old Paper" }));
  g(repo, "add", "."); g(repo, "commit", "-qm", "init"); g(repo, "push", "-q", "origin", "main");
  assert.equal(pendingSketches(repo).pending.length, 0, "clean repo: nothing pending");

  writeFileSync(join(repo, "paper-sketches", "2222.00002.json"), JSON.stringify({ title: "New Paper" }));
  writeFileSync(join(repo, "paper-sketches", "pt", "2222.00002.json"), JSON.stringify({ title: "New Paper PT" }));
  writeFileSync(join(repo, "paper-sketches", "upload_secret.json"), JSON.stringify({ title: "Private" }));
  writeFileSync(join(repo, "paper-sketches", "s2_abc.json"), JSON.stringify({ title: "Private 2" }));
  writeFileSync(join(repo, "paper-sketches", "1111.00001.json"), JSON.stringify({ title: "Old Paper v2" }));
  const s = pendingSketches(repo);
  assert.equal(s.available, true);
  assert.equal(s.count, 2, "2 papers (new + modified), PT rides along");
  assert.equal(s.pending.length, 3);
  assert.ok(!s.pending.some(p => /upload_|s2_/.test(p.path)), "private uploads excluded");

  const r = publishSketches(repo);
  assert.equal(r.ok, true, r.error);
  assert.equal(pendingSketches(repo).pending.length, 0, "nothing pending after publish");
  const log = g(repo, "log", "-1", "--format=%s%n%b");
  assert.match(log, /Sketches: 2 papers/); assert.match(log, /New Paper/);
  const remoteFiles = g(root, "--git-dir", remote, "ls-tree", "-r", "--name-only", "main");
  assert.match(remoteFiles, /2222\.00002\.json/);
  assert.doesNotMatch(remoteFiles, /upload_|s2_/, "private uploads never pushed");

  assert.equal(publishSketches(repo).published, 0, "second publish is a no-op");
  assert.equal(pendingSketches(join(root, "nope")).available, false, "non-repo reported honestly");
  console.log("publish: all checks passed");
} finally { rmSync(root, { recursive: true, force: true }); }
