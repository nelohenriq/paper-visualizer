# Paper Library — design (short)

## Intent
Turn the one-page-per-paper sketches into a browsable library website: pick a paper from a
category sidebar, see its sketch, and see related papers, both ones already sketched and ones worth
sketching next. Personal use first; public on GitHub Pages.

## Goals
- Sidebar grouped by category (arXiv category, plus optional user tags); click renders the sketch.
- Each paper has its own link (`#<id>`), shareable and bookmarkable.
- Related panel: "In your library" (shared categories, motifs, glossary terms) and
  "Worth sketching next" (3–5 Semantic Scholar recommendations with a copyable "sketch this paper" prompt).
- Adding a paper = sketch it, commit its JSON, push. The site rebuilds and deploys itself.
- Same Excalidraw visual language; works on phones (sidebar becomes a drawer).

## Non-goals
- Search, accounts, comments, editing papers in the browser.
- Fetching anything at view time (all data is baked in at sketch/build time).

## Anti-goals
- Committing built files, or the site drifting from the paper JSON.
- Any paid service or Claude tokens to build the site.

## Approaches
- **A. Library shell + pre-built paper pages** ← chosen. The build renders each paper with the existing
  template into `site/papers/<id>.html`; `site/index.html` is a sidebar/related shell that shows the
  selected page in an iframe. Reuses the tested template unchanged; each paper page also works on its own.
- B. Single-page app re-rendering papers from JSON. Needs the template split into a reusable render
  module; more refactor, more risk, no visible gain.
- C. Committing built HTML to a `docs/` folder for Pages. Simple, but built files drift and bloat history.

## Decided
- Hosting: GitHub Pages from this repo, made public. Deployed by a GitHub Actions workflow on push to `main`.
- Paper JSON gains, filled by the skill at sketch time from free APIs (curl, no Firecrawl):
  - `categories`: arXiv categories, primary first (arXiv API).
  - `tags?`: the user's own labels.
  - `suggestions?`: up to 5 `{title, url, year}` from Semantic Scholar recommendations.
- Library-related papers are computed at build time from shared categories, motifs and glossary terms.
- Built output (`site/`) is never committed.

## Builder's calls
- Category codes map to readable names in a small table (unknown codes show as-is).
- Related score = 3 × shared categories + 2 × shared tags + shared motifs + shared glossary terms; top 4, score > 0.
- Paper pages in the iframe keep their own theme handling; the shell has its own light/dark tokens.
- `paper-sketches/<id>.html` stays a local build output for the quick single-page artifact and is no longer committed.
