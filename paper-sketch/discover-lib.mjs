// Pure helpers for the Discover page: parse arXiv RSS/Atom, build a vocabulary from your sketches, rank picks.
// No I/O here; fetch-discover.mjs does the network calls.

const decode = s => String(s ?? "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
// TeX accents arXiv keeps in names and titles: \v{s} → š, \'e → é, \"{u} → ü
const ACCENT = { "'": "́", "`": "̀", "^": "̂", '"': "̈", "~": "̃", "=": "̄", ".": "̇",
  u: "̆", v: "̌", H: "̋", c: "̧", k: "̨" };
const untex = s => s.replace(/\\([`'^"~=.uvHck])\s*\{?\\?([a-zA-Z])\}?/g, (m, a, ch) => ch + ACCENT[a]).normalize("NFC");
const clean = s => untex(decode(s)).replace(/\s+/g, " ").trim();
const tag = (block, name) => { const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`)); return m ? m[1] : ""; };
const tags = (block, name) => [...block.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "g"))].map(m => m[1]);
const absId = url => (String(url).match(/abs\/(.+?)(v\d+)?$/) || [])[1] || "";

// arXiv RSS (rss.arxiv.org/rss/<cat>): one category's latest mailing
export function parseRss(xml) {
  return tags(xml, "item").map(it => {
    const url = clean(tag(it, "link")), id = absId(url);
    return {
      id, url: url || `https://arxiv.org/abs/${id}`, title: clean(tag(it, "title")),
      abstract: clean(tag(it, "description")).replace(/^.*?Abstract:\s*/, ""),
      authors: clean(tag(it, "dc:creator")).split(/,\s*/).filter(Boolean),
      categories: tags(it, "category").map(clean), type: clean(tag(it, "arxiv:announce_type"))
    };
  });
}

// arXiv API (export.arxiv.org/api/query): Atom entries
export function parseAtom(xml) {
  return tags(xml, "entry").map(e => {
    const id = absId(clean(tag(e, "id")));
    return {
      id, url: `https://arxiv.org/abs/${id}`, title: clean(tag(e, "title")), abstract: clean(tag(e, "summary")),
      authors: tags(e, "name").map(clean), date: clean(tag(e, "published")).slice(0, 10),
      categories: [...e.matchAll(/<category[^>]*term="([^"]+)"/g)].map(m => m[1])
    };
  });
}

const STOP = new Set(("a an the and or of for to in on with without from by via into using use is are was be its it this that these those "
  + "all you your our we how what why when where which who towards toward new more less than over under between beyond "
  + "need needs paper approach method methods model models learning neural network networks data based large deep study "
  + "results analysis towards simple efficient improving improved via can not only also "
  // generic research words that match almost any paper
  + "training setup train trained architecture sequence label labels task tasks dataset datasets benchmark benchmarks "
  + "experiments experiment evaluation performance ablation ablations layer layers connection system systems framework "
  + "general generalist work works part parts problem problems result idea ideas rate rates error errors score scores "
  + "accuracy average cost costs").split(" "));

// lowercased terms from your sketches: whole glossary terms and panel titles (≤ 4 words) as phrases,
// plus single content words from paper titles and glossary terms (panel titles are too generic word by word)
export function vocabulary(papers) {
  const v = new Set();
  const words = s => String(s).toLowerCase().split(/[^a-z0-9-]+/).filter(w => w.length >= 4 && !STOP.has(w));
  const phrase = s => {
    const p = String(s).toLowerCase().replace(/^(the|a|an)\s+/, "").trim();
    if (p && p.split(/\s+/).length <= 4 && !STOP.has(p)) v.add(p);
  };
  for (const p of papers) {
    words(p.title || "").forEach(w => v.add(w));
    (p.glossary || []).forEach(g => { phrase(g.term); words(g.term).forEach(w => v.add(w)); });
    (p.panels || []).forEach(x => phrase(x.title));
  }
  return v;
}

// Which categories Discover covers. interests: parsed interests.json ({categories: [...]}) or null;
// last: Map(category → last sketch date). Returns {codes, followed, personal, unfollowed, invalid}.
export function chooseTopics(interests, last, defaults, max = 6) {
  const valid = c => typeof c === "string" && /^[a-z-]+(\.[A-Za-z-]+)?$/.test(c);
  const listed = Array.isArray(interests?.categories) ? interests.categories : [];
  const codes = [...new Set(listed.filter(valid))];
  const bySketch = [...last.keys()].sort((a, b) => last.get(b).localeCompare(last.get(a)));
  if (codes.length) return { codes, followed: true, personal: true, unfollowed: bySketch.filter(c => !codes.includes(c)), invalid: listed.filter(c => !valid(c)) };
  if (bySketch.length) return { codes: bySketch.slice(0, max), followed: false, personal: true, unfollowed: [], invalid: [] };
  return { codes: defaults, followed: false, personal: false, unfollowed: [], invalid: [] };
}
export const onTopic = (item, codes) => (item.categories || []).some(c => codes.includes(c));

// score = Σ terms (2 if in title, else 1 if in abstract) + 0.25 × log2(1 + upvotes); ties keep feed order (newest first)
export function rank(items, vocab, hf, sketched, n) {
  return items.map((it, i) => {
    const t = it.title.toLowerCase(), a = (it.abstract || "").toLowerCase(), m = [];
    let rel = 0;
    for (const term of vocab) { if (t.includes(term)) { rel += 2; m.push(term); } else if (a.includes(term)) { rel += 1; m.push(term); } }
    const h = hf.get(it.id);
    const card = { ...it, matches: m.sort((x, y) => y.length - x.length).slice(0, 3), sketched: sketched.has(it.id) };
    if (h) Object.assign(card, { upvotes: h.upvotes, comments: h.comments, stars: h.stars });
    return { card, score: rel + 0.25 * Math.log2(1 + (h?.upvotes || 0)), i };
  }).sort((x, y) => y.score - x.score || x.i - y.i).slice(0, n).map(x => x.card);
}

// ---- freshness: arXiv announces a mailing Sunday to Thursday at 20:00 New York time; the mailing is dated the next
// weekday (Mon–Fri), and that date is the RSS channel's <pubDate>. The RSS feed is rebuilt hours after the announcement
// (around 02:40 New York time), so the only reliable check is "do we hold the mailing that should be out by now?" ----
const NY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
const nyParts = t => Object.fromEntries(NY.formatToParts(t).filter(p => p.type !== "literal").map(p => [p.type, +p.value]));
const ymd = d => d.toISOString().slice(0, 10); // d: a UTC-midnight Date standing for a calendar day
// the newest mailing's date (YYYY-MM-DD) that arXiv has announced by `now`; holidays are not known, so it can name a day without one
export function expectedMailing(now = new Date()) {
  const p = nyParts(now), day = new Date(Date.UTC(p.year, p.month - 1, p.day + (p.hour >= 20 ? 1 : 0)));
  while ([0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() - 1);
  return ymd(day);
}
// when the mailing dated `date` was announced: 20:00 New York time the day before
export function announcedAt(date) {
  const [y, m, d] = date.split("-").map(Number);
  for (const off of [4, 5]) { const t = new Date(Date.UTC(y, m - 1, d - 1, 20 + off)); if (nyParts(t).hour === 20) return t; }
  return new Date(Date.UTC(y, m - 1, d - 1, 25));
}
// an RSS feed's mailing date, from the channel <pubDate> ("Mon, 30 Nov 2026 00:00:00 -0500" → "2026-11-30"), or ""
export function rssMailing(xml) {
  const t = new Date(clean(tag(String(xml).split("<item")[0], "pubDate")));
  if (isNaN(t)) return "";
  const p = nyParts(t);
  return ymd(new Date(Date.UTC(p.year, p.month - 1, p.day)));
}
// should discover.json ({updated, mailing}) be fetched again? Yes when it is missing or 12 hours old (Hugging Face trending
// moves all day), or when a newer mailing has been announced and the last try was an hour ago or more. That last rule
// gives up 16 hours after the announcement, so a holiday with no mailing costs a few fetches, not a day of them.
export function discoverStale(data, now = new Date()) {
  const age = data?.updated ? now - new Date(data.updated) : Infinity;
  if (!(age < 12 * 3600e3)) return true;
  const want = expectedMailing(now);
  return (data.mailing || "") < want && age >= 3600e3 && now - announcedAt(want) < 16 * 3600e3;
}
