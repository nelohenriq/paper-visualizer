// On-demand translation of a sketch's prose into European Portuguese, through a free model on a saved provider
// (OpenRouter and the like: any server that speaks Anthropic's Messages API). Never a Claude model, so the Claude plan's
// limits are untouched. Kept as written: title, authors, links, equations, glossary terms, numbers.
// The result is paper-sketches/pt/<id>.json: the same sketch with the prose swapped, plus a `translation` note.
import { createHash } from "node:crypto";

// A model that may translate: marked free the way providers.mjs marks it (":free" / "-free"), and not Claude.
export const freeModel = m => /[:-]free$/.test(String(m || "")) && !/claude|anthropic/i.test(String(m || ""));

// Which English sketch a translation came from: a changed sketch makes its translation stale.
export const hashOf = d => createHash("sha256").update(JSON.stringify(d)).digest("hex").slice(0, 16);

const hasWords = s => /\p{L}{3,}/u.test(s);

// A limitation the sketch adds itself carries this marker; the page reads it in English, so it never goes to the model.
const OWN = /\s*\(not stated in the paper\)\s*/i;

// Every string a reader reads as prose, as [path, text, kept]; a path is a list of keys into the sketch,
// kept is text put back after the translation.
export function pick(d) {
  const out = [];
  const add = (path, s) => {
    if (typeof s !== "string" || !hasWords(s)) return;
    if (path[0] === "limitations" && OWN.test(s)) out.push([path, s.replace(OWN, " ").trim(), " (not stated in the paper)"]);
    else out.push([path, s]);
  };
  add(["tldr"], d.tldr);
  d.bigPicture?.forEach((b, i) => { add(["bigPicture", i, "label"], b?.label); add(["bigPicture", i, "text"], b?.text); });
  d.panels?.forEach((p, i) => {
    add(["panels", i, "title"], p?.title);
    add(["panels", i, "ref"], p?.ref); // "Fig. 2 (left)", "Table 3": like the "(Tabela 2)" the notes get
    p?.notes?.forEach((n, j) => add(["panels", i, "notes", j], n));
    p?.flow?.forEach((f, j) => { add(["panels", i, "flow", j, "label"], f?.label); add(["panels", i, "flow", j, "text"], f?.text); });
  });
  d.glossary?.forEach((g, i) => add(["glossary", i, "def"], g?.def));
  d.scoreboard?.forEach((s, i) => { add(["scoreboard", i, "value"], s?.value); add(["scoreboard", i, "label"], s?.label); add(["scoreboard", i, "note"], s?.note); });
  add(["results", "caption"], d.results?.caption);
  add(["results", "ref"], d.results?.ref);
  d.results?.columns?.forEach((c, i) => add(["results", "columns", i], c));
  d.results?.rows?.forEach((r, i) => r?.forEach((c, j) => add(["results", "rows", i, j], c)));
  d.limitations?.forEach((l, i) => add(["limitations", i], l));
  return out;
}

// A copy of the sketch with texts[i] written at picks[i]'s path (undefined leaves the English).
export function apply(d, picks, texts) {
  const c = structuredClone(d);
  picks.forEach(([path, , kept], i) => {
    if (typeof texts[i] !== "string") return;
    const at = path.slice(0, -1).reduce((o, k) => o[k], c);
    at[path.at(-1)] = texts[i] + (kept || "");
  });
  return c;
}

const NUM = /\d+(?:[.,]\d+)*/g;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// How a number may come back in Portuguese: "28.4" as "28,4"; "37,000" as "37.000" or "37 000" (any kind of space)
function spellings(n) {
  const out = new Set([n, n.replace(/[.,]/g, c => (c === "." ? "," : "."))]);
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(n)) for (const sp of [" ", " ", " "]) out.add(n.replace(/,/g, sp).replace(".", ","));
  return [...out];
}
// Brazilian words small free models still slip in, swapped only where the European word has the same gender and number
const BR = { treinamento: "treino", treinamentos: "treinos", "usuário": "utilizador", "usuários": "utilizadores", "usuária": "utilizadora",
  "usuárias": "utilizadoras", registro: "registo", registros: "registos" };
// …and a misspelling one keeps making: "atencão" (no Portuguese word ends in -ncão / -ncões; it's "atenção", "função")
const european = t => t.replace(/(?<!\p{L})(treinamentos?|usuári[oa]s?|registros?)(?!\p{L})/giu, m => {
  const w = BR[m.toLowerCase()]; return m[0] === m[0].toUpperCase() ? w[0].toUpperCase() + w.slice(1) : w;
}).replace(/nc(ão|ões)(?!\p{L})/gu, "nç$1")
  .replace(/(?<!\p{L})Table(s?)(?= \d)/gu, (m, s) => (s ? "Tabelas" : "Tabela")); // references read the same in notes and refs
// The model's line for one source line, or null when it can't be trusted: empty, a number lost, or far too long.
// Numbers are written back as the English sketch writes them, so prose, scoreboard and results table agree.
export function accept(src, out) {
  if (typeof out !== "string" || !out.trim() || out.length > src.length * 4 + 40) return null;
  let t = european(out.trim());
  if (/^\p{Lu}/u.test(src) && /^\p{Ll}/u.test(t)) t = t[0].toUpperCase() + t.slice(1); // a title stays a title
  for (const n of new Set(src.match(NUM) || [])) {
    const re = new RegExp(`(?<![\\d.,])(?:${spellings(n).map(esc).join("|")})(?![\\d]|[.,]\\d)`, "g");
    if (!re.test(t)) return null;
    t = t.replace(re, n);
  }
  return t;
}

export function system(terms) {
  return [
    "You translate the text of an illustrated summary of a research paper from English into European Portuguese,",
    "as written in Portugal (Acordo Ortográfico de 1990). Never Brazilian Portuguese: write \"ecrã\", \"ficheiro\", \"utilizador\",",
    "\"equipa\", \"registo\", \"facto\", \"treino\" (not \"treinamento\"), \"aprendizagem\" (not \"aprendizado\"), \"desempenho\",",
    "\"está a fazer\" (not \"está fazendo\"), and avoid \"você\".",
    "Rules:",
    "- Translate every line into Portuguese, short labels and step descriptions included. A line may come back unchanged",
    "  only when it is nothing but names, numbers, symbols or technical terms.",
    "- Inside the Portuguese sentence, keep the technical terms Portuguese researchers leave in English (for example transformer,",
    "  token, embedding, benchmark, fine-tuning, prompt, pipeline, dataset, encoder, decoder, softmax).",
    terms.length ? "- When these glossary terms appear, keep them in English inside the Portuguese sentence: " + terms.join("; ") + "." : null,
    "- Keep numbers, units, symbols, model, dataset and method names, citations such as [3] or (Sec. 4), and anything in code",
    "  or math notation exactly as written. Do not turn decimal points into commas.",
    "- Spell Portuguese correctly, with every accent and cedilla (atenção, função, ponderação).",
    "- Keep each line about as short as the original and keep its tone. No notes, no explanations.",
    "The user sends a JSON object of numbered lines. Reply with only a JSON object with the same keys,",
    "each value the translation of that line."
  ].filter(Boolean).join("\n");
}

// The JSON object in a model's reply: tolerates ``` fences and a sentence around it. {} when there's none.
export function parseReply(text) {
  const s = String(text || ""), a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return {};
  try { const j = JSON.parse(s.slice(a, b + 1)); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; }
}

class Fatal extends Error {}
const wait = ms => new Promise(r => setTimeout(r, ms));

// A line the model sent back unchanged that still reads as English: two or more words that aren't a glossary term or an acronym.
export function looksEnglish(s, terms) {
  const rest = terms.reduce((t, term) => t.replace(new RegExp(esc(term), "gi"), " "), s);
  return (rest.match(/\p{L}{3,}/gu) || []).filter(w => !/^\p{Lu}+$/u.test(w)).length >= 2;
}
// Lines the model sent back in English get their own short request with a plainer prompt: in a long batch a small model
// takes step labels like "scale down" or "weighted sum of values" for jargon; alone, it translates them.
export const RETRY = "These lines from a summary of a machine-learning paper came back untranslated. Translate each one into "
  + "European Portuguese (Portugal, not Brazil), spelled with every accent and cedilla. Keep in English only names of models, "
  + "datasets and methods and standard layer names (for example Transformer, softmax, encoder, decoder, feed-forward, "
  + "self-attention); everything else must be Portuguese. Keep numbers and symbols as written. "
  + "Reply with only a JSON object with the same keys.";

// One request: {key: line} in, the model's {key: line} out. Rate limits wait and retry; a refused key or model stops the run.
// Thinking is switched off: free reasoning models otherwise think for minutes over a few lines (0.8 s vs 42 s for three).
async function ask(p, lines, terms, { fetchFn, sleep, again = false }) {
  let think = { thinking: { type: "disabled" } };
  for (let tries = 0; ; tries++) {
    let r;
    try {
      r = await fetchFn(p.baseUrl + "/v1/messages", { method: "POST", signal: AbortSignal.timeout(180000),
        headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", authorization: "Bearer " + p.apiKey },
        body: JSON.stringify({ model: p.model, max_tokens: 8192, temperature: 0, ...think, system: again ? RETRY : system(terms),
          messages: [{ role: "user", content: JSON.stringify(lines, null, 1) }] }) });
    } catch (e) { if (tries < 1) continue; throw new Error(e?.name === "TimeoutError" ? "The provider didn't answer within 3 minutes." : "Couldn't reach " + p.baseUrl + "."); }
    if (r.ok) {
      const j = await r.json().catch(() => ({}));
      return parseReply((Array.isArray(j.content) ? j.content : []).filter(c => c?.type === "text").map(c => c.text).join(""));
    }
    let msg = ""; try { const j = await r.json(); msg = String(j?.error?.message || j?.message || ""); } catch {}
    if (r.status === 400 && think.thinking) { think = {}; continue; } // a server that doesn't know the field: ask again without it
    if (r.status === 429 && !/per.?day|daily/i.test(msg) && tries < 3) {
      await sleep(Math.min(65, Number(r.headers.get("retry-after")) || 20) * 1000); continue;
    }
    if (r.status >= 500 && tries < 1) { await sleep(5000); continue; }
    const why = { 401: "the key was refused", 402: "this model needs credit on your account", 403: "the key may not use this model",
      404: "no such model at this address", 429: "rate limited; free models have small daily quotas, try again later" }[r.status];
    throw new Fatal(`The provider answered ${r.status}${why ? ": " + why : ""}${msg ? ` (${msg.slice(0, 160).replace(/[.\s]+$/, "")})` : ""}.`);
  }
}

// Lines in groups of about 2,400 characters (at most 40): a few requests per sketch, small enough for a free model's output.
function groups(picks) {
  const out = []; let cur = [], size = 0;
  picks.forEach(([, s], i) => {
    if (cur.length && (size + s.length > 2400 || cur.length >= 40)) { out.push(cur); cur = []; size = 0; }
    cur.push(i); size += s.length;
  });
  if (cur.length) out.push(cur);
  return out;
}

// The translated sketch. Each group gets up to three requests, each asking only for the lines still missing;
// lines the model never gets right stay in English and are counted in translation.untranslated.
export async function translateSketch(d, p, { onProgress = () => {}, fetchFn = fetch, sleep = wait } = {}) {
  if (!freeModel(p.model)) throw new Error("Only free, non-Claude models translate sketches.");
  const picks = pick(d), texts = new Array(picks.length);
  const terms = [...new Set((d.glossary || []).map(g => String(g?.term || "").trim()).filter(Boolean))];
  let done = 0, lastError = null; onProgress(done, picks.length);
  const echoed = new Set(); // lines already sent back once in English: the second time, the model means it (jargon, names)
  for (const group of groups(picks)) {
    let todo = group;
    for (let attempt = 0; attempt < 3 && todo.length; attempt++) {
      const reply = {};
      for (const again of [false, true]) { // missing lines with the full prompt, echoed ones on their own with the plain one
        const batch = todo.filter(i => echoed.has(i) === again);
        if (!batch.length) continue;
        try { Object.assign(reply, await ask(p, Object.fromEntries(batch.map(i => [String(i + 1), picks[i][1]])), terms, { fetchFn, sleep, again })); }
        catch (e) { if (e instanceof Fatal) throw e; lastError = e; }
      }
      todo = todo.filter(i => {
        const t = accept(picks[i][1], reply[String(i + 1)]);
        if (t == null) return true;
        if (t === picks[i][1] && looksEnglish(t, terms) && !echoed.has(i) && attempt < 2) { echoed.add(i); return true; }
        texts[i] = t; done++; return false;
      });
      onProgress(done, picks.length);
    }
  }
  if (picks.length && !done) throw lastError || new Error("The model's replies couldn't be used (no JSON with the lines); try another free model.");
  return { ...apply(d, picks, texts), translation: { lang: "pt-PT", from: hashOf(d), provider: p.name, model: p.model,
    date: new Date().toISOString(), lines: picks.length, untranslated: picks.length - done } };
}
