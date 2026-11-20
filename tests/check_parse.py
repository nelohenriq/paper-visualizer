"""Acceptance check for paper-sketch/parse.py on "Attention Is All You Need".

Usage: paper-sketch/.venv/Scripts/python tests/check_parse.py <paper.pdf>
"""
import re
import subprocess
import sys
from pathlib import Path

SKILL = Path(__file__).resolve().parents[1] / "paper-sketch"
pdf = Path(sys.argv[1])
out = Path(__file__).parent / "out" / "parsed.md"  # kept for inspection

subprocess.run([sys.executable, str(SKILL / "parse.py"), str(pdf), str(out)], check=True)
md = out.read_text(encoding="utf-8")
lines = md.splitlines()

# Table 2: the big model's row must carry its own scores (pdftotext shifted them a row).
big = [l for l in lines if "Transformer (big)" in l and l.lstrip().startswith("|")]
assert big, "no table row for 'Transformer (big)'"
assert any("28.4" in l and "41.8" in l for l in big), f"Table 2 row misaligned: {big}"

# Eq. 1 must come out as LaTeX, not garbled text.
assert re.search(r"\$\$[^$]*softmax[^$]*sqrt", md, re.S), "attention formula not extracted as LaTeX"

# Figures: listed with their captions (no descriptions since the vision model was dropped for speed).
figs = re.findall(r"^### Figure .*$", md, re.M)
assert len(figs) >= 3, f"expected >= 3 figures, found {len(figs)}"
assert re.search(r"^Caption: Figure 1: The Transformer - model architecture", md, re.M), "Figure 1's caption missing"
assert "OCR" not in md.split("## Figures")[-1], "a born-digital PDF must not go through OCR"

print(f"OK: {len(lines)} lines, {len(figs)} figures, Table 2 row aligned, Eq. 1 in LaTeX")
