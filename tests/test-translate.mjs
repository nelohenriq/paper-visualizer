// Test for paper-sketch/translate.mjs, with a stand-in provider (no network). Usage: node tests/test-translate.mjs
import assert from "node:assert/strict";
import { pick, apply, accept, parseReply, freeModel, hashOf, system, translateSketch, looksEnglish, RETRY } from "../paper-sketch/translate.mjs";

const sketch = {
  title: "Attention Is All You Need", authors: ["A. Vaswani"], url: "https://arxiv.org/abs/1706.03762", tldr: "Attention alone beats recurrence.",
  bigPicture: [{ label: "Encoder", text: "Reads the sentence" }, { label: "Decoder" }, { label: "Output", text: "Writes 28.4 BLEU" }],
  panels: [{ title: "Self-attention", ref: "§3.2", notes: ["Every token looks at every other token", "42"], equations: ["\\mathrm{softmax}(QK^T)V"],
    flow: [{ label: "Query", text: "what I want" }] }],
  glossary: [{ term: "Attention head", def: "One of several parallel attention maps" }],
  scoreboard: [{ value: "28.4", label: "BLEU on WMT14 En-De", note: "a new best" }, { value: "3.5 days", label: "to train" }],
  results: { caption: "Translation quality", columns: ["Model", "BLEU"], rows: [["Transformer (big)", "28.4"]] },
  limitations: ["Quadratic in sequence length", "Only two language pairs (not stated in the paper)"]
};

// what gets translated: prose only; names, numbers, refs, equations, terms and values stay
const picks = pick(sketch), texts = picks.map(([, s]) => s);
assert.ok(texts.includes("Every token looks at every other token") && texts.includes("Quadratic in sequence length"));
assert.ok(texts.includes("Model") && texts.includes("Transformer (big)"), "table headers and named cells are offered");
assert.ok(texts.includes("3.5 days"), "a scoreboard value with words is offered; a bare number isn't");
for (const kept of ["Attention Is All You Need", "A. Vaswani", "§3.2", "42", "28.4", "Attention head", "\\mathrm{softmax}(QK^T)V"])
  assert.ok(!texts.includes(kept), "kept as written: " + kept);
assert.deepEqual(pick({ tldr: "x", panels: [{ title: "T", ref: "Fig. 2 (left), Eq. 1", notes: ["n"] }], results: { ref: "Table 2" } }).map(p => p[1]),
  ["Fig. 2 (left), Eq. 1", "Table 2"], "references with words are offered (Tabela 2, esquerda)");

// the "our note" marker the page reads in English never reaches the model, and comes back after the translation
assert.ok(texts.includes("Only two language pairs"));
assert.equal(apply(sketch, picks, picks.map(([, s]) => s === "Only two language pairs" ? "Só dois pares de línguas" : undefined)).limitations[1],
  "Só dois pares de línguas (not stated in the paper)");

// a line sent back unchanged is asked again once when it still reads as English; jargon, names and acronyms don't count
assert.ok(looksEnglish("compare each query with all keys", []));
assert.ok(looksEnglish("Total cost is similar to one full-size head", []));
assert.ok(!looksEnglish("Encoder ×6", []));
assert.ok(!looksEnglish("GNMT + RL", []));
assert.ok(!looksEnglish("Attention head", ["Attention head"]), "a glossary term alone is not English prose");

// apply writes back by path, on a copy
const out = apply(sketch, picks, picks.map(([p, s]) => p.join(".") === "panels.0.notes.0" ? "Cada token olha para todos os outros" : undefined));
assert.equal(out.panels[0].notes[0], "Cada token olha para todos os outros");
assert.equal(out.panels[0].notes[1], "42");
assert.equal(sketch.panels[0].notes[0], "Every token looks at every other token", "the source is untouched");

// a reply line is accepted only with every number kept; a decimal comma is put back to a point
assert.equal(accept("Writes 28.4 BLEU", "Escreve 28,4 BLEU"), "Escreve 28.4 BLEU");
// (what a free model actually sent back for the Transformer's training notes)
assert.equal(accept("shared vocabulary of about 37,000 tokens, 4.5M pairs", "vocabulário partilhado de cerca de 37 000 tokens, 4,5M pares"),
  "vocabulário partilhado de cerca de 37,000 tokens, 4.5M pares");
assert.equal(accept("base 100,000 steps (12 h, 0.4 s/step)", "base 100 000 passos (12 h, 0,4 s/passo)"), "base 100,000 passos (12 h, 0.4 s/passo)");
assert.equal(accept("about 37,000 tokens", "cerca de 37.000 tokens"), "cerca de 37,000 tokens");
assert.equal(accept("0.4 s", "10,4 s"), null, "a number inside another number doesn't count");
assert.equal(accept("Training targets for users", "Treinamento e os targets de treinamentos para usuários"), "Treino e os targets de treinos para utilizadores",
  "Brazilian words with a same-gender European word are swapped");
assert.equal(accept("masked self-attention, attention functions", "auto-atencão mascarada, funcões de atencão"), "auto-atenção mascarada, funções de atenção");
assert.equal(accept("§3.5, Table 3 (E); Tables 3–4", "§3.5, Table 3 (E); Tables 3–4"), "§3.5, Tabela 3 (E); Tabelas 3–4");
assert.equal(accept("Scaled dot-product attention", "atenção de produto escalar"), "Atenção de produto escalar", "a capitalised line stays capitalised");
assert.equal(accept("tokens → vectors", "tokens → vetores"), "tokens → vetores");
assert.equal(accept("Writes 28.4 BLEU on 3 sets", "Escreve BLEU em 3 conjuntos"), null, "a lost number is refused");
assert.equal(accept("short", ""), null);
assert.equal(accept("short", "x".repeat(200)), null, "a runaway line is refused");

assert.deepEqual(parseReply('Here you go:\n```json\n{"1": "olá"}\n```'), { "1": "olá" });
assert.deepEqual(parseReply("no json"), {});
assert.deepEqual(parseReply('["a"]'), {});

// only free, non-Claude models
assert.ok(freeModel("nvidia/nemotron-3.5-lightning:free"));
assert.ok(!freeModel("anthropic/claude-sonnet-4:free"), "never Claude, even when marked free");
assert.ok(!freeModel("openai/gpt-5"), "paid models are refused");
assert.match(system(["Attention head"]), /Portugal/);
assert.match(system(["Attention head"]), /Attention head/);

// a whole run against a stand-in provider: first reply drops a line and fences the JSON, the retry fills it in
const seen = [];
const provider = { name: "Stand-in", baseUrl: "https://example.test/api", apiKey: "k", model: "x/y:free" };
const fake = async (url, init) => {
  const body = JSON.parse(init.body), lines = JSON.parse(body.messages[0].content);
  seen.push({ url, model: body.model, keys: Object.keys(lines), auth: init.headers.authorization, thinking: body.thinking });
  const reply = Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, "PT " + v]));
  if (seen.length === 1) delete reply[Object.keys(reply)[0]];
  return new Response(JSON.stringify({ content: [{ type: "thinking", thinking: "…" }, { type: "text", text: "```json\n" + JSON.stringify(reply) + "\n```" }] }), { status: 200 });
};
const progress = [];
const pt = await translateSketch(sketch, provider, { fetchFn: fake, onProgress: (d, t) => progress.push([d, t]) });
assert.equal(seen[0].url, "https://example.test/api/v1/messages");
assert.equal(seen[0].model, "x/y:free");
assert.equal(seen[0].auth, "Bearer k");
assert.deepEqual(seen[0].thinking, { type: "disabled" }, "reasoning models are asked not to think (minutes otherwise)");
assert.equal(seen.length, 2, "one request for the sketch, one for the line it dropped");
assert.deepEqual(seen[1].keys, [seen[0].keys[0]], "the retry asks only for the missing line");
assert.equal(pt.tldr, "PT Attention alone beats recurrence.");
assert.equal(pt.panels[0].ref, "§3.2");
assert.equal(pt.translation.untranslated, 0);
assert.equal(pt.translation.from, hashOf(sketch));
assert.equal(pt.translation.lang, "pt-PT");
assert.deepEqual(progress.at(-1), [picks.length, picks.length]);

// a refused key stops at once, with the provider's reason
const refused = async () => new Response(JSON.stringify({ error: { message: "User not found." } }), { status: 401 });
await assert.rejects(translateSketch(sketch, provider, { fetchFn: refused }), /401: the key was refused \(User not found\)/);
// rate limits wait (the stand-in sleep) and retry
let calls = 0;
const limited = async (url, init) => (++calls === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "1" } }) : fake(url, init));
seen.length = 1; // the stand-in drops a line only on its first reply
const waits = [];
await translateSketch(sketch, provider, { fetchFn: limited, sleep: async ms => waits.push(ms) });
assert.deepEqual(waits, [1000]);
// a model that echoes an English line is asked again, once, with a note; echoed twice, the line is taken as it is
const asks = [];
const echo = async (url, init) => {
  const body = JSON.parse(init.body), lines = JSON.parse(body.messages[0].content);
  asks.push({ again: body.system === RETRY, keys: Object.keys(lines) });
  const reply = Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, v === "Every token looks at every other token" ? v : "PT " + v]));
  return new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify(reply) }] }), { status: 200 });
};
const echoed = await translateSketch(sketch, provider, { fetchFn: echo });
assert.equal(asks.length, 2);
assert.ok(!asks[0].again && asks[1].again, "the retry uses the plain prompt");
assert.equal(asks[1].keys.length, 1, "only the echoed line is asked again, on its own");
assert.equal(echoed.panels[0].notes[0], "Every token looks at every other token");
assert.equal(echoed.translation.untranslated, 0, "an echo the model repeats counts as its answer");
assert.equal(echoed.limitations[1], "PT Only two language pairs (not stated in the paper)");

// a server that rejects the thinking field is asked again without it
const noThink = async (url, init) => (JSON.parse(init.body).thinking ? new Response("{}", { status: 400 }) : fake(url, init));
seen.length = 1;
assert.equal((await translateSketch(sketch, provider, { fetchFn: noThink })).translation.untranslated, 0);
// a paid or Claude model is refused before any request
await assert.rejects(translateSketch(sketch, { ...provider, model: "anthropic/claude-opus-4" }, { fetchFn: fake }), /free, non-Claude/);

console.log("translate: all checks passed");
