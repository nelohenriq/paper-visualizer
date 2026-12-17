# Paper Visualizer

**Turn any research paper into a hand-drawn explainer sketch.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 22+](https://img.shields.io/badge/node-22%2B-brightgreen.svg)
![Local-first](https://img.shields.io/badge/local--first-yes-orange.svg)
![Local models: Ollama / LM Studio](https://img.shields.io/badge/local%20models-Ollama%20%2F%20LM%20Studio-blueviolet.svg)

Paste an arXiv link and get a scoreboard of the headline numbers, the
big-picture flow, one drawn frame per method component, the results table,
limitations and a glossary — every claim and number taken from the paper
itself. Sketches live in a local library you can search, study and browse,
with a Discover page of new arXiv and Hugging Face papers.

**▶ Try it in your browser:** [example gallery](https://nelohenriq.github.io/paper-visualizer/)
— 13 ready-made sketches (including *Attention Is All You Need*), no install,
no account. *(Live once the repository is public and GitHub Pages is enabled.)*

<!-- TODO(screenshots): capture from the local library (npm run serve) and
     commit under docs/images/, then uncomment:
![A sketch](docs/images/sketch.png)
![The library](docs/images/library.png)
![Discover](docs/images/discover.png)
     Capture at 1600px wide: (1) the 1706.03762 sketch page top (scoreboard +
     big picture), (2) the library home with search + categories,
     (3) the Discover page. Hero GIF: record pasting an arXiv link into
     "Sketch it" and the finished sketch opening (15–30s, docs/images/hero.gif).
     Do not use mockups — real captures only. -->

**Install — one command:**

```bash
npx paper-visualizer
```

That checks Node 22+, prepares the Docling parser (via [uv](https://docs.astral.sh/uv/)
when available, so no system Python 3.12 is needed), installs the skill into
`~/.claude/skills/`, starts the library and opens a guided first-run setup at
`http://localhost:8000/setup`. Setup detects Claude Code and local models
(**Ollama / LM Studio** — 100% local, free sketching when a model passes the
tool-use test, with an honest warning when one is too weak), or takes a provider
key (OpenRouter / OpenCode Zen / any Anthropic Messages endpoint). A demo sketch
is included so you see the result before spending anything.

**Docker instead:** `docker compose up --build` (or
`docker build -t paper-visualizer . && docker run -p 8000:8000 paper-visualizer`),
then open `http://localhost:8000/setup`.

Manual install still works — full steps below.

---

Turn research papers into hand-drawn, Excalidraw-style explainer sketches, and keep them in a local library you can search, study and browse.

Each sketch answers "what does this paper do and did it work?" without reading it: a scoreboard of headline numbers, the big-picture flow, one drawn frame per method component with sticky notes and equations, the main results table, limitations and a glossary. Every claim and number comes from the paper itself.

The project has two parts:

- **The `paper-sketch` skill** for [Claude Code](https://claude.com/claude-code). Say `sketch this paper <link>` and Claude downloads the paper, parses it locally with [Docling](https://github.com/docling-project/docling), writes a structured JSON sketch, validates it and builds the page.
- **The library site**, served on your own machine. It collects every sketch in `paper-sketches/`, and adds full-text search, related papers, study cards with spaced repetition, a map of how papers connect, an A to Z glossary, a Discover page of new arXiv and Hugging Face papers, and one-click "Sketch it" buttons.

The library is local only. It is not published anywhere.

## Requirements

- Node.js 22 or later (no npm dependencies to install)
- Python 3.12 for the Docling parser
- [Claude Code](https://claude.com/claude-code) installed and signed in, for writing sketches (the `claude` command must be on your `PATH`)

## Setup

Clone the repo, then create the parser's virtual environment inside `paper-sketch/`:

```bash
cd paper-sketch
python3.12 -m venv .venv                       # Windows: py -3.12 -m venv .venv
.venv/bin/python -m pip install "docling==2.148.0"   # Windows: .venv\Scripts\python
cd ..
```

The first parse downloads Docling's models (a few hundred MB) into the Hugging Face cache.

To use the skill from Claude Code in any folder, copy or link `paper-sketch/` into `~/.claude/skills/paper-sketch`.

## Usage

### Run the library

```bash
npm run serve            # http://localhost:8000
```

`serve.mjs` builds the site from `paper-sketches/*.json` into `site/`, refreshes Discover data when arXiv has a new mailing, and runs sketch jobs. It listens on 127.0.0.1 only. Pass `--refresh` to fetch fresh Discover data on start, or a number to use another port: `node paper-sketch/serve.mjs 8080 --refresh`.

### Sketch a paper from the library

Paste an arXiv id or a paper link (arXiv, Hugging Face, Semantic Scholar or DOI links, or any direct PDF), or upload a PDF up to 100 MB. The server then:

1. downloads and parses the paper with Docling (no model tokens spent),
2. shows a token estimate and waits for you to pick a model and press Start,
3. runs Claude Code headless (`claude -p`) with a fixed set of tools to write the sketch,
4. adds the finished sketch to the library.

The queue is kept in `.work/jobs.json`, so it survives a restart. A writing run can be cancelled and stops after 30 minutes (`PS_WRITE_TIMEOUT_MIN` changes this).

### Sketch a paper from Claude Code

With the skill installed, in Claude Code:

```
sketch this paper https://arxiv.org/abs/1706.03762
```

Claude follows [`paper-sketch/SKILL.md`](paper-sketch/SKILL.md) and writes `paper-sketches/<id>.json`, which appears in the library after the server restarts.

### Other model providers

Besides your Claude Code sign-in, the library's **Model providers** page can add OpenRouter, OpenCode Zen or any Anthropic Messages API endpoint. A provider joins the model picker only after it passes a tool-use test. Keys are stored locally in `.work/providers.json`, which is git-ignored.

### Portuguese translations

On the local server, **Translate to PT** on a sketch writes a European Portuguese copy to `paper-sketches/pt/<id>.json` using a free model on a saved provider. The page then shows an EN | PT switch.

### Discover

The home page lists new papers in the arXiv categories you follow, ranked against what you have already sketched, plus Hugging Face trending papers. The followed categories are in [`interests.json`](interests.json) and can be changed from the library's categories page.

## Scripts

| Command | What it does |
|---|---|
| `npm run serve` | Build the library and serve it at http://localhost:8000 |
| `npm run build` | Build the library into `site/` once, without serving |
| `npm run discover` | Fetch Discover data into `site/discover.json` |
| `npm test` | Run the Node test suite (offline) |
| `node paper-sketch/build.mjs <paper.json> <out.html>` | Validate one sketch and build its standalone page |

## Project layout

```
paper-sketch/        the skill and everything that builds and serves the library
  SKILL.md           instructions Claude follows to sketch a paper
  parse.py           Docling parser: PDF or arXiv HTML to Markdown
  template.html      the sketch page, with the JSON validator
  build.mjs          builds one sketch page
  build-site.mjs     builds the library site (library.html)
  serve.mjs          local server and sketch job queue
  fetch-discover.mjs Discover data from arXiv and Hugging Face
  providers.mjs      other model providers
  translate.mjs      Portuguese translations
paper-sketches/      one JSON file per sketched paper (pt/ holds translations)
interests.json       arXiv categories Discover follows
tests/               Node tests and fixtures
docs/                design notes and implementation plans
```

Built HTML (`site/`, `paper-sketches/*.html`), the parser environment (`.venv/`) and local job data (`.work/`) are not committed.

## The sketch format

A sketch is a JSON file with the paper's title, authors, venue, link and a one-line tldr, plus:

- `scoreboard`: 3 to 6 headline numbers
- `bigPicture`: 3 to 6 stages from problem to result
- `panels`: up to 8 frames, one per method component, each with a source reference, notes, and optional flow and equations
- `results`, `limitations`, `glossary`
- `categories`, `suggestions` and `motifs` for the library and decoration

The full rules are in [`paper-sketch/SKILL.md`](paper-sketch/SKILL.md). The build refuses any sketch that fails validation.

## Tests

```bash
npm test
```

The tests run offline and cover the site build, Discover, categories, translations, providers, link resolution, estimates, previews and the job queue (against a fake `claude` binary). The Python parser checks in `tests/check_parse*.py` need Docling and are run separately.
