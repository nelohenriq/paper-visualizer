// Test for paper-sketch/providers.mjs. Usage: node tests/test-providers.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as P from "../paper-sketch/providers.mjs";

// base URLs: Claude Code appends /v1/messages, so pasted /v1 paths are trimmed; keys only go over https (or to this machine)
assert.equal(P.normalizeBase("https://openrouter.ai/api/v1"), "https://openrouter.ai/api");
assert.equal(P.normalizeBase("https://opencode.ai/zen/v1/messages/"), "https://opencode.ai/zen");
assert.equal(P.normalizeBase(" https://openrouter.ai/api "), "https://openrouter.ai/api");
assert.equal(P.normalizeBase("http://localhost:4000"), "http://localhost:4000");
assert.equal(P.normalizeBase("http://example.com/api"), null, "plain http to another machine would send the key in the clear");
assert.equal(P.normalizeBase("https://u:p@example.com"), null);
assert.equal(P.normalizeBase("not a url"), null);

// validate: errors in plain words; editing keeps the saved key and the last test result unless something changed
const input = { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-or-v1-abcd1234", model: "qwen/qwen3-coder:free" };
const v = P.validate(input).value;
assert.equal(v.baseUrl, "https://openrouter.ai/api"); assert.equal(v.ok, null); assert.match(v.id, /^[0-9a-f]{8}$/);
assert.match(P.validate({ ...input, name: " " }).error, /name/);
assert.match(P.validate({ ...input, baseUrl: "ftp://x" }).error, /https/);
assert.match(P.validate({ ...input, model: "bad model id" }).error, /model/);
assert.match(P.validate({ ...input, apiKey: "" }).error, /key/);
const tested = { ...v, ok: true, note: "fine", checked: "2026-11-20T10:00:00Z" };
const kept = P.validate({ ...input, apiKey: "" }, tested).value;
assert.equal(kept.apiKey, "sk-or-v1-abcd1234", "an empty key field keeps the saved key");
assert.equal(kept.ok, true, "renaming doesn't need a new test"); assert.equal(kept.id, v.id);
assert.equal(P.validate({ ...input, model: "other/model:free" }, tested).value.ok, null, "a new model must be tested again");

// the page only ever sees the key's last 4 characters
assert.deepEqual(Object.keys(P.publicView(v)).sort(), ["baseUrl", "checked", "id", "key", "model", "name", "note", "ok", "translateModel"]);
assert.equal(P.publicView(v).key, "…1234");
assert.ok(!JSON.stringify(P.publicView(v)).includes("abcd1234"));

// the run's env: every model slot on the chosen model, the subscription's credentials and other providers' settings out
const env = P.envFor(v, { PATH: "/bin", HOME: "/h", ANTHROPIC_API_KEY: "sk-ant-real", ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5", CLAUDE_CODE_USE_BEDROCK: "1" });
assert.equal(env.ANTHROPIC_BASE_URL, "https://openrouter.ai/api");
assert.equal(env.ANTHROPIC_AUTH_TOKEN, "sk-or-v1-abcd1234");
assert.equal(env.ANTHROPIC_API_KEY, "", "the Anthropic key must not be used (or sent to the other provider)");
for (const k of ["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "CLAUDE_CODE_SUBAGENT_MODEL"])
  assert.equal(env[k], "qwen/qwen3-coder:free", k + " must not fall back to a paid model");
assert.equal(env.CLAUDE_CODE_USE_BEDROCK, undefined); assert.equal(env.PATH, "/bin");
// and a real child process receives it as given
const child = spawnSync(process.execPath, ["-e", "const e=process.env;console.log(JSON.stringify([e.ANTHROPIC_BASE_URL,e.ANTHROPIC_API_KEY,e.ANTHROPIC_DEFAULT_HAIKU_MODEL]))"], { env, encoding: "utf8" });
assert.deepEqual(JSON.parse(child.stdout), ["https://openrouter.ai/api", "", "qwen/qwen3-coder:free"]);

// model lists: OpenRouter marks free models by price and by the :free suffix; OpenCode Zen by -free; free ones come first
const models = P.parseModels({ data: [
  { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", pricing: { prompt: "0.000003", completion: "0.000015" } },
  { id: "qwen/qwen3-coder:free", name: "Qwen3 Coder (free)", pricing: { prompt: "0", completion: "0" } },
  { id: "minimax-m2.5-free" }, { id: 42 }, { id: "big-pickle", pricing: { prompt: 0, completion: 0 } }] });
assert.deepEqual(models.map(m => [m.id, m.free]), [["big-pickle", true], ["minimax-m2.5-free", true], ["qwen/qwen3-coder:free", true], ["anthropic/claude-sonnet-4", false]]);
assert.deepEqual(P.parseModels(null), []);

// the tool test: only a model that read the file (more than one turn, the random word in its answer) passes
const word = P.probeWord(), out = o => JSON.stringify({ type: "result", is_error: false, num_turns: 2, result: word, ...o });
assert.equal(P.judgeProbe({ code: 0, out: out() }, word).ok, true);
assert.match(P.judgeProbe({ code: 0, out: out({ result: "OK" }) }, word).note, /without reading/);
assert.match(P.judgeProbe({ code: 0, out: out({ num_turns: 1 }) }, word).note, /Read tool/);
assert.match(P.judgeProbe({ code: 1, out: out({ is_error: true, result: "API Error: 401 No auth credentials found" }) }, word).note, /refused: API Error: 401/);
assert.match(P.judgeProbe({ code: 1, out: "", timedOut: true }, word).note, /2 minutes/);
assert.match(P.judgeProbe({ code: 1, out: "not json" }, word).note, /refused/);

// saved owner-only
const dir = mkdtempSync(join(tmpdir(), "ps-prov-")), file = join(dir, "sub", "providers.json");
await P.save(file, [v]);
assert.deepEqual(P.load(file), [v]);
if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
assert.deepEqual(P.load(join(dir, "missing.json")), []);
rmSync(dir, { recursive: true, force: true });

console.log("providers: all checks passed");

// ping: the provider's own reason, without waiting out Claude Code's retries
const reply = (status, body) => async () => ({ ok: status < 300, status, json: async () => body });
const pv = { baseUrl: "https://openrouter.ai/api", apiKey: "k", model: "m:free" };
assert.deepEqual(await P.ping(pv, reply(200, {})), { ok: true });
assert.match((await P.ping(pv, reply(401, { error: { message: "No auth credentials found" } }))).note, /401: the key was refused \(No auth credentials found\)/);
assert.match((await P.ping(pv, reply(429, {}))).note, /429: rate limited/);
assert.match((await P.ping(pv, reply(404, { message: "model not found" }))).note, /404: no such model.*model not found/);
assert.match((await P.ping(pv, async () => { throw new TypeError("fetch failed"); })).note, /Couldn't reach https:\/\/openrouter.ai\/api/);
let sent; await P.ping(pv, async (url, init) => { sent = { url, ...init }; return { ok: true, status: 200 }; });
assert.equal(sent.url, "https://openrouter.ai/api/v1/messages");
assert.equal(sent.headers.authorization, "Bearer k"); assert.equal(JSON.parse(sent.body).model, "m:free");
console.log("providers: ping checks passed");
