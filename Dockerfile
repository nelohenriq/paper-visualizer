# Paper Visualizer in Docker:  docker build -t paper-visualizer . && docker run -p 8000:8000 paper-visualizer
# Then open http://localhost:8000/setup
# Sketching needs a model: Claude Code signed in (mount ~/.claude), a provider key added
# in the UI, or a local Ollama/LM Studio reachable from the container (see compose.yaml).
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3.12 python3.12-venv curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
RUN python3.12 -m venv paper-sketch/.venv \
 && paper-sketch/.venv/bin/python -m pip install --no-cache-dir "docling==2.148.0"
# Docling models download on first parse (a few hundred MB) into the HF cache;
# mount a volume on /root/.cache/huggingface to keep them across containers.
ENV PS_NO_DISCOVER=1 PS_HOST=0.0.0.0
EXPOSE 8000
CMD ["node", "paper-sketch/serve.mjs", "8000"]
