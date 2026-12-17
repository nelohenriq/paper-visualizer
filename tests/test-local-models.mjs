// Offline tests for local-model detection (mocked Ollama / LM Studio) and installer helpers.
import assert from "node:assert";
import { parseLocalModels, assessModel, detectLocalServers, localProvider, LOCAL_SERVERS }
  from "../paper-sketch/local-models.mjs";
import { validate } from "../paper-sketch/providers.mjs";
import { nodeOk, venvPython, skillTarget, openCommand } from "../bin/paper-visualizer.mjs";

// parsing both shapes
assert.deepEqual(parseLocalModels({ models: [{ name: "qwen3:32b", size: 1, details: { parameter_size: "32B" } }] })
  .map(m => m.id), ["qwen3:32b"]);
assert.deepEqual(parseLocalModels({ data: [{ id: "llama-3.1-8b-instruct" }] }).map(m => m.id),
  ["llama-3.1-8b-instruct"]);
assert.deepEqual(parseLocalModels(null), []);

// honest strength assessment
assert.equal(assessModel({ id: "qwen3:4b" }).level, "weak");
assert.equal(assessModel({ id: "llama3.1:8b" }).level, "borderline");
assert.equal(assessModel({ id: "qwen3:32b" }).level, "promising");
assert.equal(assessModel({ id: "nomic-embed-text" }).level, "unsuitable");
assert.equal(assessModel({ id: "mystery-model" }).level, "unknown");

// detection with mocked endpoints: Ollama up, LM Studio down
const mockFetch = async url => {
  if (String(url).includes("11434"))
    return { ok: true, json: async () => ({ models: [{ name: "qwen3:32b", details: { parameter_size: "32B" } }] }) };
  throw new Error("ECONNREFUSED");
};
const found = await detectLocalServers(mockFetch);
assert.equal(found.find(s => s.id === "ollama").running, true);
assert.equal(found.find(s => s.id === "ollama").models[0].assessment.level, "promising");
assert.equal(found.find(s => s.id === "lmstudio").running, false);
assert.match(found.find(s => s.id === "lmstudio").note, /not detected/);

// a local provider record passes the existing provider validation (localhost http allowed)
const v = validate(localProvider("ollama", "qwen3:32b"), null);
assert.ok(v.value, v.error);
assert.equal(v.value.baseUrl, "http://localhost:11434");
assert.equal(LOCAL_SERVERS.length, 2);

// installer helpers, cross-platform
assert.equal(nodeOk("22.0.0"), true); assert.equal(nodeOk("20.1.0"), false);
assert.match(venvPython("/repo", "win32"), /Scripts[\\/]python\.exe$/);
assert.match(venvPython("/repo", "linux"), /bin[\\/]python$/);
assert.match(skillTarget("/home/x"), /\.claude[\\/]skills[\\/]paper-sketch$/);
assert.equal(openCommand("http://localhost:8000", "darwin")[0], "open");
assert.equal(openCommand("http://localhost:8000", "linux")[0], "xdg-open");
assert.equal(openCommand("http://localhost:8000", "win32")[0], "cmd");

console.log("test-local-models: ok");
