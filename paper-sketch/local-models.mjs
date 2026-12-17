// Local model servers (Ollama, LM Studio) for 100% local, free sketching.
// Both speak Anthropic's Messages API on localhost (Ollama >= 0.14, LM Studio >= 0.3.30),
// so a local model joins exactly like any other provider (see providers.mjs): Claude Code
// still drives the tools, only the endpoint changes. No key exists locally; providers.mjs
// requires a non-empty key, so the literal "local" is stored (it never leaves this machine).
// Detection only lists models; readiness is decided by the existing provider tool-use
// probe in serve.mjs — a model that cannot read files with tools is reported honestly.

export const LOCAL_SERVERS = [
  { id: "ollama", name: "Ollama", baseUrl: "http://localhost:11434",
    modelsPath: "/api/tags", install: "https://ollama.com/download" },
  { id: "lmstudio", name: "LM Studio", baseUrl: "http://localhost:1234",
    modelsPath: "/v1/models", install: "https://lmstudio.ai/download" }
];

// Parse a model list from either shape: Ollama { models: [{ name, size, details }] }
// or OpenAI-style { data: [{ id }] } (LM Studio, and Ollama's /v1/models).
export function parseLocalModels(json) {
  const rows = Array.isArray(json?.models) ? json.models
    : Array.isArray(json?.data) ? json.data : [];
  return rows
    .map(m => ({
      id: String(m?.name || m?.id || "").trim(),
      sizeBytes: Number(m?.size) || null,
      parameterSize: m?.details?.parameter_size || null,
      quantization: m?.details?.quantization_level || null
    }))
    .filter(m => m.id)
    .sort((a, b) => a.id.localeCompare(b.id));
}

// Honest strength hint from the model id / reported size. A sketch is dozens of tool
// calls over a long paper: small models usually lose the thread or fail the build check.
// This never blocks trying — the tool-use probe is the real gate.
export function assessModel(model) {
  const id = String(model?.id || "").toLowerCase();
  const param = /(\d+(?:\.\d+)?)\s*b\b/.exec(String(model?.parameterSize || "").toLowerCase())
    || /[:\-_](\d+(?:\.\d+)?)b\b/.exec(id);
  const billions = param ? Number(param[1]) : null;
  if (/embed|rerank|whisper|tts|vision-only/.test(id))
    return { level: "unsuitable", note: "This looks like an embedding/specialist model, not a chat model with tools." };
  if (billions !== null && billions < 7)
    return { level: "weak", note: `Around ${billions}B parameters: likely too weak for faithful sketches (long papers, dozens of tool calls). It may pass the tool test and still fail the build check.` };
  if (billions !== null && billions < 14)
    return { level: "borderline", note: `Around ${billions}B parameters: borderline. Short papers may work; expect missed details on dense ones.` };
  if (billions !== null)
    return { level: "promising", note: `Around ${billions}B parameters: a plausible size for local sketching, if the tool-use test passes.` };
  return { level: "unknown", note: "Size unknown from the id; the tool-use test decides." };
}

// Probe both servers (short timeout: first-run setup must not hang on a closed port).
// fetchFn is injectable for offline tests.
export async function detectLocalServers(fetchFn = fetch, servers = LOCAL_SERVERS) {
  return Promise.all(servers.map(async s => {
    try {
      const r = await fetchFn(s.baseUrl + s.modelsPath, { signal: AbortSignal.timeout(2500) });
      if (!r.ok) return { ...s, running: false, models: [], note: `${s.name} answered ${r.status}.` };
      const models = parseLocalModels(await r.json()).map(m => ({ ...m, assessment: assessModel(m) }));
      return { ...s, running: true, models,
        note: models.length ? "" : `${s.name} is running but has no models installed yet.` };
    } catch {
      return { ...s, running: false, models: [], note: `${s.name} not detected at ${s.baseUrl}.` };
    }
  }));
}

// The provider record (providers.mjs shape) for a chosen local model.
export function localProvider(server, modelId) {
  const s = LOCAL_SERVERS.find(x => x.id === server) || server;
  return { name: s.name + " (local)", baseUrl: s.baseUrl, model: String(modelId || "").trim(), apiKey: "local" };
}
