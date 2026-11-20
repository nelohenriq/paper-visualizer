// Turns whatever the user pastes into something serve.mjs can download.
// classify() is instant (no network); lookupS2() asks Semantic Scholar for an arXiv id or a free PDF.
import { createHash } from "node:crypto";

export const ARXIV_ID = /^(\d{4}\.\d{4,5}|[a-z-]+(\.[A-Z]{2})?\/\d{7})$/; // new-style or old-style ids, version stripped
const ARXIV_LINK = /^https?:\/\/(www\.)?(arxiv\.org\/(abs|pdf|html)|export\.arxiv\.org\/abs|huggingface\.co\/papers|(www\.)?alphaxiv\.org\/(abs|overview))\//;
const slug = s => s.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const hash = s => createHash("sha1").update(s).digest("hex").slice(0, 12);

// → { id, arxiv: true } | { id, s2: key, source } | { id, pdf, source } | { error }
// id is also the sketch's file name (paper-sketches/<id>.json), so it never contains "/" except old-style arXiv ids
export function classify(input) {
  const v = String(input || "").trim();
  const ax = v.replace(ARXIV_LINK, "").replace(/([?#].*)?$/, "").replace(/(\.pdf)?$/i, "").replace(/v\d+$/, "");
  if (ARXIV_ID.test(ax)) return { id: ax, arxiv: true };
  let u; try { u = new URL(v); } catch { return { error: "Paste an arXiv id, or a link to a paper page or PDF." }; }
  if (!/^https?:$/.test(u.protocol)) return { error: "Only http(s) links can be sketched." };
  const s2 = /semanticscholar\.org$/.test(u.hostname) && /\/paper\/(?:[^/]+\/)?([0-9a-f]{40})\b/.exec(u.pathname);
  if (s2) return { id: "s2_" + s2[1].slice(0, 12), s2: s2[1], source: v };
  if (/^(dx\.)?doi\.org$/.test(u.hostname) && u.pathname.length > 4) {
    const doi = decodeURIComponent(u.pathname.slice(1));
    return { id: "doi_" + slug(doi), s2: "DOI:" + doi, source: v };
  }
  // pages whose PDF lives at a predictable address
  let pdf = v;
  if (u.hostname === "aclanthology.org" && !/\.pdf$/i.test(u.pathname)) pdf = `https://aclanthology.org/${u.pathname.replace(/^\/|\/$/g, "")}.pdf`;
  if (u.hostname === "openreview.net" && u.searchParams.get("id")) pdf = `https://openreview.net/pdf?id=${u.searchParams.get("id")}`;
  let last = u.pathname.split("/").filter(Boolean).pop() || "";
  try { last = decodeURIComponent(last); } catch {}
  const name = slug(u.searchParams.get("id") || "") || slug(last.replace(/\.pdf$/i, "")) || "paper";
  // the hash keeps two different PDFs with the same file name apart; it is of the PDF address, so page and PDF links agree
  return { id: `${slug(u.hostname.replace(/^www\./, "").split(".")[0])}_${name}_${hash(pdf).slice(0, 6)}`, pdf, source: v };
}

// an uploaded PDF's sketch name: its file name, plus a hash of its bytes so the same file is the same sketch
export const uploadId = (filename, bytes) =>
  `upload_${slug(String(filename).split(/[\\/]/).pop().replace(/\.pdf$/i, "")) || "paper"}_${createHash("sha1").update(bytes).digest("hex").slice(0, 6)}`;

// → { arxiv: id } | { pdf, title }; throws with a message for the user. Retries 429s: the keyless API is shared and busy.
export async function lookupS2(key, { fetch: f = fetch, wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const url = `https://api.semanticscholar.org/graph/v1/paper/${encodeURI(key)}?fields=title,externalIds,openAccessPdf`;
  for (let attempt = 0; ; attempt++) {
    const r = await f(url, { headers: { "user-agent": "paper-sketches-local/1.0" }, signal: AbortSignal.timeout(20000) });
    if (r.status === 429 && attempt < 5) { await wait(3000 * 2 ** attempt); continue; }
    if (r.status === 429) throw new Error("Semantic Scholar is busy (too many requests). Try again in a few minutes.");
    if (r.status === 404) throw new Error("Semantic Scholar doesn't know this paper.");
    if (!r.ok) throw new Error(`Semantic Scholar answered HTTP ${r.status}.`);
    const p = await r.json();
    if (p.externalIds?.ArXiv) return { arxiv: p.externalIds.ArXiv, title: p.title };
    if (p.openAccessPdf?.url) return { pdf: p.openAccessPdf.url, title: p.title };
    throw new Error(`“${p.title}” has no free PDF that Semantic Scholar knows of. Download it yourself and run the paper-sketch skill on the file.`);
  }
}
