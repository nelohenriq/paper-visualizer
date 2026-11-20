// Test for paper-sketch/preview.mjs. Usage: node tests/test-preview.mjs
import assert from "node:assert/strict";
import { paperPreview, describeStep } from "../paper-sketch/preview.mjs";

// arXiv-HTML shape: "###### Abstract" heading, captions in the text, linked headings
const html = `# Attention Is All You Need

###### Abstract

The dominant sequence transduction models are based on [recurrent](#ref) networks.

## 1 Introduction

Text.

### 3.2 [Attention](#S3)

Figure 1: The Transformer - model architecture.

Table 2: The Transformer achieves better BLEU scores.

## References

- [1] Someone.

## Figures

Parsed from arXiv's HTML: each figure's caption is in the text above.`;
const a = paperPreview(html);
assert.equal(a.title, "Attention Is All You Need");
assert.equal(a.abstract, "The dominant sequence transduction models are based on recurrent networks.");
assert.deepEqual(a.outline, [{ level: 2, text: "1 Introduction" }, { level: 3, text: "3.2 Attention" }], "no title, abstract or references in the outline");
assert.deepEqual(a.captions, ["Figure 1: The Transformer - model architecture.", "Table 2: The Transformer achieves better BLEU scores."]);

// PDF shape: inline "Abstract—", captions in the Figures section, a repeated caption
const pdf = `## Recurrent Attention

Abstract—We push further in this research line.

## 1 Introduction

## Figures

### Figure 1 (page 2)
Caption: Figure 1: Overview.

### Figure 2 (page 2)
Caption: Figure 1: Overview.`;
const b = paperPreview(pdf);
assert.equal(b.abstract, "We push further in this research line.");
assert.deepEqual(b.captions, ["Figure 1: Overview."], "captions once each");
assert.deepEqual(paperPreview(html.replace(/\n/g, "\r\n")), a, "Windows line endings parse the same");
assert.deepEqual(paperPreview("no headings at all"), { title: "", abstract: "", outline: [], captions: [] });

// steps
assert.equal(describeStep({ name: "Read", input: { file_path: "D:\\x\\.work\\1\\paper.md", offset: 2001, limit: 2000 } }, 3100), "Reading the paper: lines 2001–3100 of 3100");
assert.equal(describeStep({ name: "Read", input: { file_path: "/x/paper.md" } }), "Reading the paper: lines 1–2000");
assert.equal(describeStep({ name: "Read", input: { file_path: "C:\\skills\\paper-sketch\\SKILL.md" } }), "Reading the sketch instructions");
assert.equal(describeStep({ name: "Write", input: { file_path: "D:\\p\\paper-sketches\\1.json" } }), "Writing the sketch");
assert.equal(describeStep({ name: "Bash", input: { command: "node paper-sketch/build.mjs a.json b.html" } }), "Checking that the sketch builds");
assert.equal(describeStep({ name: "Bash", input: { command: 'curl -s "https://api.semanticscholar.org/x"' } }), "Finding related papers to suggest");
assert.equal(describeStep({ name: "Bash", input: { command: "ls" } }), "Running a check");

console.log("OK: paper preview (HTML and PDF shapes), step descriptions");
