---
name: paper-sketch
description: Turn a research paper (arXiv link, PDF URL, or local PDF) into an Excalidraw-style visual explainer page — scoreboard of headline numbers, big-picture flow, a drawn frame per component with sticky notes, result charts, glossary — published as a private artifact. Use when the user says "sketch this paper", "draw this paper", "explain this paper visually", or gives a paper link/PDF and wants a diagram or visual summary instead of reading it.
---

# Paper Sketch

Goal: the user understands the paper from the drawing, without reading it. Faithfulness beats prettiness: a drawing that misstates the paper is a failure even if it looks good.

Files next to this skill:
- `parse.py` + `.venv/` — local Docling parser (open source): arXiv HTML or any PDF → structured Markdown with tables, LaTeX equations and figure captions; scanned PDFs go through OCR automatically.
- `template.html` — the fixed page. Never edit it per paper.
- `doodles.js` — the subject doodle library, inlined into the page by the build.
- `build-site.mjs` + `library.html` — the library site: sidebar by category with full-text search, the sketches, related papers, study cards (glossary terms and scoreboard numbers, spaced repetition in the browser), a map of the library (categories, terms one sketch defines and another uses, suggested next reads) and an A–Z of all glossary terms. A good glossary and scoreboard therefore also make good study cards.
- `fetch-discover.mjs` + `discover-lib.mjs` + `categories.mjs` — the Discover home page data (arXiv RSS/API, Hugging Face).
- `serve.mjs` + `resolve.mjs` — local library server (`node paper-sketch/serve.mjs`): serves the site and runs one-click sketches, from an arXiv id or any paper link (arXiv, Hugging Face, Semantic Scholar and DOI links are looked up for an arXiv id or a free PDF; other links must lead to a PDF), or a PDF uploaded from the page (button or drag and drop; up to 100 MB, saved as `upload_<name>_<hash>`, sketched without url, categories or suggestions). It downloads and parses the PDF itself, waits for the user to confirm a model, then runs this skill headless (`claude -p`) with a fixed tool list; usage is logged to `.work/usage.jsonl` for estimates. Other providers (OpenRouter, OpenCode Zen, or any Anthropic Messages API) are added on the library's Model providers page (`providers.mjs`): the run is the same Claude Code command with `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and every model slot set to the chosen model; keys live in `.work/providers.json`, and a provider joins the model picker only after it passes a tool-use test. In those runs the prompt says the paper is already parsed: read the given `paper.md` instead of steps 1–2, write the JSON, pass the build check, and never publish, commit or ask.
- `translate.mjs` — on-demand European Portuguese copies (Translate to PT on a sketch, local server only): the prose is sent in a few batches straight to a free, non-Claude model on a saved provider (its "Translates sketches with" model on the Model providers page; thinking off), lines sent back in English are asked again on their own, numbers are checked and written back as in the English sketch, and the result is `paper-sketches/pt/<id>.json` (with a `translation` note), built into `papers/<id>.pt.html` with an EN | PT switch. The page's fixed labels come from the template's `LABELS` table (`en`, `pt-PT`), picked by `translation.lang`. Never write or edit files in `paper-sketches/pt/` when sketching.
- `build.mjs` — `node build.mjs <paper.json> <out.html>` validates and injects the JSON safely.

## 1. Get the PDF

| Input | Action |
|---|---|
| `arxiv.org/abs/<id>` or `arxiv.org/pdf/<id>` (new ids like `1706.03762v7`, old ids like `hep-th/9901001`) | First arXiv's HTML version: `curl -sL -o paper.html https://arxiv.org/html/<id>`. If it is a real conversion (`grep -c ltx_document paper.html` is not 0), use it in step 2 instead of the PDF: it gives the exact text, LaTeX and tables in seconds. Otherwise `curl -sL -o paper.pdf https://arxiv.org/pdf/<id>` |
| any other https PDF URL | `curl -sL -o paper.pdf <url>` |
| local path | use it as is (quote it; spaces are fine) |

Download into a fresh empty folder in the scratchpad. Check the file starts with `%PDF` before reading; if not (HTML error page, paywall), tell the user and stop.

## 2. Parse the paper locally, then read all of it

Run the bundled parser (Docling, fully local, no API or tokens spent on page images). It takes a few minutes on CPU, so run it in the background:

```bash
~/.claude/skills/paper-sketch/.venv/Scripts/python ~/.claude/skills/paper-sketch/parse.py paper.pdf paper.md
```

(`.venv/bin/python` on macOS/Linux.) For arXiv's HTML, pass `paper.html` instead of `paper.pdf`: it takes seconds, and figure captions stay in the text where each figure sits, without descriptions. From a PDF (a few minutes on CPU; longer when a scanned PDF needs OCR), `paper.md` holds the body with headings, tables as Markdown tables and equations as `$LaTeX$`, then a `## Figures` section with each figure's page and caption. If the parser says it found almost no text, the PDF is empty, encrypted or unreadable: tell the user and stop.

Run `wc -l paper.md`, then Read it with `offset`/`limit` in 2000-line chunks until the end. Do not open the PDF pages as images: that is what the parser is for.

If `.venv` is missing, recreate it: `py -3.12 -m venv .venv` in the skill folder, then `.venv/Scripts/python -m pip install "docling==2.148.0"`. If the parser fails on this PDF, fall back to `pdftotext -layout -enc UTF-8 paper.pdf paper.txt` and apply the text-extraction checks below. If the output is empty or nearly so (a scanned PDF), stop and tell the user: never sketch from the abstract alone.

Do not stop at the conclusion: appendices often hold the training details and extra results. While reading, note section numbers, every reported number with its baseline, and every term a newcomer would not know.

**Figures are not described** (a small local vision model did that once, but it was mostly noise and took three quarters of the parse time). Take a figure's content from its caption and from what the text says about it. If the parser notes the text came from OCR, check numbers against each other before using them.

**Figures and tables are knowledge, not pictures.** For every figure and table, write down what it adds beyond the text, with its number:
- **Charts:** the trend and the comparison it shows (which method wins, by how much, where lines cross, where it saturates), from the caption and the text that discusses it. Approximate values only when confirmed, marked "≈".
- **Diagrams** (architectures, pipelines): the components and how they connect. These usually become a panel `flow`.
- **Tables:** the rows and columns that carry a claim, including results the prose doesn't mention.
- **Qualitative examples** (attention maps, samples): what they demonstrate, in one line.

Use this content in panels, notes, flows and `results` exactly like text, cited as "Fig. N" or "Table N". Never embed or describe the image itself ("a blue line chart…"); record what it means.

Only in the `pdftotext` fallback, where structure is lost, check two things (and tell the user figures were not analysed):
- **Tables:** numbers can shift a row relative to their labels. Count label rows against number rows, and cross-check at least one row against a number the paper states in prose (abstract, results section) before trusting the alignment.
- **Equations:** fractions, roots and sub/superscripts come out garbled. Rebuild them from the surrounding definitions; if you can't rebuild one with certainty, leave it out rather than guess.

Note any place where the paper contradicts itself (e.g. a number differing between abstract and table): it goes in `limitations` marked "(not stated in the paper)".

## 3. Write the paper JSON

Write `paper-sketches/<name>.json` in the current folder, where `<name>` is the arXiv id or PDF file name with `/` replaced by `_` (so `hep-th/9901001` → `hep-th_9901001`), with the **Write tool** (not a shell heredoc — shells eat the backslashes in LaTeX). In JSON every LaTeX backslash is doubled: `"\\frac{a}{b}"`.

```text
{
  title, authors: [..], venue: "arXiv 1706.03762 · NeurIPS 2017", url, tldr,
  categories?: [code], tags?: [..],                    // library sidebar groups (see step 3b)
  suggestions?: [{ title, url, year? }],               // library "worth sketching next" (see step 3b)
  motifs?: [name],                                     // 3–6 subject doodles, from the list below
  scoreboard?: [{ value, label, note? }],              // 3–6 headline numbers, all strings
  bigPicture: [{ label, text }],                       // 3–6 stages
  panels: [{ title, ref, flow?: [{ label, text }], notes: [..], equations?: [latex] }],
  results?: { caption, ref, columns: [..], rows: [[..]], highlight?: rowIndex },
  limitations?: [..],
  glossary?: [{ term, def }]
}
```

Rules:
- **tldr**: one sentence, what the paper shows, in plain words.
- **motifs**: 3–6 doodles that evoke the paper's subject; they decorate the canvas (beside the title, at each section heading, and in wide-screen margins) and never carry information. Choose from: `network`, `matrix`, `tokens`, `chart`, `bars`, `graph`, `atom`, `molecule`, `dna`, `wave`, `gear`, `layers`, `magnifier`, `bulb`, `database`, `cycle`, `eye`, `document`, `sigma`, `integral`, `theta`. Put the most characteristic first: the first three form the cluster beside the title. Example for "Attention Is All You Need": `["matrix", "tokens", "network", "layers", "wave"]` (attention weights, a token sequence, the network, stacked layers, sinusoidal positions).
- **scoreboard**: the 3–6 numbers a reader should remember, shown first as big tiles. `value` is the number with its unit as written in the paper ("28.4", "3.5 days", "< ¼"); `label` says what it measures; `note` says what it beats or the condition, with its source ("more than 2 BLEU above the best ensembles (Table 2)"). Every value must appear in the paper. Include it whenever the paper reports numbers; leave it out only for papers without any.
- **bigPicture**: problem → key idea → method → results. Labels 1–3 words; text one short sentence. The last stage gets highlighted, so make it the main result.
- **panels**: one per main method component, plus one for data/training, one for experiments, and at most one for the appendix. 8 panels at most. Order them as a reader should learn them.
  - `ref` is required: section, figure, table or equation numbers (`"§3.2, Fig. 2"`).
  - `flow` when the component is a pipeline or architecture (2–5 steps); otherwise leave it out.
  - `notes`: 2–6 short phrases, not paragraphs. Concrete: sizes, counts, hyperparameters, design choices and why.
  - `equations`: only the ones the method hinges on, as written in the paper.
- **results**: the main table (or the main chart's values, marked "≈"), trimmed to the rows and columns that carry the claim. Copy numbers exactly, including units. Include the strongest baseline. `highlight` = the paper's own method row. Leave `results` out for papers without experiments.
- **limitations**: what the paper itself admits, plus what is plainly missing (e.g. single dataset). Mark your own observations with "(not stated in the paper)".
- **glossary**: 4–10 terms needed to follow the drawings.
- Write in the paper's language.
- Never add a claim, number or comparison the paper does not make.

### 3b. Library fields (arXiv papers only)

These feed the library site's sidebar and related panel; they come from free APIs, never from Firecrawl.

- **categories**: the arXiv categories, primary first:
  `curl -s "https://export.arxiv.org/api/query?id_list=<id>"`, then take `arxiv:primary_category term="…"` followed by each `category term="…"`, without duplicates.
- **suggestions**: up to 5 related papers the user hasn't sketched:
  `curl -s "https://api.semanticscholar.org/recommendations/v1/papers/forpaper/arXiv:<id>?fields=title,url,year,externalIds&limit=8&from=all-cs"`
  (drop `&from=all-cs` for non-CS fields). Link `https://arxiv.org/abs/<ArXiv id>` when `externalIds.ArXiv` exists, else the Semantic Scholar `url`. Skip entries whose title is not a real paper title (sentence fragments scraped from PDFs) and papers already in `paper-sketches/`. If the API returns nothing or errors, leave `suggestions` out.
- **tags**: only if the user names their own labels for this paper.

For a PDF that is not on arXiv, leave all three out; the library lists it under "Uncategorised".

## 4. Check before building

For each panel and the results table, re-open the pages its `ref` points to and confirm every note and number matches. Fix anything that doesn't.

## 5. Build and publish

```bash
node ~/.claude/skills/paper-sketch/build.mjs paper-sketches/<name>.json paper-sketches/<name>.html
```

Publish `paper-sketches/<name>.html` with the Artifact tool: `icon: "diagram"`, `description`: one sentence on what the paper does. The template already follows the artifact page contract, so no design pass is needed.

The build checks the JSON against the rules above (types, required `ref`s, 3–6 stages, 8 panels at most, http(s) url) and refuses to write the page if any fail, listing each problem. Fix the JSON and build again; never publish a page whose build failed.

## 6. Add it to the library site

The library is local only for now: `node paper-sketch/serve.mjs` builds it from `paper-sketches/*.json` and serves it at http://localhost:8000 (the GitHub Pages deploy is disabled and the repo is private; `.github/workflows/pages.yml` is kept for later). Built HTML is never committed. When working in the paper-visualizer repo, check the whole library still builds, then offer to commit and push the JSON only, as a private backup:

```bash
node paper-sketch/build-site.mjs paper-sketches site   # local check; site/ is git-ignored
git add paper-sketches/<name>.json && git commit -m "Add sketch: <title>" && git push
```

Commit and push only when the user says so. A running `serve.mjs` picks up a new sketch after a restart; sketches made through its own Sketch it buttons appear immediately.

The library's home page, **Discover**, is refreshed by `serve.mjs` when its data is more than 12 hours old (`fetch-discover.mjs`): new papers from the categories the user has sketched, ranked against their sketches, plus Hugging Face trending. Its "Copy prompt" buttons produce `sketch this paper <url>`, which starts this skill. Discover covers exactly the categories in `interests.json` at the repo root (`{"categories": ["cs.CL", "cs.LG"]}`); trending is filtered to them too. When the user says "follow <category>" or "unfollow <category>", edit that list (arXiv codes, e.g. `cs.RO`), then offer to commit and push. Sketching a paper in a category that isn't followed does not add suggestions; Discover only notes it. If the file is missing or empty, Discover falls back to the categories of the sketched papers.

Reply with the artifact link, the local path, the tldr, and the local library link (`http://localhost:8000/#<name>`). Mention anything you could not read (scanned pages, missing figures).
