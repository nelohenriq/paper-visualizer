// What a parsed paper (parse.py's paper.md) is about, for the waiting panel: no Claude, no network.
// Also: turning Claude Code's tool calls into plain steps for the same panel.

const clean = s => s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim(); // [text](#link) → text

export function paperPreview(md) {
  md = md.replace(/\r\n?/g, "\n"); // parse.py writes Windows line endings on Windows
  const body = md.split(/^## Figures\s*$/m)[0], lines = body.split("\n");
  const heads = lines.map(l => /^(#{1,6})\s+(.+)$/.exec(l)).filter(Boolean).map(m => ({ level: m[1].length, text: clean(m[2]) }));
  let abstract = "";
  const at = lines.findIndex(l => /^(#{1,6}\s*)?abstract\b/i.test(l.trim()));
  if (at >= 0) {
    abstract = lines[at].trim().replace(/^(#{1,6}\s*)?abstract\s*[.:—–-]?\s*/i, ""); // "Abstract—We show…" on one line
    for (let i = at + 1; !abstract && i < lines.length && !/^#/.test(lines[i]); i++) abstract = lines[i].trim();
  }
  const outline = heads.filter(h => !/^(abstract|references|bibliography|acknowledge?ments?)\b/i.test(h.text) && h.text !== heads[0]?.text)
    .map(h => ({ level: h.level, text: h.text.slice(0, 120) })).slice(0, 40);
  const captions = [...new Set([...md.matchAll(/^(?:Caption: )?((?:Figure|Fig\.|Table)\s+\d+\s*[:.|].*)$/gm)].map(m => clean(m[1]).slice(0, 240)))].slice(0, 30);
  return { title: heads[0]?.text || "", abstract: clean(abstract).slice(0, 1500), outline, captions };
}

// one plain sentence per tool call; paperLines lets a read of paper.md say how far along it is
export function describeStep({ name, input = {} }, paperLines) {
  const file = String(input.file_path || input.path || ""), cmd = String(input.command || "");
  if (name === "Read" && /paper\.md$/.test(file)) {
    const from = input.offset || 1, to = Math.min(paperLines || Infinity, from + (input.limit || 2000) - 1);
    return `Reading the paper: lines ${from}–${to}${paperLines ? ` of ${paperLines}` : ""}`;
  }
  if (name === "Read" && /SKILL\.md$/.test(file)) return "Reading the sketch instructions";
  if (name === "Read") return "Reading " + file.split(/[\\/]/).pop();
  if (name === "Write" && /paper-sketches/.test(file)) return "Writing the sketch";
  if (name === "Edit") return "Correcting the sketch";
  if (name === "Grep" || name === "Glob") return "Looking something up in the files";
  if (/build\.mjs/.test(cmd)) return "Checking that the sketch builds";
  if (/export\.arxiv\.org/.test(cmd)) return "Looking up the arXiv categories";
  if (/semanticscholar/.test(cmd)) return "Finding related papers to suggest";
  if (/^wc\b/.test(cmd)) return "Measuring the paper";
  return name === "Bash" ? "Running a check" : name;
}
