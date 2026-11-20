"""Parse a paper PDF into structured Markdown with Docling, entirely on this machine.

Usage: .venv/Scripts/python parse.py <paper.pdf> <out.md>

Output: the paper body (headings, text, tables as Markdown tables, equations as $$LaTeX$$),
then a "## Figures" section: one "### Figure" block per picture with its page, caption,
type and a description of what it shows, written by a small local vision model.
First run downloads the models (a few hundred MB) into the Hugging Face cache.
"""
import sys
from pathlib import Path

from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import (
    PdfPipelineOptions,
    TableFormerMode,
    smolvlm_picture_description,
)
from docling.document_converter import DocumentConverter, PdfFormatOption

FIGURE_PROMPT = (
    "Describe what this figure from a research paper shows, for a reader who cannot see it. "
    "For a chart: what is plotted on each axis, the main trend, which series performs best, "
    "and approximate key values. For a diagram: the components and how they connect. "
    "Be factual and concise; do not guess at things that are not visible."
)


def converter() -> DocumentConverter:
    opts = PdfPipelineOptions()
    opts.do_table_structure = True
    opts.table_structure_options.mode = TableFormerMode.ACCURATE
    opts.do_formula_enrichment = True  # equations -> LaTeX
    opts.do_picture_classification = True  # chart / diagram / photo ...
    opts.do_picture_description = True
    # batch_size 1 + scale 1.5: the default (8 figures at 2x) ran out of memory on a 16 GB machine
    opts.picture_description_options = smolvlm_picture_description.model_copy(
        # area threshold 0.01: the default 0.05 skipped Fig. 2 of "Attention", whose two halves are small
        update={"prompt": FIGURE_PROMPT, "batch_size": 1, "scale": 1.5, "picture_area_threshold": 0.01})
    opts.generate_picture_images = True
    opts.images_scale = 1.5
    return DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts)})


def figure_info(pic):
    """(kind, description) across docling-core versions: newer ones use pic.meta, older pic.annotations."""
    kind = desc = ""
    meta = getattr(pic, "meta", None)
    if meta is not None:
        if getattr(meta, "description", None) is not None:
            desc = meta.description.text
        cls = getattr(meta, "classification", None)
        if cls is not None and getattr(cls, "predictions", None):
            kind = cls.predictions[0].class_name
    for ann in getattr(pic, "annotations", []) or []:
        if getattr(ann, "kind", "") == "description" and not desc:
            desc = ann.text
        if getattr(ann, "kind", "") == "classification" and not kind and ann.predicted_classes:
            kind = ann.predicted_classes[0].class_name
    return kind, desc.strip()


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit("usage: parse.py <paper.pdf> <out.md>")
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    if not src.is_file():
        sys.exit(f"not a file: {src}")

    doc = converter().convert(src).document
    parts = [doc.export_to_markdown(image_placeholder="<!-- figure -->"), "", "## Figures", ""]
    for i, pic in enumerate(doc.pictures, 1):
        kind, desc = figure_info(pic)
        page = pic.prov[0].page_no if pic.prov else "?"
        caption = pic.caption_text(doc).strip() or "(no caption)"
        parts += [f"### Figure {i} (page {page})", f"Caption: {caption}", f"Type: {kind or 'unknown'}",
                  f"Description: {desc or '(none: the vision model returned nothing)'}", ""]

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(parts), encoding="utf-8")
    print(f"wrote {out} ({len(doc.pictures)} figures, {len(doc.tables)} tables)")


if __name__ == "__main__":
    main()
