# Discover landing page — design (short)

## Intent
A home page for the library, in the same sketch style, that helps pick the next paper to sketch:
fresh papers from the categories you sketch (most recently sketched first), ranked for you, plus
what is trending this week. With an empty library, the newest from a few default categories.

## Goals
- Per category, mirroring arXiv's own category page: "new" (today's mailing), with "recent" as fallback.
- Picks ranked by overlap with what you sketched in that category, boosted by Hugging Face upvotes;
  each pick says which of your terms it matched.
- Trending this week from Hugging Face Daily Papers (upvotes, comments, GitHub stars).
- "New since your last visit" badges (per browser, no account).
- Every card: title, authors, date, short abstract, metrics, Copy prompt, arXiv link; "sketched" badge if already in the library.

## Non-goals / anti-goals
- No per-paper views or downloads (arXiv does not publish them); no scraping arXiv HTML pages.
- No MCP server, keys, paid services, Firecrawl, or Claude tokens. No live fetches from the visitor's browser.
- A failed fetch never blanks the page or fails the deploy.

## Approaches
- **A. Daily CI fetch baked into the site** ← chosen. GitHub Actions (daily cron + every push) fetches arXiv
  RSS/API and Hugging Face, writes `site/discover.json`; the shell renders it.
- B. Fetch from the visitor's browser: blocked (arXiv sends no CORS headers) and would hit rate limits per visitor.
- C. An arXiv MCP server: community-only, wraps the same API, and cannot feed a static site.

## Decided
- Sources: `rss.arxiv.org/rss/<cat>` (announce types new + cross; replacements skipped);
  `export.arxiv.org/api/query` sorted by submission date when the feed is empty (weekends);
  `huggingface.co/api/daily_papers?date=` for each of the last 7 days; one arXiv `id_list` call to get
  categories of the top trending papers. arXiv calls are spaced 3 s apart.
- Category order: most recent sketch first, from each paper file's last git commit date.
  Empty library: cs.CL, cs.LG, cs.CV, cs.AI. At most 6 categories, 5 picks each, top 6 trending.
- Discover is the home page (`#` or `#discover`); papers keep `#<id>`.

## Update: followed topics (interests.json)
For one owner, topics come from `interests.json` at the repo root (`{"categories": [...]}`), edited by asking
Claude or via the "Edit topics" link (GitHub web editor). Discover covers exactly those categories and filters
trending to them; categories sketched but not followed get a one-line note, no suggestions. Missing or empty
file → the sketched categories (most recent first), then the defaults. Per-visitor choices were considered and
set aside: arXiv blocks browser fetches (no CORS), so they would need every category fetched daily.

## Builder's calls
- Score = 2 × matched terms in the title + matched terms in the abstract + log2(1 + upvotes); ties → newest.
  Terms come from glossary terms, panel titles and the paper title of your sketches in that category (stop-words removed).
- Cards are drawn with CSS hatching and hand-drawn borders (no rough.js in the shell).
