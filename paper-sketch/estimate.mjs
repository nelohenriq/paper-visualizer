// How many tokens a sketch run will process, from past runs (.work/usage.jsonl rows).
// Every turn re-sends the fixed overhead (system prompt, tools), the instructions and what has been read so far, so
//   total ≈ c × turns × (overhead + instructions + paper)
// where c (the share of that in context on average over the run) and the number of turns are learned from past runs.

export const OLD_OVERHEAD = 58275; // per-turn overhead of runs logged before serve.mjs's SLIM flags (no "overhead" field)
export const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

export function estimateTokens(rows, paperTokens, overhead, instructions) {
  const runs = rows.filter(r => r.turns && r.paperTokens && r.totalTokens);
  const shape = (turns, over, paper) => turns * (over + instructions + paper);
  const c = runs.length ? median(runs.map(r => r.totalTokens / shape(r.turns, r.overhead ?? OLD_OVERHEAD, r.paperTokens))) : 0.6;
  const turns = runs.length ? runs.map(r => r.turns) : [8, 12, 16]; // shortcut: first-run guess until a run is logged
  const at = t => Math.round(c * shape(t, overhead, paperTokens));
  return { tokens: at(median(turns)), low: at(Math.min(...turns)), high: at(Math.max(...turns)) };
}
