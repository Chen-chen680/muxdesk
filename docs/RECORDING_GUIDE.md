# Demo GIF & Screenshot Guide

Before promoting MuxDesk on GitHub / HN / Reddit, drop a clean 10-second demo GIF at `docs/assets/demo.gif` and uncomment the image line near the top of `README.md` and `README.zh-CN.md`.

## Checklist (no private data!)

1. Start a fresh demo `tmux` session inside a public sample repo (never record internal hostnames, paths, tokens, or business sessions).
2. Recommended flow to record (1280×720 or 2× Retina, ~10s total):
   - Open MuxDesk Web UI (switch between **Graphite**, **Tokyo Night**, and **Paper** themes).
   - Click a session to show the reading-first Markdown chat with LaTeX math and syntax highlighting.
   - Click the model pill to show inline `agy` / `claude` / `codex` model + effort switching.
   - Show the **Usage** modal with weekly quota bar.
   - Show the responsive mobile view (`390×844` DevTools device frame) approving a prompt or clicking an `Ask · Question` option.
3. Convert screen recording to a lightweight GIF (<5 MB):
   ```bash
   ffmpeg -i demo.mp4 -vf "fps=12,scale=1100:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse" docs/assets/demo.gif
   ```
