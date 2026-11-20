# Paper Sketch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Claude Code skill that turns an arXiv link or local PDF into a hand-drawn-style HTML explainer page, published as a private artifact plus a local copy.

**Architecture:** Content and drawing are split. `template.html` is a fixed page that renders everything from one embedded JSON block (`<script type="application/json" id="paper">`). `SKILL.md` tells Claude how to read the paper, fill that JSON faithfully, and publish. That JSON contract is the piece that carries over to a future API-based tool (option C): the API would only need to return the same JSON.

**Tech Stack:** Plain HTML/CSS/JS, rough.js 4.6.6 (jsdelivr, bundled build), KaTeX 0.16.9 (cdnjs), Google Fonts Caveat (labels) + Inter (body). No build step.

**Spec:** `docs/2026-11-19-paper-sketch-design.md`

## Global Constraints

- External scripts only from cdnjs/jsdelivr with exact versions; fonts only from Google Fonts; everything else inline.
- Colors as CSS tokens on `:root`, dark mode via `@media (prefers-color-scheme: dark)` and `[data-theme]`; sketch strokes use the current text color token.
- Works at 375px wide: 16px side gutter, no horizontal page scroll.
- Faithfulness: every panel carries a paper reference (section/figure/table); every number is copied from the paper; nothing invented.
- Output language = the paper's language.
- No git repo here: no commit steps.

## Review Focus

1. **Long papers (40+ pages, appendices):** Read tool returns max 20 pages per call, so the skill must read in chunks until the last page; appendices fold into at most one panel. → Task 2 step.
2. **Bad or unusual LaTeX:** a KaTeX parse error must show the raw LaTeX in place, never blank the page. → Task 1 fixture has one broken equation.
3. **Phone width with long labels:** the big-picture boxes stack vertically under 640px and arrows are redrawn on resize. → Task 1 check at 375px.
4. **Papers without a results table** (theory/position papers): `results` absent → section hidden, no error. → Task 1 second fixture.
5. **Input variants:** `arxiv.org/abs/<id>`, `/pdf/<id>`, versioned ids (`v3`), old-style ids (`hep-th/9901001`), local paths with spaces. → Task 2 table.

---

### Task 1: Page template with renderer and validation

**Files:**
- Create: `~/.claude/skills/paper-sketch/template.html`
- Test fixtures: `tests/fixture-full.json`, `tests/fixture-minimal.json` (in this session's folder)

**Interfaces:**
- Produces: the JSON contract below, read from `<script type="application/json" id="paper">`. The placeholder text inside that tag in the template is exactly `__PAPER_JSON__`, which Task 2 replaces.

```text
{
  title: string, authors: string[], venue: string, url: string, tldr: string,
  bigPicture: [{ label: string, text: string }]            // 3–6 stages, drawn left→right with arrows
  panels: [{ title: string, ref: string,                    // ref e.g. "§3.2, Fig. 2"
             flow?: [{ label: string, text: string }],      // optional mini diagram
             notes: string[], equations?: string[] }],      // equations = LaTeX
  results?: { caption: string, ref: string, columns: string[], rows: string[][], highlight?: number },
  limitations?: string[],
  glossary?: [{ term: string, def: string }]
}
```

- `validate(data) -> string[]` (inline in the template): returns error messages. Required: title, tldr, bigPicture length 3–6, every panel has non-empty `ref` and `notes`. Errors render in a visible red box at the top and `console.error`.

- [ ] **Step 1: Write fixtures.** `fixture-full.json`: 4 stages, 2 panels (one with `flow`, one with equations incl. one broken `\frac{a`), results with `highlight: 0`, glossary. `fixture-minimal.json`: no `results`, `limitations` or `glossary`. Also a copy of full with `panels[0].ref` set to `""`.
- [ ] **Step 2: Build `template.html`.** Load artifact-design skill first. Sections in order: header, Big picture, panels, Key numbers, Limitations, Glossary. rough.js draws on an SVG overlay sized to each diagram container; boxes are normal HTML (flex) so text never overlaps; redraw on `resize`. KaTeX with `throwOnError: false`. Optional sections are skipped when their key is absent.
- [ ] **Step 3: Verify in the browser pane** (inject each fixture in place of `__PAPER_JSON__`, open via preview):
  - full fixture → all sections render, broken equation shows raw text, `read_console_messages` has no errors.
  - minimal fixture → no Key numbers/Limitations/Glossary sections, no errors.
  - empty-ref fixture → red error box naming `panels[0].ref`.
  - `resize_window` mobile (375×812) → boxes stacked, arrows vertical, no horizontal scroll (`document.documentElement.scrollWidth <= innerWidth`). Dark color scheme → strokes visible.

### Task 2: SKILL.md

**Files:**
- Create: `~/.claude/skills/paper-sketch/SKILL.md`

**Interfaces:**
- Consumes: `template.html` and its `__PAPER_JSON__` placeholder + JSON contract (Task 1).
- Produces: skill named `paper-sketch`, triggered by "sketch this paper", "draw this paper", or a paper link/PDF + request to explain it visually.

- [ ] **Step 1: Write SKILL.md** with these steps, in order:
  1. **Get the PDF.** Normalise input:

     | Input | Action |
     |---|---|
     | `arxiv.org/abs/<id>` or `/pdf/<id>` (with or without `vN`, new or old-style id) | download `https://arxiv.org/pdf/<id>` with curl into a fresh empty dir in the scratchpad |
     | other https PDF URL | same, curl |
     | local path (quote it; spaces allowed) | use as is |

  2. **Read every page** with Read `pages` in 20-page chunks until the last page; note section, figure and table numbers as you go.
  3. **Fill the JSON** per the contract. Rules: big picture = problem → key idea → method → results (3–6 stages); one panel per main method component, plus data/training, experiments, and at most one appendix panel; ≤ 8 panels; notes are short phrases, not paragraphs; numbers copied verbatim with what they're compared against; every panel `ref` set; never add claims the paper doesn't make.
  4. **Self-check before publishing:** re-open the pages each panel cites and confirm its notes and numbers match.
  5. **Build the page:** copy `template.html`, replace `__PAPER_JSON__` with the JSON (escape `</` as `<\/`), save as `paper-sketches/<arxiv-id or pdf-name>.html` in the current folder.
  6. **Publish** that file with the Artifact tool (icon `diagram`), give the user the link and the local path.

### Task 3: Acceptance run

- [ ] **Step 1:** Run the skill on `https://arxiv.org/abs/1706.03762` ("Attention Is All You Need").
- [ ] **Step 2:** Check against the paper: encoder/decoder stacks, multi-head attention, scaled dot-product formula, positional encoding, training setup, BLEU 28.4 (EN-DE) and 41.8 (EN-FR) present and correct; no claim without a ref.
- [ ] **Step 3:** Check the published page in the browser pane at desktop and 375px, light and dark; console clean.
