// Other model providers for sketch jobs (OpenRouter, OpenCode Zen, a local LiteLLM...): any server that speaks
// Anthropic's Messages API. A job still runs Claude Code; only its endpoint, key and model change, through env vars.
// Saved in .work/providers.json (git-ignored, owner-only). Keys never leave this machine's server: the page sees "…abcd".
import { readFileSync, existsSync } from "node:fs";
import { writeFile, mkdir, chmod } from "node:fs/promises";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";

export const PRESETS = [
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api", keys: "https://openrouter.ai/settings/keys" },
  { name: "OpenCode Zen", baseUrl: "https://opencode.ai/zen", keys: "https://opencode.ai/auth" }
];

// Claude Code adds /v1/messages itself, so a pasted ".../v1" or ".../v1/messages" is trimmed.
export function normalizeBase(url) {
  let u; try { u = new URL(String(url || "").trim()); } catch { return null; }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return null; // a key only travels over https (or to this machine)
  if (u.username || u.password || u.search || u.hash) return null;
  return (u.origin + u.pathname).replace(/\/+$/, "").replace(/\/v1(\/messages)?$/, "");
}

// What the page may send to save a provider; returns { value } or { error }.
export function validate(input, existing) {
  const name = String(input.name || "").trim().slice(0, 40);
  const baseUrl = normalizeBase(input.baseUrl);
  const model = String(input.model || "").trim();
  const apiKey = String(input.apiKey || "").trim() || existing?.apiKey || "";
  if (!name) return { error: "Give the provider a name." };
  if (!baseUrl) return { error: "The base URL must be an https address (http only for localhost)." };
  if (!/^[\w.:/@+-]{1,120}$/.test(model)) return { error: "Pick a model id (letters, digits and . : / @ + - _)." };
  if (!apiKey) return { error: "Paste the provider's API key." };
  if (/\s/.test(apiKey) || apiKey.length > 400) return { error: "That API key doesn't look right." };
  const same = existing && existing.baseUrl === baseUrl && existing.apiKey === apiKey && existing.model === model;
  return { value: { id: existing?.id || randomBytes(4).toString("hex"), name, baseUrl, apiKey, model,
    ok: same ? existing.ok : null, note: same ? existing.note : "", checked: same ? existing.checked : null } };
}

export const load = file => { try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []; } catch { return []; } };
export async function save(file, list) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(list, null, 2), { mode: 0o600 });
  await chmod(file, 0o600).catch(() => {});
}

// For the page: everything but the key.
export const publicView = p => ({ id: p.id, name: p.name, baseUrl: p.baseUrl, model: p.model, ok: p.ok, note: p.note, checked: p.checked,
  key: p.apiKey ? "…" + p.apiKey.slice(-4) : "", translateModel: p.translateModel || "" });

// The model id a job uses for a provider, next to Claude's own ids in the picker.
export const pickerId = p => "provider:" + p.id;

// Claude Code's env for a run on this provider. Every model slot points at the chosen model, so no background call
// (Claude Code's small "Haiku" helper, subagents) can reach a paid model; the Claude subscription is not used.
export function envFor(p, base = process.env) {
  const env = { ...base };
  for (const k of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY))/.test(k)) delete env[k];
  return Object.assign(env, {
    ANTHROPIC_BASE_URL: p.baseUrl, ANTHROPIC_AUTH_TOKEN: p.apiKey, ANTHROPIC_API_KEY: "",
    ANTHROPIC_MODEL: p.model, ANTHROPIC_DEFAULT_OPUS_MODEL: p.model, ANTHROPIC_DEFAULT_SONNET_MODEL: p.model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: p.model, ANTHROPIC_SMALL_FAST_MODEL: p.model, CLAUDE_CODE_SUBAGENT_MODEL: p.model,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1"
  });
}

// The provider's model list (OpenAI-style { data: [{ id, name?, pricing? }] }), free ones first.
export function parseModels(json) {
  const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
  const zero = v => v != null && Number(v) === 0;
  return rows.filter(m => typeof m?.id === "string").map(m => ({
    id: m.id, name: typeof m.name === "string" ? m.name : m.id,
    free: /[:-]free$/.test(m.id) || (zero(m.pricing?.prompt) && zero(m.pricing?.completion))
  })).sort((a, b) => b.free - a.free || a.id.localeCompare(b.id));
}

// A one-line request straight to the provider, before the tool test: Claude Code retries a refused key quietly for minutes,
// this says at once what's wrong (bad key, unknown model, rate limit) in the provider's own words.
export async function ping(p, fetchFn = fetch) {
  let r;
  try {
    r = await fetchFn(p.baseUrl + "/v1/messages", { method: "POST", signal: AbortSignal.timeout(60000),
      headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", authorization: "Bearer " + p.apiKey },
      body: JSON.stringify({ model: p.model, max_tokens: 16, messages: [{ role: "user", content: "Reply with exactly: OK" }] }) });
  } catch (e) { return { ok: false, note: e?.name === "TimeoutError" ? "The provider didn't answer within a minute." : "Couldn't reach " + p.baseUrl + "." }; }
  if (r.ok) return { ok: true };
  let msg = ""; try { const j = await r.json(); msg = j?.error?.message || j?.message || ""; } catch {}
  const why = { 401: "the key was refused", 402: "this model needs credit on your account", 403: "the key may not use this model",
    404: "no such model at this address (or it isn't served in Anthropic's format)", 429: "rate limited right now; free models have small quotas" }[r.status];
  return { ok: false, note: `The provider answered ${r.status}${why ? ": " + why : ""}${msg ? ` (${String(msg).slice(0, 160).replace(/[.\s]+$/, "")})` : ""}.` };
}

// The tool-use check: the model must open a file with the Read tool and quote a random word from it.
// A sketch is dozens of tool calls, so a model that can only chat is no use here.
export const probeWord = () => "w" + randomBytes(4).toString("hex");
export function judgeProbe({ code, out, timedOut }, word) {
  if (timedOut) return { ok: false, note: "No answer within 2 minutes (free models can be queued or rate limited; try again later)." };
  let j = {}; try { j = JSON.parse(out); } catch {}
  const said = String(j.result || "");
  if (code !== 0 || j.is_error) return { ok: false, note: "The provider refused: " + (said || String(out).slice(0, 200) || "no output").slice(0, 240) };
  if (!said.includes(word)) return { ok: false, note: "It answered without reading the file, so it can't drive the sketch's tools." };
  if ((j.num_turns || 0) < 2) return { ok: false, note: "It didn't use the Read tool." };
  return { ok: true, note: "Reads files with tools: ready for sketches." };
}
