#!/usr/bin/env node
// A stand-in for the `claude` CLI, for tests/test-serve.mjs (serve.mjs runs it through PS_CLAUDE_BIN).
// - the model check ("Reply with exactly: OK"): answers OK with a usage block, like `--output-format json`
// - a sketch run: prints stream-json events and writes paper-sketches/<name>.json, unless .work/<name>/fail exists:
//   then it removes that marker and fails like a usage-limit stop, so a retry succeeds
// Every call is logged to .work/fake-claude.jsonl (the cwd is the repo serve.mjs runs from).
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const prompt = argv[argv.indexOf("-p") + 1] || "", model = argv[argv.indexOf("--model") + 1] || "";
mkdirSync(".work", { recursive: true });
appendFileSync(".work/fake-claude.jsonl", JSON.stringify({ model, prompt: prompt.slice(0, 80), argv }) + "\n");
const out = o => process.stdout.write(JSON.stringify(o) + "\n");

if (prompt.startsWith("Reply with exactly")) {
  out({ type: "result", is_error: false, result: "OK", num_turns: 1, usage: { input_tokens: 1200, cache_read_input_tokens: 800, output_tokens: 1 } });
  process.exit(0);
}

const name = /write paper-sketches\/([^ ]+)\.json/.exec(prompt)?.[1];
if (!name) { out({ type: "result", is_error: true, result: "fake-claude: no sketch file named in the prompt" }); process.exit(1); }
out({ type: "system", subtype: "init" });
out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "paper-sketch/SKILL.md" } }] } });
out({ type: "assistant", message: { content: [{ type: "thinking", thinking: "…" }] } });

const marker = `.work/${name}/fail`;
if (existsSync(marker)) {
  rmSync(marker);
  process.stderr.write("Claude AI usage limit reached|1767225600\n");
  out({ type: "result", is_error: true, result: "Claude AI usage limit reached", num_turns: 2, usage: { input_tokens: 500, output_tokens: 20 } });
  process.exit(1);
}

out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: `paper-sketches/${name}.json` } }] } });
writeFileSync(`paper-sketches/${name}.json`, JSON.stringify({
  title: `Fake sketch ${name}`, authors: ["A. Tester"], tldr: "Written by the fake Claude.",
  bigPicture: [{ label: "Claim", text: "X" }, { label: "Argument", text: "Y" }, { label: "Conclusion", text: "Z" }],
  panels: [{ title: "Argument", ref: "§2", notes: ["One note"] }]
}, null, 2) + "\n");
out({ type: "result", is_error: false, result: "Sketch written.", num_turns: 5,
  usage: { input_tokens: 3000, cache_read_input_tokens: 20000, cache_creation_input_tokens: 4000, output_tokens: 2500 } });
