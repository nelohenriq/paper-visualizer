// Usage: node fetch-discover.mjs <papersDir> <out.json> [interests.json]
// interests.json ({"categories": ["cs.CL", ...]}) lists the topics to follow; default: <papersDir>/../interests.json.
// Fetches fresh papers for the Discover page: today's arXiv mailing per category (RSS; API "recent" as fallback),
// this week's Hugging Face Daily Papers (upvotes), ranked against your sketches. Failures are recorded, never fatal.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { parseRss, parseAtom, vocabulary, rank, chooseTopics, onTopic, rssMailing } from "./discover-lib.mjs";
import { categoryName } from "./categories.mjs";

const [papersDir, outPath, interestsArg] = process.argv.slice(2);
if (!papersDir || !outPath) { console.error("usage: node fetch-discover.mjs <papersDir> <out.json> [interests.json]"); process.exit(2); }
const interestsPath = interestsArg || join(papersDir, "..", "interests.json");

const DEFAULTS = ["cs.CL", "cs.LG", "cs.CV", "cs.AI"], PICKS = 5, TRENDING = 6;
const UA = "paper-sketches-discover/1.0";
const errors = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async url => {
  const r = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
};
let lastArxiv = 0;
const arxiv = async url => { // arXiv asks for at most one request every 3 seconds
  const wait = lastArxiv + 3100 - Date.now(); if (wait > 0) await sleep(wait);
  lastArxiv = Date.now(); return get(url);
};
const attempt = async (what, fn, fallback) => { try { return await fn(); } catch (e) { errors.push(`${what}: ${e.message}`); return fallback; } };
const trim = c => ({ ...c, abstract: c.abstract.length > 320 ? c.abstract.slice(0, 317).replace(/\s+\S*$/, "") + "…" : c.abstract,
  moreAuthors: Math.max(0, c.authors.length - 3), authors: c.authors.slice(0, 3) });

// ---- your library: categories ordered by most recent sketch ----
const sketchDate = file => {
  // read-only log; safe.directory=* because some drives (e.g. exFAT/network) don't record file ownership
  try { return execFileSync("git", ["-c", "safe.directory=*", "log", "-1", "--format=%cs", "--", file], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; }
  catch { return null; }
};
const papers = readdirSync(papersDir).filter(f => f.endsWith(".json")).map(f => {
  const file = join(papersDir, f);
  return { id: f.slice(0, -5).replace(/^([a-z-]+(?:\.[A-Z]{2})?)_(\d{7})$/, "$1/$2"), data: JSON.parse(readFileSync(file, "utf8")),
    date: sketchDate(file) || statSync(file).mtime.toISOString().slice(0, 10) };
});
const sketched = new Set(papers.map(p => p.id));
const last = new Map();
for (const p of papers) for (const c of p.data.categories || []) if (!last.has(c) || last.get(c) < p.date) last.set(c, p.date);
let interests = null;
try { interests = JSON.parse(readFileSync(interestsPath, "utf8")); }
catch (e) { if (e.code !== "ENOENT") errors.push(`interests.json: ${e.message}`); }
const topics = chooseTopics(interests, last, DEFAULTS);
if (topics.invalid.length) errors.push(`interests.json: ignored invalid categories ${topics.invalid.join(", ")}`);
const { personal, followed, codes: cats } = topics;

// ---- Hugging Face Daily Papers, last 7 days ----
const hf = new Map(), hfItems = [];
for (let d = 0; d < 7; d++) {
  const day = new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
  const list = await attempt(`Hugging Face ${day}`, async () => {
    try { return JSON.parse(await get(`https://huggingface.co/api/daily_papers?date=${day}&limit=100`)); }
    catch (e) { if (d === 0 && /HTTP 4\d\d/.test(e.message)) return []; throw e; } // today's list isn't posted yet
  }, []);
  for (const x of list) {
    const p = x.paper || {}; if (!p.id || hf.has(p.id)) continue;
    hf.set(p.id, { upvotes: p.upvotes || 0, comments: x.numComments || 0, stars: p.githubStars || 0 });
    hfItems.push({ id: p.id, url: `https://arxiv.org/abs/${p.id}`, title: (p.title || x.title || "").replace(/\s+/g, " ").trim(),
      abstract: (p.summary || "").replace(/\s+/g, " ").trim(), authors: (p.authors || []).map(a => a.name).filter(Boolean),
      date: String(p.publishedAt || x.publishedAt || "").slice(0, 10), categories: [] });
  }
}

// ---- trending: top by upvotes; strictly on your followed topics, else your categories first ----
const allVocab = vocabulary(papers.map(p => p.data));
const top = hfItems.sort((a, b) => hf.get(b.id).upvotes - hf.get(a.id).upvotes).slice(0, 30);
if (top.length) {
  const meta = await attempt("arXiv categories for trending", async () =>
    parseAtom(await arxiv(`https://export.arxiv.org/api/query?id_list=${top.map(t => t.id).join(",")}&max_results=30`)), []);
  const catsOf = new Map(meta.map(m => [m.id, m.categories]));
  top.forEach(t => (t.categories = catsOf.get(t.id) || []));
}
const mine = t => personal && onTopic(t, cats);
const trending = rank(followed ? top.filter(t => onTopic(t, cats)) : top, allVocab, hf, sketched, top.length)
  .sort((a, b) => (mine(b) - mine(a)) || (b.upvotes - a.upvotes)).slice(0, TRENDING).map(trim);

// ---- per category: today's mailing, or the most recent submissions ----
const categories = [];
let mailing = ""; // the newest mailing date any feed carried: serve.mjs refetches until the expected one shows up
for (const code of cats) {
  const feed = await attempt(`arXiv feed ${code}`, async () => {
    const xml = await arxiv(`https://rss.arxiv.org/rss/${code}`), date = rssMailing(xml);
    if (date > mailing) mailing = date;
    return parseRss(xml);
  }, []);
  let items = feed.filter(i => i.type === "new" || i.type === "cross"), source = "new";
  const counts = { new: feed.filter(i => i.type === "new").length, cross: feed.filter(i => i.type === "cross").length };
  if (!items.length) { // weekends and holidays: no mailing
    source = "recent";
    items = await attempt(`arXiv recent ${code}`, async () => parseAtom(await arxiv(
      `https://export.arxiv.org/api/query?search_query=cat:${code}&sortBy=submittedDate&sortOrder=descending&max_results=40`)), []);
  }
  const vocab = personal ? vocabulary(papers.filter(p => (p.data.categories || []).includes(code)).map(p => p.data)) : new Set();
  categories.push({ code, name: categoryName(code), source, counts, lastSketched: last.get(code) || null,
    listUrl: `https://arxiv.org/list/${code}/${source}`, picks: rank(items, vocab, hf, sketched, PICKS).map(trim) });
}

const repo = process.env.GITHUB_REPOSITORY; // set by GitHub Actions, e.g. owner/name
const out = {
  updated: new Date().toISOString(), mailing, personal, followed, trending, categories, errors,
  topics: cats.map(code => ({ code, name: categoryName(code) })),
  unfollowed: topics.unfollowed.map(code => ({ code, name: categoryName(code), lastSketched: last.get(code) })),
  editUrl: repo ? `https://github.com/${repo}/edit/${process.env.GITHUB_REF_NAME || "main"}/interests.json` : null
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(out, null, 1));
console.log(`discover: mailing ${mailing || "none"}, ${categories.length} categories, ${trending.length} trending, ${errors.length} error(s)${errors.length ? "\n- " + errors.join("\n- ") : ""}`);
