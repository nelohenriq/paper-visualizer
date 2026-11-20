// Test for paper-sketch/estimate.mjs. Usage: node tests/test-estimate.mjs
import assert from "node:assert/strict";
import { estimateTokens, OLD_OVERHEAD } from "../paper-sketch/estimate.mjs";

// runs that follow the model exactly (c = 0.5) are predicted exactly
const S = 3500, run = (turns, paper, overhead) => ({ turns, paperTokens: paper, overhead, totalTokens: 0.5 * turns * (overhead + S + paper) });
const fit = estimateTokens([run(10, 30000, 9000), run(12, 50000, 9000), run(14, 20000, 9000)], 40000, 9000, S);
assert.deepEqual(fit, { tokens: 0.5 * 12 * (9000 + S + 40000), low: 0.5 * 10 * (9000 + S + 40000), high: 0.5 * 14 * (9000 + S + 40000) });

// runs logged before the slim flags carry no overhead: they count at the old 58k, so the new overhead estimates lower
const old = [{ turns: 13, paperTokens: 33377, totalTokens: 750100 }];
const before = estimateTokens(old, 33377, OLD_OVERHEAD, 3577), after = estimateTokens(old, 33377, 9106, 3577);
assert.equal(before.tokens, 750100, "an old run predicts itself at the old overhead");
assert.ok(after.tokens < before.tokens / 2, `slim runs should estimate well under half: ${after.tokens}`);

// no history: a rough range, still ordered
const guess = estimateTokens([], 30000, 9000, S);
assert.ok(guess.low < guess.tokens && guess.tokens < guess.high);

// the two real runs of 2026-11-20: predicting the second from the first, the old ratio model said 367k for a 750k run
const r1 = { turns: 10, paperTokens: 56505, totalTokens: 620368 }, r2 = { turns: 13, paperTokens: 33377, totalTokens: 750100 };
const oldRatio = Math.round(r2.paperTokens * r1.totalTokens / r1.paperTokens), now = estimateTokens([r1], r2.paperTokens, OLD_OVERHEAD, 3577).tokens;
assert.ok(Math.abs(now - r2.totalTokens) < Math.abs(oldRatio - r2.totalTokens), `new model (${now}) should beat the old ratio (${oldRatio})`);
console.log(`OK: token estimate (2nd real run from the 1st: old ratio ${Math.round(oldRatio / 1e3)}k, now ${Math.round(now / 1e3)}k, actual 750k)`);
