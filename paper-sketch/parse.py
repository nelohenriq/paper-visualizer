"""Parse a paper into structured Markdown, entirely on this machine (Docling, open source).

Usage: .venv/Scripts/python parse.py <paper.pdf | paper.html> <out.md>

- arXiv HTML (LaTeXML): exact text, LaTeX and tables, no models, a few seconds.
- Any PDF: layout and accurate table models, equations to LaTeX by the formula model, and OCR only when the
  PDF has no text layer (scanned). Minutes on CPU. Figure captions are kept; figures are not described
  (the small local vision model was mostly noise and took three quarters of the time).
Output: the body (headings, text, Markdown tables, $$LaTeX$$), then a "## Figures" section.
First run downloads the models (a few hundred MB) into the Hugging Face cache.
"""
import html
import os
import re
import sys
from html.parser import HTMLParser
from io import BytesIO
from pathlib import Path

import pypdfium2
from docling.datamodel.accelerator_options import AcceleratorOptions
from docling.datamodel.base_models import DocumentStream, InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions, TableFormerMode
from docling.document_converter import DocumentConverter, PdfFormatOption


def scanned(pdf: Path) -> bool:
    """True when most pages have (almost) no text layer, i.e. the PDF is page images and needs OCR."""
    try:
        doc = pypdfium2.PdfDocument(str(pdf))
    except pypdfium2.PdfiumError as e:
        sys.exit(f"parse.py: this PDF could not be opened (damaged, or protected by a password): {e}")
    try:
        pages = [len(doc[i].get_textpage().get_text_range().strip()) for i in range(len(doc))]
    finally:
        doc.close()
    return sum(n < 100 for n in pages) > len(pages) / 2


def converter(ocr: bool) -> DocumentConverter:
    opts = PdfPipelineOptions()
    opts.do_ocr = ocr  # OCR on a born-digital PDF only re-reads figure pixels: a third of the time for nothing
    opts.do_table_structure = True
    opts.table_structure_options.mode = TableFormerMode.ACCURATE
    opts.do_formula_enrichment = True  # equations -> LaTeX
    opts.do_picture_classification = False
    opts.do_picture_description = False
    opts.accelerator_options = AcceleratorOptions(num_threads=os.cpu_count() or 4)
    return DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts)})


MATH = re.compile(r"<math\b([^>]*)>.*?</math>", re.S)
EQ_TABLE = re.compile(r'<table\b[^>]*class="[^"]*ltx_eq[^"]*"[^>]*>.*?</table>', re.S)  # display equations, laid out as tables
EQ_TAG = re.compile(r'<span\b[^>]*class="[^"]*ltx_tag_equation[^"]*"[^>]*>\s*(\([^<]*\))\s*</span>')


class SpanTables(HTMLParser):
    """LaTeXML writes a resized tabular as nested <span class="ltx_tabular/ltx_tr/ltx_td">, inside a <p> and layers of
    inline-block spans. Rewrite those spans as real table tags, and (in a table figure, outside its caption and cells)
    the wrapping <p>/<span>s as <div>s, so the converter sees a table instead of a paragraph of numbers.
    Everything else is copied through unchanged."""
    TAGS = {"ltx_tabular": "table", "ltx_thead": "thead", "ltx_tbody": "tbody", "ltx_tfoot": "tfoot",
            "ltx_tr": "tr", "ltx_th": "th", "ltx_td": "td"}
    TRACKED = ("span", "div", "p", "figure", "figcaption")

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.out, self.stack = [], []  # stack: (closing tag to write, counter it opened or None)
        self.depth = {"fig": 0, "caption": 0, "cell": 0}

    def handle_starttag(self, tag, attrs):
        if tag not in self.TRACKED:
            return self.out.append(self.get_starttag_text())
        classes = (dict(attrs).get("class") or "").split()
        new = next((self.TAGS[c] for c in ("ltx_tabular", "ltx_thead", "ltx_tbody", "ltx_tfoot", "ltx_tr", "ltx_th", "ltx_td") if c in classes), None)
        count = ("fig" if tag == "figure" and "ltx_table" in classes else "caption" if tag == "figcaption"
                 else "cell" if new in ("td", "th") else None)
        d = self.depth
        if not new and tag in ("span", "p") and d["fig"] and not d["caption"] and not d["cell"]:
            new = "div"
        if count:
            d[count] += 1
        self.stack.append((new or tag, count))
        # header cells span columns: as attributes on real tables, as classes (ltx_colspan_7) on span-built ones
        found = dict((k, v) for k, v in attrs if k in ("colspan", "rowspan"))
        for c in classes:
            m = re.fullmatch(r"ltx_(colspan|rowspan)_(\d+)", c)
            if m:
                found.setdefault(m.group(1), m.group(2))
        spans = "".join(f' {k}="{html.escape(v or "")}"' for k, v in found.items())
        self.out.append(f"<{new}{spans}>" if new else self.get_starttag_text())

    def handle_endtag(self, tag):
        if tag not in self.TRACKED or not self.stack:
            return self.out.append(f"</{tag}>")
        close, count = self.stack.pop()
        if count:
            self.depth[count] -= 1
        self.out.append(f"</{close}>")

    def handle_startendtag(self, tag, attrs): self.out.append(self.get_starttag_text())
    def handle_data(self, data): self.out.append(data)
    def handle_entityref(self, name): self.out.append(f"&{name};")
    def handle_charref(self, name): self.out.append(f"&#{name};")
    def handle_comment(self, data): self.out.append(f"<!--{data}-->")
    def handle_decl(self, decl): self.out.append(f"<!{decl}>")

    @classmethod
    def rewrite(cls, page: str) -> str:
        p = cls()
        p.feed(page)
        p.close()
        return "".join(p.out)


def latex_html(page: str) -> str:
    """arXiv (LaTeXML) HTML -> HTML whose equations are plain $LaTeX$ text, taken from each <math alttext>.
    Without this the Markdown gets every formula twice: flattened MathML symbols, then the LaTeX."""
    def tex(m):
        alt = re.search(r'alttext="([^"]*)"', m.group(1))
        if not alt:
            return m.group(0)
        latex = html.unescape(alt.group(1))
        return html.escape(f"$${latex}$$" if 'display="block"' in m.group(1) else f"${latex}$")

    def equation(m):
        maths = [html.unescape(a) for a in re.findall(r'<math\b[^>]*alttext="([^"]*)"', m.group(0))]
        tag = EQ_TAG.search(m.group(0))
        return f"<p>{html.escape('$$' + ' '.join(maths) + '$$')}{' ' + tag.group(1) if tag else ''}</p>" if maths else m.group(0)

    # only the paper: arXiv wraps it in a page with a "report an issue" form, a table of contents and a footer
    start = page.find("<article")
    end = page.rfind("</article>")
    if 0 <= start < end:
        page = f"<html><body>{page[start:end + len('</article>')]}</body></html>"
    return MATH.sub(tex, EQ_TABLE.sub(equation, SpanTables.rewrite(page)))


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit("usage: parse.py <paper.pdf | paper.html> <out.md>")
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    if not src.is_file():
        sys.exit(f"not a file: {src}")

    if src.suffix.lower() in (".html", ".htm"):  # arXiv's own HTML: exact text, LaTeX and tables, no models, ~1 s
        stream = DocumentStream(name=src.name, stream=BytesIO(latex_html(src.read_text(encoding="utf-8")).encode("utf-8")))
        doc = DocumentConverter().convert(stream).document
        body = doc.export_to_markdown(image_placeholder="<!-- figure -->", escape_underscores=False, escape_html=False, compact_tables=True)
        parts = [body, "", "## Figures", "", "Parsed from arXiv's HTML: each figure's caption is in the text above, where the figure sits "
                 "(lines starting \"Figure N:\"). There are no figure descriptions; take a figure's content from its caption and the text."]
        write(out, parts, f"{len(re.findall(r'^Figure \d+:', body, re.M))} figure captions, {len(doc.tables)} tables, from arXiv HTML")
        return

    ocr = scanned(src)
    doc = converter(ocr).convert(src).document
    parts = [doc.export_to_markdown(image_placeholder="<!-- figure -->", escape_underscores=False, compact_tables=True), "", "## Figures", "",
             "Figures are not described: take a figure's content from its caption and the text." + (" The PDF had no text layer, so its text was read by OCR: check numbers against each other." if ocr else ""), ""]
    for i, pic in enumerate(doc.pictures, 1):
        page = pic.prov[0].page_no if pic.prov else "?"
        parts += [f"### Figure {i} (page {page})", f"Caption: {pic.caption_text(doc).strip() or '(no caption)'}", ""]
    if len(re.sub(r"\s+", "", parts[0])) < 500:
        sys.exit("parse.py: the parser found almost no text in this PDF (empty, encrypted or unreadable)")
    write(out, parts, f"{len(doc.pictures)} figures, {len(doc.tables)} tables{', OCR' if ocr else ''}")


def write(out: Path, parts: list, summary: str) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(parts), encoding="utf-8")
    print(f"wrote {out} ({summary})")


if __name__ == "__main__":
    main()
