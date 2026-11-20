# Paper Sketch — design (short)

## Intent
Turn a research paper (arXiv link or local PDF) into a hand-drawn-style visual explainer
you can understand instead of reading the full paper. For personal use first; built so the
same instructions + page template can later power a standalone tool.

## Goals
- One command: "sketch this paper <link or path>" → a private page link (and a local .html copy).
- Faithful and complete: problem, key idea, method, every main component, experiments,
  key numbers, limitations. Nothing invented.
- Readable at a glance, detailed on demand.

## Non-goals (for now)
- Editable drawing (Excalidraw) — option B, deferred.
- Upload app / API-based pipeline — option C, deferred.
- Batch processing many papers.

## Anti-goals (failure even if it "works")
- A pretty drawing that misstates the paper.
- A wall of tiny boxes nobody can read.

## Approaches
- **A. Claude skill → sketch-style HTML page** ← chosen. Cheapest, works today, layout
  handled by HTML/CSS so nothing overlaps; rough.js only adds the hand-drawn look.
- B. Skill → Excalidraw file. Editable, but absolute positioning makes dense papers messy.
- C. Standalone script/app on the Claude API. The "scale later" path; premature until A
  shows what a good paper drawing looks like.

## Decided
- Input: arXiv abs/pdf URL or a local PDF path. Read the full paper, all pages.
- Output: one HTML page, published as a private artifact + a local copy.
- Page structure:
  1. Header — title, authors, venue/arXiv id, one-sentence TL;DR.
  2. **Big picture drawing** — Problem → Key idea → Method → Results, as sketched boxes and arrows.
  3. **Section panels** — one sketch per major part (motivation, each method component,
     training/data, experiments, results, limitations), each with short handwritten-style
     notes, key equations, and the paper's section/figure reference.
  4. **Key numbers** — main results as a sketched table/bars, with what they're compared against.
  5. **Glossary** — the terms you need to follow the drawings.

## Builder's calls (Claude's proposals, correct if wrong)
- Look: rough.js for sketchy shapes/arrows, a handwriting font (e.g. Caveat) for labels,
  KaTeX for equations, light + dark theme, works on phone.
- Skill lives in `~/.claude/skills/paper-sketch/`: `SKILL.md` (the instructions) +
  `template.html` (fixed page skeleton and drawing helpers), so each run only fills content
  and every paper looks consistent. That template is the piece that carries over to option C.
- Output language: same as the paper.
- Acceptance test: run it on one real paper (e.g. "Attention Is All You Need", arXiv
  1706.03762) and check against the paper that nothing is wrong or missing.
