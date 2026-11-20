"""Check parse.py's arXiv-HTML route on a small LaTeXML-shaped page (no network).

Usage: paper-sketch/.venv/Scripts/python tests/check_parse_html.py
"""
import subprocess
import sys
import tempfile
from pathlib import Path

SKILL = Path(__file__).resolve().parents[1] / "paper-sketch"
PAGE = """<html><body><article class="ltx_document">
<h2 class="ltx_title">1 Method</h2>
<p class="ltx_p">Keys have dimension <math alttext="d_{k}" display="inline"><mi>d</mi><mi>k</mi></math> and x &lt; y.</p>
<table class="ltx_equation ltx_eqn_table"><tr><td><math alttext="\\mathrm{softmax}(\\frac{QK^{T}}{\\sqrt{d_{k}}})V" display="block">
<mi>softmax</mi></math></td><td><span class="ltx_tag ltx_tag_equation ltx_align_right">(1)</span></td></tr></table>
<figure class="ltx_figure"><img src="x1.png"><figcaption class="ltx_caption">Figure 1: The model.</figcaption></figure>
<table class="ltx_tabular"><tr><td>Model</td><td>BLEU</td></tr><tr><td>Big</td><td>28.4</td></tr></table>
<figure class="ltx_table"><p class="ltx_p"><span class="ltx_text ltx_inline-block"><span class="ltx_transformed_inner"><span class="ltx_tabular ltx_align_middle"><span class="ltx_tbody"><span class="ltx_tr"><span class="ltx_td" rowspan="2">Method</span>
<span class="ltx_td ltx_colspan ltx_colspan_2">Long context</span></span><span class="ltx_tr"><span class="ltx_td">RULER</span><span class="ltx_td">Other</span></span><span class="ltx_tr"><span class="ltx_td"><span class="ltx_text">Ours</span></span><span class="ltx_td">65.68 &amp; up</span><span class="ltx_td">1.0</span></span>
</span></span></span></span></p><figcaption>Table 2: <span class="ltx_text">Resized</span>.</figcaption></figure>
</article></body></html>"""

with tempfile.TemporaryDirectory() as d:
    src, out = Path(d) / "paper.html", Path(d) / "paper.md"
    src.write_text(PAGE, encoding="utf-8")
    subprocess.run([sys.executable, str(SKILL / "parse.py"), str(src), str(out)], check=True)
    md = out.read_text(encoding="utf-8")

assert "$d_{k}$" in md, "inline math must be its LaTeX, with underscores unescaped"
assert "dk" not in md.replace("$d_{k}$", ""), "the flattened MathML copy must be gone"
assert r"$$\mathrm{softmax}(\frac{QK^{T}}{\sqrt{d_{k}}})V$$ (1)" in md, "display equation with its number"
assert "x < y" in md, "text keeps its < instead of &lt;"
assert "Figure 1: The model." in md, "figure caption stays in the text"
assert "28.4" in md and "|" in md, "tables stay Markdown tables"
row = [l for l in md.splitlines() if "Ours" in l]
assert row and row[0].lstrip().startswith("|") and "65.68 & up" in row[0], f"span-built table must become a table row: {row}"
head = [l for l in md.splitlines() if "Long context" in l]
assert head and head[0].count("Long context") == 2, f"colspan=2 header must cover both columns: {head}"
print("OK: arXiv HTML route keeps LaTeX, equation numbers, captions and tables")
