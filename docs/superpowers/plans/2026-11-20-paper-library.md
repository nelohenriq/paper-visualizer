# Paper Library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GitHub Pages library of paper sketches: category sidebar, click-to-render, related papers (in library + suggestions), rebuilt and deployed automatically on push.

**Architecture:** `build-site.mjs` turns every `paper-sketches/*.json` into `site/papers/<id>.html` (existing template, unchanged rendering), writes `site/library.json` (index, categories, computed related papers) and copies a shell `library.html` to `site/index.html`. The shell shows the selected paper in an iframe. A GitHub Actions workflow runs the build and deploys `site/` to Pages.

**Tech Stack:** Node 20+ (no npm dependencies), plain HTML/CSS/JS shell, rough.js 4.6.6 for shell sketch strokes, GitHub Actions (`actions/checkout@v4`, `actions/setup-node@v4`, `actions/configure-pages@v5`, `actions/upload-pages-artifact@v3`, `actions/deploy-pages@v4`).

**Spec:** `docs/2026-11-20-paper-library-design.md`

## Global Constraints

- No committed build output: `site/` and `paper-sketches/*.html` are git-ignored.
- No paid services, no Firecrawl, no Claude tokens in the build; sketch-time fetches use curl against the free arXiv and Semantic Scholar APIs.
- Files under 500 lines. Same Excalidraw visual language (Kalam, hatched rough strokes, dot grid); light + dark; works at 375px.
- All new JSON fields go through the shared `validate()` in `template.html` so build and page agree.
- Git commands in this folder need `-c safe.directory=D:/Projects/paper-visualizer`.

## Review Focus

1. **A paper with no `categories`** (older JSON, non-arXiv PDF): listed under "Uncategorised", build does not fail. → Task 2 test.
2. **Library of one paper:** related panel says nothing is related yet instead of rendering empty. → Task 3 check.
3. **A broken JSON file in `paper-sketches/`:** the site build fails and names the file, rather than silently skipping it. → Task 2 test.
4. **Unknown or stale `#id` in the URL:** falls back to the first paper. → Task 3 check.
5. **Suggestion URLs:** only `http(s)` links render as links (validated). → Task 1 fixture.

---

### Task 1: New paper fields

**Files:** Modify `paper-sketch/template.html` (validate), `paper-sketches/1706.03762.json`, `tests/fixture-badtypes.json`.

**Interfaces:** Produces optional fields `categories: string[]` (arXiv codes, primary first), `tags: string[]`, `suggestions: [{title, url, year?}]` (≤ 5, url http/https, year string or number).

- [ ] Add a bad value for each field to `fixture-badtypes.json`; run `node paper-sketch/build.mjs tests/fixture-badtypes.json tests/out/x.html` — expect no error lines for the new fields yet (RED).
- [ ] Extend `validate()`; rerun — expect one error per new field (GREEN).
- [ ] Fill the Attention JSON: categories from `export.arxiv.org/api/query?id_list=1706.03762`, suggestions from `api.semanticscholar.org/recommendations/v1/papers/forpaper/arXiv:1706.03762?fields=title,url,year&limit=5`. Build must pass.

### Task 2: Site builder

**Files:** Modify `paper-sketch/build.mjs` (export `buildPage`); create `paper-sketch/build-site.mjs`, `tests/test-site.mjs`.

**Interfaces:**
- `buildPage(data: object) -> { html: string, errors: string[] }` exported from `build.mjs`; CLI behaviour unchanged.
- `node paper-sketch/build-site.mjs <papersDir> <outDir>` writes `<outDir>/index.html`, `<outDir>/papers/<id>.html`, `<outDir>/library.json`; exits 1 naming the file on any invalid paper.
- `library.json`: `{ categories: { [code]: name }, papers: [{ id, title, venue, tldr, categories, tags, related: [id], suggestions }] }`, papers sorted by title; `id` = file name stem.
- Related score: 3 × shared categories + 2 × shared tags + shared motifs + shared glossary terms (case-insensitive); top 4 with score > 0.

- [ ] Write `tests/test-site.mjs`: builds a temp dir with three papers (two sharing `cs.CL` and a glossary term, one with no categories) and asserts: three pages exist; the two related papers list each other first; the uncategorised one has `categories: []` and `related: []`; a fourth invalid file makes the build exit 1 with its file name in stderr. Run: `node tests/test-site.mjs` → FAIL.
- [ ] Implement; run → `OK`.

### Task 3: Library shell

**Files:** Create `paper-sketch/library.html`.

**Interfaces:** Consumes `library.json` and `papers/<id>.html` (relative URLs).

- [ ] Layout: left sidebar (site name, categories as collapsible groups listing paper titles, tags below), main iframe, related panel (right on wide screens, below the iframe on narrow): "In your library" links and "Worth sketching next" items with title, year, link and a copy button for `sketch this paper <url>`.
- [ ] Routing: `#<id>` selects the paper; unknown or empty hash → first paper; `hashchange` updates. Under 900px the sidebar is a drawer behind a button.
- [ ] Verify in the browser pane with the Attention paper plus two fixture papers: click-through, hash links, one-paper library message, phone drawer, dark mode, no horizontal scroll.

### Task 4: Deploy workflow

**Files:** Create `.github/workflows/pages.yml`; modify `.gitignore` (`site/`, `paper-sketches/*.html`), untrack `paper-sketches/1706.03762.html`.

- [ ] Workflow: on push to `main` and manual dispatch; permissions `pages: write`, `id-token: write`, `contents: read`; build job runs `node tests/test-site.mjs` then `node paper-sketch/build-site.mjs paper-sketches site`, uploads `site/`; deploy job uses `actions/deploy-pages@v4`.

### Task 5: Skill update

**Files:** Modify `paper-sketch/SKILL.md`.

- [ ] Step for fetching `categories` (arXiv API) and `suggestions` (Semantic Scholar) with the exact curl calls; skip both for non-arXiv PDFs.
- [ ] Final step: commit `paper-sketches/<id>.json` and push; the site redeploys. Keep the optional single-page artifact publish.

### Task 6: Go live

- [ ] Ask the user about the author email in history (public once the repo is public), then make the repo public, enable Pages with the Actions source, push, and confirm the workflow run succeeds and the live URL serves the library.
