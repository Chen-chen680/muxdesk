FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends tmux git procps curl && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY ai_panel ./ai_panel
COPY scripts ./scripts
COPY bin ./bin
COPY pyproject.toml config.example.json README.md README.zh-CN.md LICENSE ./

RUN chmod +x bin/ai-panel bin/muxdesk
ENV AI_PANEL_HOME=/data
VOLUME ["/data"]
EXPOSE 8455

CMD ["python3", "-m", "ai_panel", "_daemon"]
