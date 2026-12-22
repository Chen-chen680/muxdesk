"""Self-contained offline HTML/CSS/JS templates for the ai-panel Web console."""

LOGIN_HTML = r"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>ai-panel · 登录</title>
<style>
  :root {
    --bg: #111113;
    --panel: #18181b;
    --border: rgba(255, 255, 255, 0.085);
    --text: #ececef;
    --muted: #8b8b93;
    --accent: #e4e4e7;
    --danger: #f87171;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    background: radial-gradient(circle at 50% 0%, #1c1c21 0%, var(--bg) 55%);
    color: var(--text); min-height: 100vh; display: flex;
    align-items: center; justify-content: center; padding: 20px;
    -webkit-font-smoothing: antialiased;
  }
  .card {
    width: 100%; max-width: 372px; background: var(--panel);
    border: 1px solid var(--border); border-radius: 16px; padding: 34px 28px 28px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, .48);
  }
  .brand { display: flex; align-items: center; gap: 11px; margin-bottom: 8px; }
  .logo {
    width: 32px; height: 32px; border-radius: 9px;
    background: #f4f4f5; color: #111113;
    display: flex; align-items: center; justify-content: center;
    font-weight: 800; font-size: 13px; letter-spacing: -.4px;
  }
  h1 { font-size: 19px; font-weight: 600; letter-spacing: -.3px; }
  .sub { font-size: 13px; color: var(--muted); margin-bottom: 24px; line-height: 1.5; }
  label { display: block; font-size: 12px; font-weight: 500; color: var(--muted); margin-bottom: 6px; }
  input {
    width: 100%; background: #111113; border: 1px solid var(--border); color: var(--text);
    border-radius: 9px; padding: 10px 12px; font-size: 14px; margin-bottom: 14px; outline: none;
    transition: border-color .15s, box-shadow .15s;
  }
  input:focus { border-color: rgba(255, 255, 255, .28); box-shadow: 0 0 0 3px rgba(255, 255, 255, .06); }
  button {
    width: 100%; background: #f4f4f5; color: #111113; font-weight: 600; font-size: 13.5px;
    border: none; border-radius: 9px; padding: 11px; cursor: pointer; margin-top: 4px;
    transition: opacity .15s, transform .1s;
  }
  button:hover { opacity: .92; }
  button:active { transform: translateY(1px); }
  button:disabled { opacity: .55; cursor: wait; }
  .err { margin-top: 12px; font-size: 12.5px; color: var(--danger); min-height: 18px; text-align: center; }
</style>
</head>
<body>
  <form class="card" id="loginForm">
    <div class="brand">
      <div class="logo">AI</div>
      <h1>ai-panel</h1>
    </div>
    <p class="sub">多机 tmux AI 会话统一控制台</p>
    <label for="username">账号</label>
    <input id="username" name="username" autocomplete="username" autofocus required placeholder="username">
    <label for="password">密码</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required placeholder="输入访问密码">
    <button type="submit" id="submitBtn">登 录</button>
    <div class="err" id="errBox"></div>
  </form>
<script>
document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('submitBtn');
  const err = document.getElementById('errBox');
  btn.disabled = true; err.textContent = '';
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ username: document.getElementById('username').value.trim(), password: document.getElementById('password').value })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) { err.textContent = data.error || '登录失败'; btn.disabled = false; return; }
    window.location.href = '/';
  } catch (ex) { err.textContent = '网络请求失败'; btn.disabled = false; }
});
</script>
</body>
</html>
"""

APP_HTML = r"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>ai-panel · 多机 AI 会话控制台</title>
<style>
  /* Calm, timeless themes: graphite (default) | paper | slate */
  :root, [data-theme="graphite"] {
    --bg: #111113;
    --panel: #161619;
    --panel2: #121215;
    --viewer-bg: #131316;
    --term-bg: #0f0f12;
    --card-bg: transparent;
    --card-hover: rgba(255, 255, 255, 0.04);
    --card-active: rgba(255, 255, 255, 0.08);
    --msg-ai: #18181b;
    --msg-user: #202025;
    --code-bg: #0d0d10;
    --code-hdr: #17171b;
    --border: rgba(255, 255, 255, 0.075);
    --border-strong: rgba(255, 255, 255, 0.14);
    --text: #ececef;
    --text-soft: #d4d4d8;
    --heading: #fafafa;
    --muted: #9898a2;
    --accent: #7aa2f7;
    --accent-soft: rgba(122, 162, 247, 0.12);
    --btn-bg: rgba(255, 255, 255, 0.045);
    --btn-hover: rgba(255, 255, 255, 0.09);
    --btn-pri-bg: #f4f4f5;
    --btn-pri-fg: #111113;
    --run: #5eead4;
    --wait: #fbbf24;
    --done: #4ade80;
    --err: #f87171;
    --idle: #71717a;
    --logo-bg: #f4f4f5;
    --logo-fg: #111113;
    --shadow: 0 16px 40px rgba(0, 0, 0, 0.42);
    --scroll-thumb: rgba(255, 255, 255, 0.14);
    --link-underline: rgba(122, 162, 247, 0.4);
  }
  [data-theme="paper"] {
    --bg: #f7f6f2;
    --panel: #fdfcf9;
    --panel2: #f4f2ec;
    --viewer-bg: #f9f8f4;
    --term-bg: #18181b;
    --card-bg: transparent;
    --card-hover: rgba(28, 25, 23, 0.045);
    --card-active: #ece9e0;
    --msg-ai: #ffffff;
    --msg-user: #f1efe8;
    --code-bg: #18181b;
    --code-hdr: #242429;
    --border: rgba(28, 25, 23, 0.09);
    --border-strong: rgba(28, 25, 23, 0.16);
    --text: #1c1917;
    --text-soft: #292524;
    --heading: #0c0a09;
    --muted: #66605b;
    --accent: #4f46e5;
    --accent-soft: rgba(79, 70, 229, 0.08);
    --btn-bg: rgba(28, 25, 23, 0.04);
    --btn-hover: rgba(28, 25, 23, 0.085);
    --btn-pri-bg: #1c1917;
    --btn-pri-fg: #fafaf9;
    --run: #0d9488;
    --wait: #d97706;
    --done: #16a34a;
    --err: #dc2626;
    --idle: #a8a29e;
    --logo-bg: #1c1917;
    --logo-fg: #fafaf9;
    --shadow: 0 12px 32px rgba(28, 25, 23, 0.09);
    --scroll-thumb: rgba(28, 25, 23, 0.16);
    --link-underline: rgba(79, 70, 229, 0.35);
  }
  [data-theme="slate"] {
    --bg: #0f141c;
    --panel: #141a24;
    --panel2: #10161f;
    --viewer-bg: #111721;
    --term-bg: #0d121a;
    --card-bg: transparent;
    --card-hover: rgba(148, 163, 184, 0.06);
    --card-active: rgba(148, 163, 184, 0.12);
    --msg-ai: #161d28;
    --msg-user: #1c2533;
    --code-bg: #0c1119;
    --code-hdr: #141c28;
    --border: rgba(148, 163, 184, 0.10);
    --border-strong: rgba(148, 163, 184, 0.18);
    --text: #e2e8f0;
    --text-soft: #cbd5e1;
    --heading: #f8fafc;
    --muted: #7c8ca3;
    --accent: #7dd3fc;
    --accent-soft: rgba(125, 211, 252, 0.11);
    --btn-bg: rgba(148, 163, 184, 0.06);
    --btn-hover: rgba(148, 163, 184, 0.12);
    --btn-pri-bg: #e2e8f0;
    --btn-pri-fg: #0f172a;
    --run: #5eead4;
    --wait: #fbbf24;
    --done: #4ade80;
    --err: #f87171;
    --idle: #64748b;
    --logo-bg: #e2e8f0;
    --logo-fg: #0f172a;
    --shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
    --scroll-thumb: rgba(148, 163, 184, 0.20);
    --link-underline: rgba(125, 211, 252, 0.35);
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }
  ::selection { background: var(--accent-soft); color: var(--heading); }
  *::-webkit-scrollbar { width: 6px; height: 6px; }
  *::-webkit-scrollbar-track { background: transparent; }
  *::-webkit-scrollbar-thumb { background: var(--scroll-thumb); border-radius: 999px; }
  *::-webkit-scrollbar-thumb:hover { background: var(--muted); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  input, textarea, select { caret-color: var(--accent); }
  button:disabled, .btn:disabled { opacity: 0.45; cursor: not-allowed; pointer-events: none; }

  @keyframes pulseDot {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.42; }
  }
  @keyframes modalIn {
    from { opacity: 0; transform: translateY(4px) scale(0.985); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }
  @keyframes shimmer {
    0% { background-position: -200% 0; }
    100% { background-position: 200% 0; }
  }
  .skel {
    height: 14px; border-radius: 6px; margin-bottom: 10px;
    background: linear-gradient(90deg, var(--panel2) 25%, var(--card-hover) 50%, var(--panel2) 75%);
    background-size: 200% 100%; animation: shimmer 1.4s ease-in-out infinite;
  }

  body {
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    background: var(--bg); color: var(--text);
    height: 100vh; display: flex; flex-direction: column; overflow: hidden;
    -webkit-font-smoothing: antialiased; font-size: 13px;
  }
  .ico { width: 14px; height: 14px; flex-shrink: 0; stroke: currentColor; fill: none; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }

  /* Clean unified header (48px) */
  header {
    height: 48px; background: var(--panel); border-bottom: 1px solid var(--border);
    padding: 0 16px; display: flex; align-items: center; justify-content: space-between;
    gap: 12px; flex-shrink: 0; z-index: 10;
  }
  .h-left, .h-right { display: flex; align-items: center; gap: 6px; }
  .logo {
    width: 24px; height: 24px; border-radius: 7px;
    background: var(--logo-bg); color: var(--logo-fg);
    display: flex; align-items: center; justify-content: center;
    font-weight: 800; font-size: 11px; letter-spacing: -.4px;
  }
  .brand-title { font-weight: 600; font-size: 14px; letter-spacing: -.25px; margin-right: 6px; }
  .stat-strip {
    display: inline-flex; align-items: center; gap: 10px;
    padding: 0 10px; height: 28px; border-radius: 999px;
    border: 1px solid var(--border); background: var(--panel2);
    font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums;
  }
  .stat-item { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; padding: 2px 4px; border-radius: 5px; transition: background .12s, color .12s; }
  .stat-item:hover { background: var(--card-hover); color: var(--text); }
  .stat-item b { color: var(--text); font-weight: 600; }
  .dot { width: 6.5px; height: 6.5px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
  .dot.waiting_input { background: var(--wait); animation: pulseDot 1.8s ease-in-out infinite; }
  .dot.running { background: var(--run); animation: pulseDot 1.8s ease-in-out infinite; }
  .dot.done { background: var(--done); }
  .dot.error { background: var(--err); }
  .dot.idle, .dot.shell, .dot.exited { background: var(--idle); }
  .dot.online { background: var(--done); }
  .dot.offline { background: var(--err); }

  button, select, input, textarea { font-family: inherit; }

  /* Disciplined, uniform button system (all 30px height, calm neutral surfaces) */
  .btn {
    height: 30px; background: var(--btn-bg); border: 1px solid var(--border); color: var(--text-soft);
    border-radius: 7px; padding: 0 10px; font-size: 12px; font-weight: 500; cursor: pointer;
    white-space: nowrap; display: inline-flex; align-items: center; gap: 5px;
    transition: background .14s, border-color .14s, color .14s;
  }
  .btn:hover { background: var(--btn-hover); border-color: var(--border-strong); color: var(--heading); }
  .btn-sm { height: 26px; padding: 0 8px; font-size: 11.5px; border-radius: 6px; }
  .btn-primary {
    background: var(--btn-pri-bg); color: var(--btn-pri-fg);
    border-color: transparent; font-weight: 600;
  }
  .btn-primary:hover { background: var(--btn-pri-bg); color: var(--btn-pri-fg); opacity: .88; border-color: transparent; }
  .btn-warn { color: var(--wait); }
  .btn-warn:hover { border-color: var(--wait); color: var(--wait); }
  .btn-danger { color: var(--err); }
  .btn-danger:hover { border-color: var(--err); color: var(--err); }
  .btn-ok { color: var(--done); }
  .btn-ok:hover { border-color: var(--done); color: var(--done); }
  .btn-active { border-color: var(--border-strong); background: var(--card-active); color: var(--heading); }
  .btn-ghost { background: transparent; border-color: transparent; color: var(--muted); }
  .btn-ghost:hover { background: var(--card-hover); border-color: transparent; color: var(--text); }
  .unread-badge {
    background: var(--err); color: #fff; font-size: 10px; font-weight: 700;
    padding: 0 5px; border-radius: 999px; line-height: 15px; min-width: 15px; text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .h-sep { width: 1px; height: 18px; background: var(--border); margin: 0 2px; }

  /* Main split layout */
  main { flex: 1; display: grid; grid-template-columns: 280px 1fr; min-height: 0; }
  aside {
    background: var(--panel); border-right: 1px solid var(--border);
    display: flex; flex-direction: column; min-height: 0;
  }
  .aside-tools {
    padding: 12px 12px 10px; border-bottom: 1px solid var(--border);
    display: flex; flex-direction: column; gap: 8px;
  }
  .row { display: flex; gap: 6px; align-items: center; }
  .input {
    width: 100%; height: 30px; background: var(--panel2); border: 1px solid var(--border); color: var(--text);
    border-radius: 7px; padding: 0 9px; font-size: 12.5px; outline: none;
    transition: border-color .14s;
  }
  .input:focus { border-color: var(--border-strong); }
  select.input { cursor: pointer; }
  .list { flex: 1 1 auto; min-height: 120px; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 2px; }
  .aside-prompts {
    border-top: 1px solid var(--border); background: var(--panel);
    display: flex; flex-direction: column; flex: 0 0 auto;
    max-height: 40%; min-height: 0;
  }
  .aside-prompts.collapsed { max-height: none; }
  .aside-prompts.collapsed .aside-prompts-list { display: none; }
  .aside-prompts-hdr {
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    padding: 8px 12px; font-size: 11.5px; font-weight: 600; color: var(--muted);
    cursor: pointer; user-select: none; flex: 0 0 auto;
    transition: color .12s, background .12s;
  }
  .aside-prompts-hdr:hover { color: var(--text); background: var(--card-hover); }
  .aside-prompts-hdr .p-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .aside-prompts-cnt {
    font-size: 10.5px; font-weight: 600; padding: 0 6px; border-radius: 999px;
    background: var(--btn-bg); border: 1px solid var(--border); color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .aside-prompts-chev { font-size: 10px; opacity: .75; }
  .aside-prompts-list {
    flex: 1 1 auto; overflow-y: auto; padding: 0 8px 8px;
    display: flex; flex-direction: column; gap: 2px; min-height: 0;
  }
  .prompt-item {
    display: flex; align-items: flex-start; gap: 7px;
    padding: 6px 8px; border-radius: 7px; border: 1px solid transparent;
    cursor: pointer; font-size: 12px; line-height: 1.4; color: var(--text-soft);
    transition: background .12s, border-color .12s, color .12s;
    text-align: left; width: 100%; background: transparent;
  }
  .prompt-item:hover { background: var(--card-hover); color: var(--heading); }
  .prompt-item.active {
    background: var(--card-active); border-color: var(--border-strong); color: var(--heading);
  }
  .prompt-idx {
    font-size: 10px; font-weight: 600; color: var(--muted); flex-shrink: 0;
    font-variant-numeric: tabular-nums; padding-top: 2px; min-width: 18px;
  }
  .prompt-item.active .prompt-idx { color: var(--accent); }
  .prompt-body { flex: 1; min-width: 0; }
  .prompt-text {
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
    overflow: hidden; word-break: break-word;
  }
  .prompt-time { font-size: 10px; color: var(--muted); margin-top: 1px; font-variant-numeric: tabular-nums; }
  .aside-prompts-empty {
    padding: 6px 10px 10px; font-size: 11.5px; color: var(--muted); text-align: center;
  }
  .card {
    border: 1px solid transparent; background: var(--card-bg); border-radius: 8px;
    padding: 9px 10px; cursor: pointer; transition: background .12s;
  }
  .card:hover { background: var(--card-hover); }
  .card.active { background: var(--card-active); border-color: var(--border); }
  .card-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 3px; }
  .sess-name { font-weight: 500; font-size: 13px; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card.active .sess-name { color: var(--heading); font-weight: 600; }
  .badge {
    font-size: 11px; padding: 1px 6px; border-radius: 5px; font-weight: 500;
    display: inline-flex; align-items: center; gap: 4.5px; flex-shrink: 0; color: var(--muted);
  }
  .badge.waiting_input { color: var(--wait); }
  .badge.running { color: var(--run); }
  .badge.done { color: var(--done); }
  .badge.error { color: var(--err); }
  .card-meta { font-size: 11px; color: var(--muted); display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-variant-numeric: tabular-nums; }
  .card-title { font-size: 11.5px; color: var(--muted); margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: .88; }
  .tool-tag, .node-tag { border-radius: 4px; padding: 1px 5px; font-size: 10px; font-weight: 600; letter-spacing: .03em; background: var(--btn-bg); color: var(--muted); border: 1px solid var(--border); }
  .tool-tag { text-transform: uppercase; }
  .tool-tag[data-tool="claude"], .tool-tag[data-tool="codex"], .tool-tag[data-tool="agy"], .tool-tag[data-tool="agent"] {
    color: var(--cli-accent); background: var(--cli-accent-soft); border-color: transparent;
  }
  .node-tag.remote { color: var(--accent); border-color: var(--accent-soft); background: var(--accent-soft); }

  /* Right workspace */
  section.detail { display: flex; flex-direction: column; min-height: 0; min-width: 0; position: relative; }
  .ws-bar {
    background: var(--panel); border-bottom: 1px solid var(--border); padding: 0 18px; height: 50px;
    display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0;
  }
  .ws-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .ws-title { font-size: 14.5px; font-weight: 600; letter-spacing: -.2px; color: var(--heading); white-space: nowrap; }
  .ws-meta { font-size: 11.5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 300px; }
  .ws-right { display: flex; align-items: center; gap: 5px; }

  .tabs {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 0 18px; border-bottom: 1px solid var(--border); background: var(--panel);
    flex-wrap: wrap; flex-shrink: 0;
  }
  .tab-group { display: flex; gap: 4px; align-items: center; }
  .tab {
    padding: 9px 10px; font-size: 12.5px; font-weight: 500; color: var(--muted); cursor: pointer;
    border-bottom: 1.5px solid transparent; transition: color .14s, border-color .14s; white-space: nowrap;
  }
  .tab:hover { color: var(--text); }
  .tab.active { color: var(--heading); border-bottom-color: var(--heading); font-weight: 600; }
  .subwin-tabs { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; padding: 4px 0; }
  .sw-tab {
    font-size: 11px; padding: 2px 8px; border-radius: 5px; border: 1px solid var(--border);
    background: transparent; color: var(--muted); cursor: pointer;
    display: inline-flex; align-items: center; gap: 4px;
  }
  .sw-tab.active { border-color: var(--border-strong); background: var(--card-active); color: var(--heading); font-weight: 500; }

  /* Reading viewport */
  .viewer-wrap { flex: 1 1 auto; position: relative; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
  .viewer {
    flex: 1; overflow-y: auto; overflow-x: auto; min-height: 0;
    background: var(--viewer-bg); padding: 24px 28px 40px;
    overflow-anchor: none; overscroll-behavior: contain; scroll-behavior: auto;
  }
  .viewer.term-mode { padding: 12px 16px 20px; background: var(--term-bg); }

  pre.term {
    font-family: "JetBrains Mono", "Sarasa Mono SC", "Fira Code", "Noto Sans Mono CJK SC", "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
    font-size: 12.5px; line-height: 1.5; color: #e4e4e7; background: var(--term-bg);
    white-space: pre; tab-size: 8; margin: 0; font-variant-ligatures: none;
  }
  pre.term.wrap { white-space: pre-wrap; word-break: break-word; }
  .term-link { cursor: pointer; text-decoration: underline; text-decoration-style: dotted; border-radius: 3px; padding: 0 4px; }
  .term-link:hover { filter: brightness(1.25); background: rgba(255,255,255,.12); }

  .jump-bottom {
    position: absolute; right: 26px; bottom: 18px; z-index: 15;
    background: var(--panel); border: 1px solid var(--border-strong); color: var(--text);
    border-radius: 999px; height: 32px; padding: 0 14px; font-size: 12px; font-weight: 500;
    cursor: pointer; box-shadow: var(--shadow);
    display: none; align-items: center; gap: 6px;
  }
  .jump-bottom.show { display: inline-flex; }
  .jump-bottom:hover { border-color: var(--muted); color: var(--heading); }

  /* Native, quiet, borderless editorial chat stream */
  .chat-stream { max-width: 740px; margin: 0 auto; display: flex; flex-direction: column; gap: 24px; padding-bottom: 12px; }
  .chat-meta-bar {
    display: flex; justify-content: space-between; align-items: center; gap: 10px;
    font-size: 11.5px; color: var(--muted); padding: 0 2px 10px;
    border-bottom: 1px solid var(--border); opacity: .88;
  }
  .meta-line { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; font-variant-numeric: tabular-nums; }
  .meta-sep { opacity: .4; }
  .meta-link {
    background: none; border: none; color: var(--muted); font-size: 11.5px;
    cursor: pointer; padding: 2px 6px; border-radius: 5px; white-space: nowrap;
  }
  .meta-link:hover { color: var(--heading); background: var(--card-hover); }

  .msg-card {
    padding: 0 2px; background: transparent; border: none; position: relative;
  }
  .msg-card.user {
    background: var(--msg-user); border: none;
    align-self: flex-end; max-width: 78%; padding: 9px 15px; border-radius: 16px;
    scroll-margin-top: 18px;
  }
  @keyframes jumpFlash {
    0% { box-shadow: 0 0 0 2px var(--accent), 0 0 0 6px var(--accent-soft); }
    100% { box-shadow: 0 0 0 0 transparent; }
  }
  .msg-card.user.jump-flash { animation: jumpFlash 1.5s ease-out; }
  .msg-card.user .md-view { font-size: 14px; line-height: 1.6; color: var(--heading); }
  .msg-foot {
    display: flex; align-items: center; gap: 8px; margin-top: 6px;
    font-size: 11px; color: var(--muted); opacity: 0; transition: opacity .15s;
    font-variant-numeric: tabular-nums;
  }
  .msg-card.user .msg-foot { justify-content: flex-end; margin-top: 3px; margin-bottom: -4px; }
  .msg-card:hover .msg-foot, .msg-card:focus-within .msg-foot { opacity: .9; }
  .msg-copy {
    background: transparent; border: none; color: var(--muted);
    font-size: 11px; padding: 1px 5px; border-radius: 4px; cursor: pointer;
  }
  .msg-copy:hover { color: var(--heading); background: var(--card-hover); }

  /* Ultra-light inline tool step disclosure (no outer box noise) */
  details.tool-fold { margin-bottom: 8px; font-size: 12px; background: transparent; border: none; }
  details.tool-fold summary {
    padding: 2px 0; cursor: pointer; color: var(--muted); user-select: none;
    list-style: none; display: inline-flex; align-items: center; gap: 5px;
    font-size: 12px; transition: color .12s;
  }
  details.tool-fold summary::-webkit-details-marker { display: none; }
  details.tool-fold summary::before { content: '▸'; font-size: 10px; opacity: .75; transition: transform .14s; display: inline-block; }
  details.tool-fold[open] summary::before { transform: rotate(90deg); }
  details.tool-fold summary:hover { color: var(--heading); }
  details.tool-fold .tool-list {
    margin: 5px 0 4px 4px; padding: 2px 0 2px 12px; border-left: 1.5px solid var(--border-strong);
    font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; color: var(--muted);
    display: flex; flex-direction: column; gap: 3px;
  }
  details.tool-fold .tool-list > div {
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%;
  }
  .user-fold-btn { margin-top: 4px; font-size: 11.5px; color: var(--muted); background: none; border: none; cursor: pointer; padding: 0; text-decoration: underline; text-underline-offset: 2px; }
  .user-fold-btn:hover { color: var(--heading); }

  /* Calm inline live activity line */
  .activity-line { padding: 2px 2px 4px; }
  .activity-summary {
    display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--muted);
    cursor: pointer; user-select: none; list-style: none; min-width: 0;
  }
  .activity-summary::-webkit-details-marker { display: none; }
  .activity-summary:hover { color: var(--text); }
  .activity-cur {
    flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; opacity: .82;
  }
  .activity-elapsed { font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; opacity: .75; }
  .activity-line .tool-list {
    margin: 6px 0 2px 10px; padding: 2px 0 2px 12px; border-left: 1.5px solid var(--border-strong);
    font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; color: var(--muted);
    display: flex; flex-direction: column; gap: 3px;
  }
  .activity-line .tool-list > div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .activity-thinking {
    margin: 5px 0 0 14px; font-size: 12px; color: var(--muted); font-style: italic;
    line-height: 1.5; opacity: .88; overflow: hidden; display: -webkit-box;
    -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  }
  .activity-preview {
    margin: 6px 0 0 14px; padding: 5px 10px; border-left: 1.5px solid var(--cli-accent);
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px; line-height: 1.5; color: var(--text-soft); opacity: .78;
    display: flex; flex-direction: column; gap: 2px;
  }
  .activity-preview > div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .msg-card.optimistic { opacity: .82; }
  .msg-opt-tag { font-size: 10.5px; color: var(--muted); text-align: right; margin-top: 2px; }

  .queue-inline-card {
    background: var(--msg-user); border: 1px dashed var(--border-strong); border-radius: 14px;
    padding: 9px 14px; align-self: flex-end; max-width: 78%; min-width: 200px;
    display: flex; flex-direction: column; gap: 4px;
  }
  .queue-inline-head {
    display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 11px; color: var(--muted);
  }
  .queue-inline-act { background: none; border: none; color: var(--muted); font-size: 11px; cursor: pointer; padding: 0 3px; }
  .queue-inline-act:hover { color: var(--heading); text-decoration: underline; }
  .queue-inline-act.danger:hover { color: var(--err); }
  .queue-inline-text { font-size: 13.5px; line-height: 1.55; color: var(--text-soft); white-space: pre-wrap; word-break: break-word; }
  .queue-toolbar {
    display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;
    padding-bottom: 10px; margin-bottom: 10px; border-bottom: 1px solid var(--border);
  }
  .q-status {
    font-size: 10.5px; font-weight: 600; padding: 1px 6px; border-radius: 5px;
    border: 1px solid var(--border); background: var(--panel2); color: var(--muted);
  }
  .q-status.pending { color: var(--wait); border-color: var(--wait); }
  .q-status.sent { color: var(--done); }
  .q-status.failed { color: var(--err); }
  .q-status.cancelled { color: var(--muted); }
  .composer-q-pill {
    font-size: 11px; padding: 2px 8px; border-radius: 999px; cursor: pointer;
    border: 1px solid var(--border-strong); background: var(--panel2); color: var(--wait);
    font-variant-numeric: tabular-nums;
  }
  .composer-q-pill:hover { background: var(--card-hover); color: var(--heading); }
  .model-row {
    border: 1px solid var(--border); background: var(--panel2); border-radius: 9px;
    padding: 9px 12px; margin-bottom: 6px; display: flex; justify-content: space-between;
    align-items: center; gap: 10px; cursor: pointer; transition: background .12s, border-color .12s;
  }
  .model-row:hover { background: var(--card-hover); border-color: var(--border-strong); }
  .model-row.active { border-color: var(--accent); background: var(--accent-soft); }
  .model-name { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; color: var(--heading); font-weight: 600; }
  .model-desc { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
  .stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin-bottom: 12px; }
  .stat-box { border: 1px solid var(--border); background: var(--panel2); border-radius: 9px; padding: 10px 12px; }
  .stat-box .k { font-size: 11px; color: var(--muted); margin-bottom: 4px; }
  .stat-box .v { font-size: 14px; font-weight: 600; color: var(--heading); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; word-break: break-all; }
  .ctx-bar { height: 6px; border-radius: 999px; background: var(--border); overflow: hidden; margin-top: 6px; }
  .ctx-bar > div { height: 100%; background: var(--accent); border-radius: 999px; transition: width .2s; }
  .effort-sec { border: 1px solid var(--border); background: var(--panel2); border-radius: 9px; padding: 10px 12px; margin-bottom: 10px; }
  .effort-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 7px; font-size: 12px; color: var(--muted); flex-wrap: wrap; }
  .effort-pills { display: flex; flex-wrap: wrap; gap: 6px; }
  .effort-pill {
    height: 28px; padding: 0 11px; border-radius: 7px; border: 1px solid var(--border);
    background: var(--msg-ai); color: var(--text-soft); font-size: 12px; font-family: ui-monospace, monospace;
    cursor: pointer; transition: background .12s, border-color .12s, color .12s;
  }
  .effort-pill:hover { background: var(--card-hover); border-color: var(--border-strong); color: var(--heading); }
  .effort-pill.active { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); font-weight: 600; }

  /* Native editorial Markdown typography + per-CLI authentic color identities */
  :root, [data-tool="agy"], [data-tool=""] {
    --cli-accent: #7aa2f7;
    --cli-accent-soft: rgba(122, 162, 247, 0.12);
    --cli-code: #89ddff;
    --cli-heading: #e8efff;
    --cli-strong: #f8fafc;
    --cli-bullet: #7aa2f7;
    --cli-ok: #4ade80;
    --cli-err: #f87171;
    --cli-warn: #fbbf24;
  }
  [data-tool="claude"] {
    --cli-accent: #d97757;
    --cli-accent-soft: rgba(217, 119, 87, 0.13);
    --cli-code: #e6a98a;
    --cli-heading: #f5dfd5;
    --cli-strong: #faf3ef;
    --cli-bullet: #d97757;
  }
  [data-tool="codex"] {
    --cli-accent: #4fd1c5;
    --cli-accent-soft: rgba(79, 209, 197, 0.12);
    --cli-code: #7dd3fc;
    --cli-heading: #d9f5f0;
    --cli-strong: #f0fdfa;
    --cli-bullet: #4fd1c5;
  }
  [data-tool="agent"] {
    --cli-accent: #a78bfa;
    --cli-accent-soft: rgba(167, 139, 250, 0.13);
    --cli-code: #c4b5fd;
    --cli-heading: #ede9fe;
    --cli-strong: #f5f3ff;
    --cli-bullet: #a78bfa;
  }
  [data-theme="paper"], [data-theme="paper"] [data-tool="agy"], [data-theme="paper"] [data-tool=""] {
    --cli-accent: #2f54eb;
    --cli-accent-soft: rgba(47, 84, 235, 0.08);
    --cli-code: #0b6b8a;
    --cli-heading: #1e293b;
    --cli-strong: #0f172a;
    --cli-bullet: #2f54eb;
    --cli-ok: #15803d;
    --cli-err: #dc2626;
    --cli-warn: #b45309;
  }
  [data-theme="paper"] [data-tool="claude"] {
    --cli-accent: #c25735;
    --cli-accent-soft: rgba(194, 87, 53, 0.085);
    --cli-code: #9a4424;
    --cli-heading: #3b2217;
    --cli-strong: #23130c;
    --cli-bullet: #c25735;
  }
  [data-theme="paper"] [data-tool="codex"] {
    --cli-accent: #0f766e;
    --cli-accent-soft: rgba(15, 118, 110, 0.08);
    --cli-code: #0369a1;
    --cli-heading: #134e4a;
    --cli-strong: #0a2926;
    --cli-bullet: #0f766e;
  }
  [data-theme="paper"] [data-tool="agent"] {
    --cli-accent: #6d28d9;
    --cli-accent-soft: rgba(109, 40, 217, 0.08);
    --cli-code: #5b21b6;
    --cli-heading: #2e1065;
    --cli-strong: #1e1033;
    --cli-bullet: #6d28d9;
  }

  .md-view { font-size: 14.5px; line-height: 1.72; color: var(--text-soft); word-wrap: break-word; letter-spacing: 0.005em; }
  .md-view > *:first-child { margin-top: 0 !important; }
  .md-view > *:last-child { margin-bottom: 0 !important; }
  .md-view h1 { font-size: 19px; font-weight: 650; color: var(--cli-heading); margin: 22px 0 8px; letter-spacing: -.02em; text-wrap: balance; }
  .md-view h2 { font-size: 16.5px; font-weight: 650; color: var(--cli-heading); margin: 18px 0 7px; letter-spacing: -.015em; text-wrap: balance; }
  .md-view h3 { font-size: 14.5px; font-weight: 650; color: var(--cli-heading); margin: 14px 0 5px; }
  .md-view h4 { font-size: 13.5px; font-weight: 600; color: var(--text); margin: 11px 0 4px; }
  .md-view p { margin: 8px 0; }
  .md-view ul, .md-view ol { margin: 6px 0 10px 20px; }
  .md-view ul ul, .md-view ol ul, .md-view ul ol, .md-view ol ol { margin: 3px 0 4px 18px; }
  .md-view li { margin: 4px 0; }
  .md-view li::marker { color: var(--cli-bullet); }
  .md-view li > p { margin: 2px 0; }
  .md-view strong { color: var(--cli-strong); font-weight: 600; }
  .md-view em { font-style: italic; }
  .md-view del { color: var(--muted); text-decoration: line-through; }
  .md-view a { color: var(--cli-accent); text-decoration: underline; text-decoration-color: var(--cli-accent-soft); text-underline-offset: 3px; }
  .md-view a:hover { text-decoration-color: var(--cli-accent); }
  .file-ref {
    display: inline-block; font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.86em; color: var(--cli-accent); background: var(--cli-accent-soft);
    padding: 0.5px 5px; border-radius: 4px; cursor: default;
  }
  .md-view hr { border: none; border-top: 1px solid var(--border); margin: 18px 0; }
  .md-view blockquote {
    border-left: 2px solid var(--cli-accent); background: transparent;
    padding: 2px 14px; margin: 10px 0; color: var(--muted);
  }
  .md-view code {
    background: var(--cli-accent-soft); border: none; color: var(--cli-code);
    padding: 1.5px 5px; border-radius: 4px;
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.87em;
  }
  .sg-ok { color: var(--cli-ok); font-weight: 600; }
  .sg-err { color: var(--cli-err); font-weight: 600; }
  .sg-warn { color: var(--cli-warn); font-weight: 600; }
  .chat-stream .activity-line .dot.running { background: var(--cli-accent); }
  .chat-stream details.tool-fold summary:hover { color: var(--cli-accent); }
  .code-block { margin: 12px 0; border: 1px solid var(--border); border-radius: 9px; overflow: hidden; background: var(--code-bg); }
  .code-hdr {
    display: flex; justify-content: space-between; align-items: center;
    padding: 4px 10px; background: var(--code-hdr); border-bottom: 1px solid rgba(255,255,255,.06);
    font-size: 10.5px; color: #94a3b8; font-family: ui-monospace, monospace;
  }
  .code-copy {
    background: transparent; border: none; color: #94a3b8;
    border-radius: 4px; padding: 1px 6px; font-size: 10.5px; cursor: pointer;
  }
  .code-copy:hover { background: rgba(255,255,255,.08); color: #fff; }
  .code-block pre {
    padding: 11px 14px; overflow-x: auto; margin: 0;
    font-family: "JetBrains Mono", "Sarasa Mono SC", ui-monospace, Menlo, Consolas, monospace;
    font-size: 12.5px; line-height: 1.55; color: #e4e4e7; white-space: pre;
  }
  /* Offline code syntax highlighting tokens (dark code surface across all themes) */
  .tok-kw { color: #c099ff; }
  .tok-str { color: #9ece6a; }
  .tok-cmt { color: #6e7681; font-style: italic; }
  .tok-num { color: #ff9e64; }
  .tok-fn { color: #7dcfff; }
  .tok-key { color: #73daca; }
  .tok-diff-add { display: inline-block; width: 100%; background: rgba(74,222,128,.12); color: #86efac; }
  .tok-diff-del { display: inline-block; width: 100%; background: rgba(248,113,113,.13); color: #fca5a5; }
  .tok-diff-hunk { display: inline-block; width: 100%; background: rgba(122,162,247,.10); color: #93c5fd; }
  .md-table-wrap { overflow-x: auto; margin: 12px 0; }
  .md-view table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .md-view th { color: var(--heading); font-weight: 600; text-align: left; padding: 7px 10px; border-bottom: 1px solid var(--border-strong); background: transparent; }
  .md-view td { padding: 7px 10px; border-bottom: 1px solid var(--border); color: var(--text-soft); vertical-align: top; }

  /* Clean canvas-native math typography */
  .math-inline, .math-block {
    font-family: "STIX Two Math", "Latin Modern Math", "Cambria Math", "DejaVu Serif", "Times New Roman", Georgia, serif;
    color: var(--heading);
  }
  .math-inline { font-size: 1.04em; padding: 0 2px; white-space: nowrap; }
  .math-block {
    display: flex; align-items: center; justify-content: center; flex-wrap: wrap;
    margin: 12px 0; padding: 10px 14px; background: transparent;
    border: none; overflow-x: auto; font-size: 17px; line-height: 1.65; gap: 2px;
  }
  .m-var { font-style: italic; }
  .m-rm, .m-text { font-style: normal; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; font-size: 0.9em; }
  .m-op { display: inline-flex; flex-direction: column; align-items: center; vertical-align: middle; line-height: 1.05; margin: 0 3px; }
  .m-op .m-op-main { font-size: 1.18em; font-style: normal; }
  .m-op .m-op-sub { font-size: 0.66em; margin-top: 1px; white-space: nowrap; }
  .m-op .m-op-sup { font-size: 0.66em; margin-bottom: 1px; white-space: nowrap; }
  .m-frac { display: inline-flex; flex-direction: column; align-items: center; vertical-align: middle; margin: 0 4px; line-height: 1.15; }
  .m-frac .m-num { padding: 0 4px 2px; border-bottom: 1.2px solid currentColor; font-size: 0.88em; }
  .m-frac .m-den { padding: 2px 4px 0; font-size: 0.88em; }
  .m-sqrt { display: inline-flex; align-items: stretch; vertical-align: middle; margin: 0 2px; }
  .m-sqrt-sym { font-size: 1.15em; line-height: 1; padding-right: 1px; }
  .m-sqrt-body { border-top: 1.2px solid currentColor; padding: 0 3px; }
  .m-delim { font-size: 1.15em; font-weight: 300; padding: 0 1px; opacity: .85; }
  .m-bar { display: inline-block; border-top: 1.2px solid currentColor; line-height: 1.02; }
  .m-bb { font-style: normal; font-weight: 600; }
  .m-sym { font-style: normal; padding: 0 2px; }
  .math-inline sub, .math-inline sup, .math-block sub, .math-block sup { font-size: 0.7em; line-height: 0; }

  .ip-card {
    display: none; flex: 0 0 auto; background: var(--panel);
    border-top: 1px solid var(--border-strong); padding: 10px 18px 11px;
    max-height: 38vh; overflow-y: auto; z-index: 11;
  }
  .ip-card.open { display: block; }
  .ip-inner { max-width: 780px; margin: 0 auto; }
  .ip-head {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    margin-bottom: 6px;
  }
  .ip-title {
    display: inline-flex; align-items: center; gap: 6px; font-size: 12px;
    font-weight: 600; color: var(--wait);
  }
  .ip-q { font-size: 13px; color: var(--heading); font-weight: 500; margin-bottom: 8px; line-height: 1.45; }
  .ip-opts { display: flex; flex-direction: column; gap: 5px; }
  .ip-opt {
    display: flex; align-items: flex-start; gap: 8px; width: 100%; text-align: left;
    padding: 7px 10px; border-radius: 8px; border: 1px solid var(--border);
    background: var(--panel2); color: var(--text-soft); font-size: 12.5px; line-height: 1.45;
    cursor: pointer; transition: background .12s, border-color .12s, color .12s;
  }
  .ip-opt:hover { background: var(--card-hover); border-color: var(--border-strong); color: var(--heading); }
  .ip-opt.focused { border-color: var(--accent); background: var(--accent-soft); color: var(--heading); }
  .ip-opt.checked { border-color: rgba(74, 222, 128, 0.45); color: var(--heading); }
  .ip-opt-mark {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px;
    flex-shrink: 0; color: var(--muted); min-width: 28px; padding-top: 1px;
  }
  .ip-opt.checked .ip-opt-mark { color: var(--done); font-weight: 700; }
  .ip-opt.focused .ip-opt-mark { color: var(--accent); }
  .ip-opt-text { flex: 1; min-width: 0; word-break: break-word; }
  .ip-actions {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    margin-top: 8px; flex-wrap: wrap;
  }
  .ip-hint { font-size: 11px; color: var(--muted); }
  .keypad-bar {
    display: none; gap: 4px; flex-wrap: wrap; align-items: center;
    padding: 7px 18px; background: var(--panel2); border-top: 1px solid var(--border); flex-shrink: 0;
  }
  .keypad-bar.open { display: flex; }
  .kbtn {
    height: 24px; background: var(--btn-bg); border: 1px solid var(--border); color: var(--text-soft);
    border-radius: 5px; padding: 0 8px; font-size: 11px; font-family: ui-monospace, monospace; cursor: pointer;
  }
  .kbtn:hover { background: var(--btn-hover); border-color: var(--border-strong); color: var(--heading); }
  .kbtn.tool { color: var(--accent); border-color: var(--accent-soft); background: var(--accent-soft); }

  /* Calm integrated composer */
  .composer {
    border-top: 1px solid var(--border); background: var(--panel);
    padding: 12px 18px; display: block;
    position: relative; z-index: 12; flex: 0 0 auto; width: 100%;
  }
  .composer-box {
    max-width: 780px; width: 100%; min-width: 0; margin: 0 auto;
    display: grid; grid-template-columns: minmax(0, 1fr); row-gap: 10px;
  }
  .composer-row { display: flex; gap: 8px; align-items: flex-end; min-width: 0; width: 100%; }
  .composer textarea {
    flex: 1; min-width: 0; min-height: 44px; max-height: 160px; height: 44px; resize: vertical;
    background: var(--panel2); border: 1px solid var(--border); color: var(--text);
    border-radius: 9px; padding: 10px 12px; font-size: 13.5px; outline: none; line-height: 1.45;
    transition: border-color .15s; display: block; margin: 0;
    -webkit-appearance: none; appearance: none;
  }
  .composer textarea:focus { border-color: var(--border-strong); }
  .composer-row .btn-primary { height: 44px; padding: 0 18px; flex: 0 0 auto; }
  .composer-bar {
    display: flex; justify-content: space-between; align-items: center; gap: 10px;
    flex-wrap: wrap; min-width: 0; width: 100%; position: relative;
  }
  .composer-bar-left { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
  .composer-bar-right { display: flex; align-items: center; gap: 10px; flex: 0 0 auto; }
  #quickCmds { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .chk { font-size: 11.5px; color: var(--muted); display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
  .chk input[type="checkbox"] { margin: 0; flex-shrink: 0; }
  .empty { height: 100%; display: flex; align-items: center; justify-content: center; color: var(--muted); font-size: 13.5px; }

  .ev-item {
    border: 1px solid var(--border); background: var(--msg-ai); border-radius: 9px;
    padding: 10px 13px; margin-bottom: 7px; font-size: 12.5px;
  }
  .ev-item .ev-top { display: flex; justify-content: space-between; color: var(--muted); margin-bottom: 4px; font-size: 11.5px; }
  .info-sec { margin-bottom: 16px; }
  .info-sec h4 { font-size: 12px; font-weight: 600; color: var(--muted); margin-bottom: 8px; letter-spacing: .02em; }
  .diff-file {
    font-family: ui-monospace, monospace; font-size: 12px; padding: 3px 9px;
    border-radius: 6px; border: 1px solid var(--border); background: var(--msg-ai);
    cursor: pointer; display: inline-flex; gap: 5px; align-items: center;
  }
  .diff-file:hover, .diff-file.active { border-color: var(--border-strong); background: var(--card-active); }
  .diff-code {
    font-family: "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace;
    font-size: 12px; line-height: 1.5; background: var(--code-bg); border: 1px solid var(--border);
    border-radius: 9px; padding: 8px 0; overflow-x: auto; white-space: pre; color: #e4e4e7;
  }
  .dl { padding: 0 12px; display: block; }
  .dl-add { background: rgba(74,222,128,.12); color: #86efac; }
  .dl-del { background: rgba(248,113,113,.13); color: #fca5a5; }
  .dl-hunk { background: rgba(122,162,247,.10); color: #93c5fd; }
  .dl-hdr { color: #fafafa; font-weight: 600; margin-top: 6px; }

  .ac-pop {
    position: absolute; bottom: 100%; left: 50%; transform: translateX(-50%); width: min(560px, calc(100% - 36px));
    max-height: 260px; overflow-y: auto; background: var(--panel);
    border: 1px solid var(--border-strong); border-radius: 10px;
    box-shadow: var(--shadow); display: none; z-index: 30; margin-bottom: 6px;
  }
  .ac-pop.open { display: block; animation: modalIn .12s ease; }
  .ac-item {
    padding: 8px 12px; border-bottom: 1px solid var(--border); cursor: pointer;
    display: flex; justify-content: space-between; gap: 10px; align-items: center; font-size: 12.5px;
  }
  .ac-item:hover { background: var(--card-hover); }
  .ac-cmd { color: var(--heading); font-family: ui-monospace, monospace; font-weight: 600; flex-shrink: 0; }
  .ac-desc { color: var(--muted); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .toast {
    position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
    background: var(--panel); border: 1px solid var(--border-strong);
    color: var(--text); padding: 8px 16px; border-radius: 999px; font-size: 12.5px;
    box-shadow: var(--shadow); opacity: 0; pointer-events: none; transition: opacity .16s; z-index: 99; max-width: 85vw;
  }
  .toast.show { opacity: 1; }
  .toast.err { border-color: var(--err); color: var(--err); }

  .modal-bg {
    position: fixed; inset: 0; background: rgba(0, 0, 0, 0.56);
    backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
    display: none; align-items: center; justify-content: center; z-index: 50; padding: 16px;
  }
  .modal-bg.open { display: flex; }
  .modal-bg.stacked { z-index: 65; background: rgba(0, 0, 0, 0.48); }
  .cwd-row { display: flex; gap: 6px; align-items: center; }
  .cwd-row .input { flex: 1; min-width: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .dir-bar { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-bottom: 10px; }
  .dir-crumbs {
    display: flex; align-items: center; gap: 2px; flex-wrap: wrap;
    padding: 6px 8px; border: 1px solid var(--border); border-radius: 8px;
    background: var(--panel2); margin-bottom: 10px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px;
  }
  .dir-crumb {
    background: transparent; border: none; color: var(--text-soft); cursor: pointer;
    padding: 2px 5px; border-radius: 5px; font-family: inherit; font-size: 11.5px;
  }
  .dir-crumb:hover { background: var(--card-hover); color: var(--heading); }
  .dir-crumb.active { color: var(--heading); font-weight: 600; background: var(--card-active); }
  .dir-crumb-sep { color: var(--muted); opacity: .6; }
  .dir-mkdir-row {
    display: none; gap: 6px; align-items: center; margin-bottom: 10px;
    padding: 8px; border: 1px dashed var(--border-strong); border-radius: 8px; background: var(--panel2);
  }
  .dir-mkdir-row.open { display: flex; }
  .dir-section-title {
    font-size: 11.5px; color: var(--muted); font-weight: 600; margin: 10px 0 6px;
    display: flex; justify-content: space-between; align-items: center;
  }
  .dir-grid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
    gap: 6px; max-height: 230px; overflow-y: auto; padding-right: 2px;
  }
  .dir-btn {
    height: 34px; width: 100%; background: var(--panel2); border: 1px solid var(--border);
    color: var(--text-soft); border-radius: 8px; padding: 0 10px; cursor: pointer;
    display: flex; align-items: center; gap: 7px; font-size: 12.5px; text-align: left;
    transition: background .12s, border-color .12s, color .12s;
  }
  .dir-btn:hover { background: var(--card-hover); border-color: var(--border-strong); color: var(--heading); }
  .dir-btn .dir-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dir-git {
    font-size: 9.5px; font-weight: 600; padding: 1px 4px; border-radius: 4px;
    border: 1px solid var(--border); color: var(--accent); background: var(--accent-soft); flex-shrink: 0;
  }
  .dir-files {
    display: flex; flex-wrap: wrap; gap: 5px; max-height: 110px; overflow-y: auto;
    padding: 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel2);
  }
  .dir-file-chip {
    display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px;
    border-radius: 5px; border: 1px solid var(--border); background: var(--msg-ai);
    font-size: 11px; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    max-width: 240px;
  }
  .dir-file-chip span.fn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dir-file-chip span.fs { opacity: .7; font-size: 10px; flex-shrink: 0; }
  .dir-foot {
    display: flex; justify-content: space-between; align-items: center; gap: 10px;
    margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); flex-wrap: wrap;
  }
  .dir-foot-path {
    flex: 1; min-width: 180px; font-size: 11.5px; color: var(--muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .modal {
    width: 100%; max-width: 460px; max-height: 86vh; overflow-y: auto;
    background: var(--panel); border: 1px solid var(--border-strong); border-radius: 14px;
    padding: 22px; box-shadow: var(--shadow); animation: modalIn .15s ease;
  }
  .modal.wide { max-width: 720px; }
  .modal h3 { font-size: 15px; font-weight: 600; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .modal label { display: block; font-size: 12px; color: var(--muted); margin: 10px 0 4px; }
  .modal-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
  .code-box {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 9px; padding: 11px 13px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px;
    color: #e4e4e7; white-space: pre-wrap; word-break: break-all; margin: 6px 0 10px;
  }
  .skill-row, .node-row {
    border: 1px solid var(--border); background: var(--panel2); border-radius: 9px;
    padding: 9px 12px; margin-bottom: 6px; display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 12.5px;
  }
  .skill-main { min-width: 0; flex: 1; }
  .skill-name { font-family: ui-monospace, monospace; font-size: 12.5px; color: var(--heading); font-weight: 600; }
  .skill-desc { font-size: 11.5px; color: var(--muted); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .inbox-card {
    border: 1px solid var(--border-strong); background: var(--panel2); border-radius: 10px;
    padding: 13px; margin-bottom: 10px;
  }
  .inbox-pre {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 8px;
    padding: 9px 11px; font-family: ui-monospace, monospace; font-size: 11.5px;
    max-height: 170px; overflow: auto; white-space: pre-wrap; margin: 8px 0; color: #e4e4e7;
  }

  .menu-wrap { position: relative; }
  .menu-pop {
    position: absolute; right: 0; top: 100%; margin-top: 5px; background: var(--panel);
    border: 1px solid var(--border-strong); border-radius: 10px; padding: 5px; min-width: 158px;
    box-shadow: var(--shadow); display: none; z-index: 40;
  }
  .menu-pop.open { display: block; animation: modalIn .12s ease; }
  .menu-pop button {
    width: 100%; text-align: left; background: none; border: none; color: var(--text-soft);
    padding: 7px 10px; font-size: 12.5px; border-radius: 6px; cursor: pointer; display: block;
  }
  .menu-pop button:hover { background: var(--card-hover); color: var(--heading); }
  .menu-pop button.danger { color: var(--err); }

  .mobile-back-btn { display: none; }
  @media (max-width: 860px) {
    html, body { height: 100%; height: 100dvh; overflow: hidden; }
    header { height: 46px; padding: 0 10px; gap: 6px; overflow: hidden; }
    .brand-title { display: none; }
    .stat-strip { padding: 0 7px; gap: 6px; height: 26px; font-size: 11px; }
    .stat-strip .stat-label { display: none; }
    header .btn { height: 28px; padding: 0 8px; font-size: 11.5px; gap: 4px; }
    header .btn .lbl-md { display: none; }
    .h-left, .h-right { gap: 4px; }

    /* Native master-detail navigation on phone */
    main { display: block; position: relative; overflow: hidden; }
    aside { width: 100%; height: 100%; border-right: none; }
    section.detail { display: none; width: 100%; height: 100%; min-height: 0; overflow: hidden; }
    body.mobile-detail aside { display: none; }
    body.mobile-detail section.detail { display: flex; }
    .mobile-back-btn { display: inline-flex; flex-shrink: 0; }

    .aside-tools { padding: 10px; gap: 7px; }
    .aside-tools .input { font-size: 15px; height: 36px; }
    .aside-tools .row select.input { font-size: 12.5px; height: 32px; }
    .list { padding: 8px 10px 14px; gap: 4px; }
    .aside-prompts { max-height: 38dvh; }
    .aside-prompts-hdr { padding: 10px 12px; font-size: 12px; }
    .prompt-item { padding: 8px 10px; font-size: 12.5px; }
    .card { padding: 12px; border: 1px solid var(--border); background: var(--panel2); }
    .sess-name { font-size: 14px; }
    .card-meta { font-size: 11.5px; }

    .ws-bar {
      height: auto; padding: 8px 10px; flex-direction: column;
      align-items: stretch; gap: 7px; flex: 0 0 auto;
    }
    .ws-left { gap: 6px; flex-wrap: nowrap; overflow: hidden; }
    .ws-title { font-size: 14px; overflow: hidden; text-overflow: ellipsis; }
    .ws-right {
      display: flex; flex-wrap: nowrap; overflow-x: auto; gap: 5px;
      -webkit-overflow-scrolling: touch; scrollbar-width: none; padding-bottom: 1px;
    }
    .ws-right::-webkit-scrollbar { display: none; }
    .ws-right .btn, .ws-right .btn-sm { height: 30px; padding: 0 10px; font-size: 12px; flex-shrink: 0; }

    .tabs {
      padding: 0 8px; flex-wrap: nowrap; overflow-x: auto; gap: 8px;
      flex: 0 0 auto; -webkit-overflow-scrolling: touch; scrollbar-width: none;
    }
    .tabs::-webkit-scrollbar { display: none; }
    .tabs .btn { height: 28px; padding: 0 8px !important; font-size: 11.5px !important; flex-shrink: 0; }
    .tabs select.input { height: 28px; padding: 0 6px !important; font-size: 11.5px !important; flex-shrink: 0; }
    .tab-group { flex-wrap: nowrap; flex-shrink: 0; gap: 2px; }
    .tab { padding: 9px 9px; font-size: 12.5px; flex-shrink: 0; }
    .subwin-tabs { flex-wrap: nowrap; flex-shrink: 0; }

    .viewer-wrap { flex: 1 1 auto; min-height: 0; overflow: hidden; }
    .viewer { padding: 14px 12px 24px; }
    .viewer.term-mode { padding: 8px 8px 16px; }
    .chat-stream { gap: 18px; max-width: 100%; }
    .md-view { font-size: 14px; line-height: 1.66; }
    .msg-card.user { max-width: 88%; padding: 8px 13px; }
    .msg-foot { opacity: .75; }
    .code-block pre { font-size: 11.5px; padding: 10px 11px; }
    .math-block { font-size: 14.5px; padding: 8px 8px; justify-content: flex-start; }
    .jump-bottom { right: 14px; bottom: 12px; height: 30px; padding: 0 12px; font-size: 11.5px; }

    .ip-card { padding: 9px 12px 10px; max-height: 40dvh; }
    .ip-opt { padding: 8px 10px; font-size: 12.5px; }
    .keypad-bar {
      padding: 6px 8px; flex: 0 0 auto; flex-wrap: nowrap;
      overflow-x: auto; -webkit-overflow-scrolling: touch;
    }
    .keypad-bar .row { flex-wrap: nowrap !important; }
    .kbtn { height: 30px; padding: 0 10px; font-size: 12px; flex-shrink: 0; }

    .composer {
      padding: 10px 12px calc(12px + env(safe-area-inset-bottom));
      display: block; flex: 0 0 auto; width: 100%;
      position: relative; z-index: 12; background: var(--panel);
    }
    .composer-box {
      display: grid; grid-template-columns: minmax(0, 1fr);
      row-gap: 10px; width: 100%; max-width: 100%; min-width: 0; margin: 0;
    }
    .composer-row {
      display: flex; align-items: flex-end; gap: 8px;
      width: 100%; min-width: 0; margin: 0;
    }
    .composer textarea {
      font-size: 16px; height: 46px; min-height: 46px; max-height: 120px;
      padding: 11px 12px; line-height: 1.38; resize: none; margin: 0;
      -webkit-appearance: none; appearance: none; display: block;
    }
    .composer-row .btn-primary {
      height: 46px; padding: 0 15px; font-size: 14px;
      flex: 0 0 auto; align-self: flex-end;
    }
    .composer-bar {
      display: flex; align-items: center; justify-content: flex-start;
      flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden;
      gap: 10px; height: auto; min-height: 44px;
      padding: 10px 0 2px; margin: 0; border-top: 1px solid var(--border);
      width: 100%; min-width: 0; max-width: 100%;
      -webkit-overflow-scrolling: touch; scrollbar-width: none;
    }
    .composer-bar::-webkit-scrollbar { display: none; }
    .composer-bar-left, .composer-bar-right {
      display: inline-flex; align-items: center; flex-wrap: nowrap;
      flex: 0 0 auto; gap: 8px;
    }
    .composer-bar-right {
      padding-left: 10px; border-left: 1px solid var(--border);
    }
    #quickCmds { display: none !important; }
    .composer-bar .btn-sm {
      height: 32px; padding: 0 11px; font-size: 12px;
      line-height: 1; flex: 0 0 auto;
    }
    #modelPickBtn {
      display: inline-block; max-width: 185px; line-height: 30px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      vertical-align: middle;
    }
    .composer-q-pill {
      height: 32px; padding: 0 10px; font-size: 12px;
      display: inline-flex; align-items: center; flex: 0 0 auto; white-space: nowrap;
    }
    .chk {
      white-space: nowrap; flex: 0 0 auto; height: 32px;
      font-size: 12px; gap: 5px; display: inline-flex; align-items: center;
    }
    .chk input[type="checkbox"] { width: 15px; height: 15px; margin: 0; }
    .ac-pop { left: 10px; right: 10px; transform: none; width: auto; }

    .modal-bg { padding: 8px; align-items: flex-end; }
    .modal, .modal.wide {
      max-width: 100% !important; width: 100%; max-height: 88vh; max-height: 88dvh;
      padding: 16px; border-radius: 14px 14px 10px 10px;
    }
    .modal .input, .modal textarea { font-size: 16px; }
    .dir-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); max-height: 36dvh; }
    .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .hide-sm { display: none !important; }
  }
</style>
</head>
<body>
<header>
  <div class="h-left">
    <div class="logo">AI</div>
    <span class="brand-title">ai-panel</span>
    <span class="stat-strip">
      <span class="stat-item" onclick="quickFilterStatus('waiting_input')" title="筛选等待审批"><span class="dot waiting_input"></span><span class="stat-label">待处理</span> <b id="cWait">0</b></span>
      <span class="stat-item" onclick="quickFilterStatus('running')" title="筛选运行中"><span class="dot running"></span><span class="stat-label">运行</span> <b id="cRun">0</b></span>
      <span class="stat-item hide-sm" onclick="quickFilterStatus('done')" title="筛选已完成"><span class="dot done"></span>完成 <b id="cDone">0</b></span>
      <span class="stat-item hide-sm" onclick="quickFilterStatus('error')" title="筛选异常"><span class="dot error"></span>异常 <b id="cErr">0</b></span>
    </span>
  </div>
  <div class="h-right">
    <button class="btn" onclick="openInboxModal()" title="待审批">
      <svg class="ico" viewBox="0 0 24 24"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>
      <span class="lbl-md">待审批</span> <span class="unread-badge" id="inboxBadge" style="display:none">0</span>
    </button>
    <button class="btn" onclick="openNotifModal()" title="通知">
      <svg class="ico" viewBox="0 0 24 24"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
      <span class="lbl-md">通知</span> <span class="unread-badge" id="notifBadge" style="display:none">0</span>
    </button>
    <button class="btn" onclick="openNodesModal()" title="节点">
      <svg class="ico" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><line x1="6" y1="7" x2="6.01" y2="7"/><line x1="6" y1="17" x2="6.01" y2="17"/></svg>
      <span class="lbl-md">节点</span> <span id="nodeCount" style="color:var(--muted)">1</span>
    </button>
    <button class="btn hide-sm" id="themeBtn" onclick="cycleTheme()" title="切换主题">石墨</button>
    <span class="h-sep hide-sm"></span>
    <button class="btn btn-primary" onclick="openNewModal()">
      <svg class="ico" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
      新建
    </button>
    <button class="btn btn-ghost hide-sm" onclick="logout()" title="退出登录" id="userLabel">退出</button>
  </div>
</header>

<main>
  <aside>
    <div class="aside-tools">
      <input class="input" id="searchInput" placeholder="搜索会话 / 标题 / 目录..." oninput="renderList()">
      <div class="row">
        <select class="input" id="nodeFilter" onchange="fetchPanes()" style="padding:4px 5px;font-size:11.5px"><option value="all">全部节点</option></select>
        <select class="input" id="statusFilter" onchange="renderList()" style="padding:4px 5px;font-size:11.5px">
          <option value="all">全部状态</option><option value="attention">需要关注</option><option value="running">运行中</option>
          <option value="waiting_input">等待审批</option><option value="done">已完成</option><option value="error">异常</option><option value="idle">空闲</option>
        </select>
        <select class="input" id="toolFilter" onchange="renderList()" style="padding:4px 5px;font-size:11.5px">
          <option value="all">工具</option><option value="claude">claude</option><option value="codex">codex</option>
          <option value="agy">agy</option><option value="agent">agent</option>
        </select>
      </div>
      <label class="chk"><input type="checkbox" id="includeAll" onchange="fetchPanes()"> 显示普通 tmux shell</label>
    </div>
    <div class="list" id="sessionList"></div>
    <div class="aside-prompts" id="asidePrompts" style="display:none">
      <div class="aside-prompts-hdr" onclick="togglePromptsPanel()" title="展开/收起当前会话提问记录">
        <span class="p-title"><span>提问记录</span><span class="aside-prompts-cnt" id="promptCount">0</span></span>
        <span class="aside-prompts-chev" id="promptChev">▾</span>
      </div>
      <div class="aside-prompts-list" id="promptList"></div>
    </div>
  </aside>

  <section class="detail">
    <div id="noSelect" class="empty" style="flex-direction:column;gap:12px">
      <div style="font-size:14px;color:var(--text-soft)">选择一个会话开始查看</div>
      <div style="font-size:12.5px;color:var(--muted)">或直接新建会话启动 Claude Code、Codex、agy</div>
      <button class="btn btn-primary" onclick="openNewModal()">新建会话</button>
    </div>
    <div id="detailWrap" style="display:none;flex-direction:column;height:100%;min-height:0;overflow:hidden">

      <!-- Single compact header bar -->
      <div class="ws-bar">
        <div class="ws-left">
          <button class="btn btn-sm mobile-back-btn" onclick="mobileBackToList()">← 会话</button>
          <span class="ws-title" id="dSession">-</span>
          <span class="badge" id="dBadge">-</span>
          <span class="tool-tag" id="dTool">-</span>
          <span class="node-tag" id="dNode">local</span>
          <span class="ws-meta hide-sm" id="dMeta">-</span>
        </div>
        <div class="ws-right">
          <button class="btn btn-sm btn-ok" onclick="sendApprove('y')">批准 y</button>
          <button class="btn btn-sm btn-warn" onclick="sendApprove('n')">拒绝 n</button>
          <button class="btn btn-sm" onclick="sendCancel()" title="发送 Ctrl-C">中断</button>
          <button class="btn btn-sm" id="keypadToggleBtn" onclick="toggleKeypad()" title="交互按键">按键</button>
          <div class="menu-wrap">
            <button class="btn btn-sm" onclick="toggleMoreMenu(event)">更多</button>
            <div class="menu-pop" id="moreMenu">
              <button onclick="closeMoreMenu();openSubwinModal('split_h')">左右分屏</button>
              <button onclick="closeMoreMenu();openSubwinModal('split_v')">上下分屏</button>
              <button onclick="closeMoreMenu();openSubwinModal('new_window')">新建子窗口</button>
              <button onclick="closeMoreMenu();zoomCurrentPane()">放大 / 还原窗格</button>
              <button id="muteBtn" onclick="closeMoreMenu();toggleMute()">静音</button>
              <button onclick="closeMoreMenu();openRenameModal()">重命名会话</button>
              <button class="danger" onclick="closeMoreMenu();killCurrentPane()">关闭当前窗格</button>
              <button class="danger" onclick="closeMoreMenu();openKillModal()">关闭整个会话</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Merged tabs + sub-window bar -->
      <div class="tabs">
        <div class="tab-group">
          <div class="tab active" data-tab="transcript" onclick="switchTab('transcript')">对话</div>
          <div class="tab" data-tab="tail" onclick="switchTab('tail')">终端</div>
          <div class="tab" data-tab="git_diff" onclick="switchTab('git_diff')">改动</div>
          <div class="tab" data-tab="tool_info" onclick="switchTab('tool_info')">详情</div>
          <div class="tab" data-tab="events" onclick="switchTab('events')">日志</div>
          <div class="tab" data-tab="queue" onclick="switchTab('queue')">队列 <span id="qCount" style="color:var(--muted)">0</span></div>
        </div>
        <div class="row" style="gap:6px">
          <div class="subwin-tabs" id="subwinTabs"></div>
          <div id="termControls" class="row" style="display:none;gap:5px;padding:4px 0">
            <span id="dimBadge" style="font-size:11px;color:var(--muted)"></span>
            <button class="btn btn-active" id="fitBtn" style="padding:2px 7px;font-size:11px" onclick="cycleDisplayMode()">自适应</button>
            <select class="input" id="tailLines" onchange="fetchTail(false)" style="width:auto;padding:2px 5px;font-size:11px">
              <option value="80">80行</option><option value="160" selected>160行</option>
              <option value="300">300行</option><option value="500">500行</option>
            </select>
            <button class="btn" style="padding:2px 7px;font-size:11px" onclick="copyPlainTail()">复制</button>
          </div>
          <button class="btn" style="padding:2px 7px;font-size:11px" onclick="refreshActiveTab()">刷新</button>
        </div>
      </div>

      <!-- Reading-first viewport with floating jump button -->
      <div class="viewer-wrap">
        <div class="viewer" id="viewerArea">
          <div id="transcriptBox" class="chat-stream"></div>
          <pre class="term" id="tailPre" style="display:none"></pre>
          <div id="gitDiffBox" style="display:none"></div>
          <div id="toolInfoBox" style="display:none"></div>
          <div id="eventsBox" style="display:none"></div>
          <div id="queueBox" style="display:none"></div>
        </div>
        <button class="jump-bottom" id="jumpBottomBtn" onclick="jumpToBottom()">↓ 回到最新</button>
      </div>

      <!-- Interactive option picker card (Ask · Question / numbered menus / trust prompts) -->
      <div class="ip-card" id="interactivePromptCard"></div>

      <!-- Collapsible interactive keypad -->
      <div class="keypad-bar" id="keypadBar">
        <span id="toolShortcuts" class="row" style="gap:4px;flex-wrap:wrap"></span>
        <span style="color:#2a3952">|</span>
        <button class="kbtn" onclick="sendKey('up')">↑</button>
        <button class="kbtn" onclick="sendKey('down')">↓</button>
        <button class="kbtn" onclick="sendKey('left')">←</button>
        <button class="kbtn" onclick="sendKey('right')">→</button>
        <button class="kbtn" onclick="sendKey('pgup')">PgUp</button>
        <button class="kbtn" onclick="sendKey('pgdn')">PgDn</button>
        <button class="kbtn" onclick="sendKey('end')">End</button>
        <button class="kbtn" onclick="sendKey('space')">Space</button>
        <button class="kbtn" onclick="sendKey('enter')">Enter</button>
        <button class="kbtn" onclick="sendKey('tab')">Tab</button>
        <button class="kbtn" onclick="sendKey('esc')">Esc</button>
        <button class="kbtn" onclick="sendKey('1')">1</button>
        <button class="kbtn" onclick="sendKey('2')">2</button>
        <button class="kbtn" onclick="sendKey('3')">3</button>
        <button class="kbtn" onclick="sendKey('4')">4</button>
        <button class="kbtn" onclick="sendKey('5')">5</button>
      </div>

      <!-- Sleek compact composer -->
      <div class="composer">
        <div class="ac-pop" id="acPop"></div>
        <div class="composer-box">
          <div class="composer-row">
            <textarea id="sendText" placeholder="输入指令（/、$ 调用命令）" title="Enter 发送，Shift+Enter 换行，↑/↓ 召回历史"></textarea>
            <button class="btn btn-primary" onclick="sendPrompt()">发送</button>
          </div>
          <div class="composer-bar">
            <div class="composer-bar-left">
              <button class="btn btn-sm" id="modelPickBtn" onclick="openModelModal()" title="查看并切换当前会话模型">模型</button>
              <button class="btn btn-sm" onclick="openStatusModal()" title="查看状态、Token 用量及快捷运行 /status /usage /cost">状态/用量</button>
              <button class="btn btn-sm" onclick="openSkillsModal()">命令与 Skills <span id="skillBadgeCount" style="color:var(--muted)">0</span></button>
              <div id="quickCmds"></div>
            </div>
            <div class="composer-bar-right">
              <button class="composer-q-pill" id="composerQueuePill" style="display:none" onclick="switchTab('queue')" title="查看或编辑待发送草稿">暂存 0</button>
              <label class="chk" title="默认直接发送给 Agent（使用 CLI 原生队列/插话机制）；仅在勾选后暂存在本地以便修改或稍后发送"><input type="checkbox" id="queueSend"> 暂存待发</label>
              <label class="chk"><input type="checkbox" id="autoScroll" checked> 自动贴底</label>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</main>

<!-- Modals -->
<div class="modal-bg" id="inboxModal"><div class="modal wide" style="max-width:780px">
  <h3><span>待审批与异常</span><div class="row"><button class="btn" onclick="openInboxModal()">刷新</button><button class="btn" onclick="closeModals()">关闭</button></div></h3>
  <div id="inboxBody" style="max-height:66vh;overflow-y:auto"></div>
</div></div>

<div class="modal-bg" id="mdModal"><div class="modal wide" style="max-width:840px">
  <h3><span id="mdTitle">文档预览</span><div class="row"><button class="btn" id="mdToggleBtn" onclick="toggleMdRaw()">源码</button><button class="btn" onclick="copyMdRaw()">复制</button><button class="btn" onclick="closeModals()">关闭</button></div></h3>
  <div id="mdRendered" class="md-view" style="max-height:70vh;overflow-y:auto;padding:4px"></div>
  <pre id="mdRaw" class="term wrap" style="display:none;max-height:70vh;overflow-y:auto"></pre>
</div></div>

<div class="modal-bg" id="notifModal"><div class="modal wide">
  <h3><span>网页通知中心</span><div class="row"><button class="btn" id="soundNotifBtn" onclick="toggleSoundNotif()">提示音</button><button class="btn" onclick="playChime('done')">试听</button><button class="btn" id="browserNotifBtn" onclick="toggleBrowserNotif()">桌面提醒</button><button class="btn" onclick="clearNotifs()">清空</button><button class="btn" onclick="closeModals()">关闭</button></div></h3>
  <div id="notifHintBox" style="font-size:12px;color:var(--muted);margin-bottom:10px;line-height:1.6"></div>
  <div id="notifList" style="max-height:55vh;overflow-y:auto"></div>
</div></div>

<div class="modal-bg" id="nodesModal"><div class="modal wide">
  <h3><span>多机开发机统一管理</span><button class="btn" onclick="closeModals()">关闭</button></h3>
  <div id="nodesList"></div>
  <label style="margin-top:14px">在其他开发机上直接复制执行以下命令即可接入（默认使用主机名，无需改占位符）：</label>
  <div class="code-box" id="agentCmdBox">加载中...</div>
  <div class="row" style="justify-content:flex-end"><button class="btn btn-primary" onclick="copyAgentCmd()">复制接入命令</button></div>
  <label style="margin-top:14px">跨 Agent 互调示例（A2A，本机 Codex ↔ 远端 Claude Code 等）：</label>
  <div class="code-box" id="a2aCmdBox">加载中...</div>
  <div class="row" style="justify-content:flex-end"><button class="btn" onclick="copyA2aCmd()">复制 A2A 示例</button></div>
</div></div>

<div class="modal-bg" id="modelModal"><div class="modal wide" style="max-width:600px">
  <h3><span id="modelModalTitle">切换模型</span><div class="row"><button class="btn btn-sm" onclick="openNativeSlashInTerm('/model')">在终端打开 /model</button><button class="btn btn-sm" onclick="closeModals()">关闭</button></div></h3>
  <div id="modelCurHint" style="font-size:12px;color:var(--muted);margin-bottom:10px"></div>
  <div id="effortPickerBox" class="effort-sec" style="display:none"></div>
  <div class="cwd-row" style="margin-bottom:10px">
    <input class="input" id="customModelInput" placeholder="输入模型名直接切换（例如: DeepSeek-V4-Flash / gpt-6.3-astra）">
    <button class="btn btn-primary" onclick="switchCustomModel()">切换</button>
  </div>
  <div id="modelListBody" style="max-height:50vh;overflow-y:auto"></div>
</div></div>

<div class="modal-bg" id="statusModal"><div class="modal wide" style="max-width:640px">
  <h3><span id="statusModalTitle">会话状态与用量</span><div class="row"><button class="btn btn-sm" onclick="openStatusModal()">刷新</button><button class="btn btn-sm" onclick="closeModals()">关闭</button></div></h3>
  <div id="statusModalBody"></div>
</div></div>

<div class="modal-bg" id="skillsModal"><div class="modal wide">
  <h3><span id="skillsTitle">AI 工具命令与 Skills</span><button class="btn" onclick="closeModals()">关闭</button></h3>
  <div class="row" style="margin-bottom:10px">
    <button class="btn btn-active" id="skTabCmd" onclick="switchSkillTab('commands')">常用命令</button>
    <button class="btn" id="skTabSk" onclick="switchSkillTab('skills')">Skills</button>
    <input class="input" id="skillSearch" placeholder="搜索命令或 skill..." oninput="renderSkillsModal()">
  </div>
  <div id="skillsBody" style="max-height:52vh;overflow-y:auto"></div>
</div></div>

<div class="modal-bg" id="newModal"><div class="modal">
  <h3>新建 tmux 会话</h3>
  <label>目标机器节点</label><select class="input" id="newNode"></select>
  <label>会话名称（字母/数字/_.-）</label><input class="input" id="newName" placeholder="例如: my_feature">
  <label>启动工具</label>
  <select class="input" id="newTool"><option value="claude">claude</option><option value="codex">codex</option><option value="agy">agy</option><option value="agent">agent (cursor-agent)</option><option value="bash">普通 bash</option></select>
  <label>工作目录（留空使用默认）</label>
  <div class="cwd-row">
    <input class="input" id="newCwd" placeholder="/path/to/your/project">
    <button class="btn" type="button" onclick="openDirPicker('newCwd','newNode')">浏览目录</button>
  </div>
  <div class="modal-foot"><button class="btn" onclick="closeModals()">取消</button><button class="btn btn-primary" onclick="submitNewSession()">创建</button></div>
</div></div>

<div class="modal-bg" id="subwinModal"><div class="modal">
  <h3 id="subwinTitle">创建子窗口</h3>
  <label>启动工具</label>
  <select class="input" id="swTool"><option value="bash">普通 bash（看日志/跑命令）</option><option value="claude">claude</option><option value="codex">codex</option><option value="agy">agy</option><option value="agent">agent (cursor-agent)</option></select>
  <div id="swNameWrap" style="display:none"><label>子窗口名称（可选）</label><input class="input" id="swName" placeholder="例如: logs"></div>
  <label>工作目录（留空继承当前窗格）</label>
  <div class="cwd-row">
    <input class="input" id="swCwd" placeholder="留空自动继承">
    <button class="btn" type="button" onclick="openDirPicker('swCwd',null)">浏览目录</button>
  </div>
  <div class="modal-foot"><button class="btn" onclick="closeModals()">取消</button><button class="btn btn-primary" onclick="submitSubwin()">创建</button></div>
</div></div>

<div class="modal-bg stacked" id="dirModal"><div class="modal wide" style="max-width:680px">
  <h3>
    <span class="row" style="gap:8px">选择工作目录 <span class="node-tag" id="dirNodeTag">local</span></span>
    <button class="btn btn-sm" onclick="closeDirPicker()">关闭</button>
  </h3>
  <div class="dir-bar">
    <button class="btn btn-sm" id="dirUpBtn" onclick="dirJumpUp()">上一级</button>
    <button class="btn btn-sm" onclick="dirJumpHome()">默认/主目录</button>
    <button class="btn btn-sm" onclick="loadDirPicker(dirState.path)">刷新</button>
    <button class="btn btn-sm" onclick="toggleDirMkdir()">新建目录</button>
    <label class="chk" style="margin-left:auto"><input type="checkbox" id="dirShowHidden" onchange="loadDirPicker(dirState.path)"> 显示隐藏项</label>
  </div>
  <div class="cwd-row" style="margin-bottom:8px">
    <input class="input" id="dirPathInput" placeholder="输入绝对路径并回车跳转...">
    <button class="btn btn-sm" onclick="dirJumpInput()">跳转</button>
  </div>
  <div class="dir-crumbs" id="dirCrumbs"></div>
  <div class="dir-mkdir-row" id="dirMkdirRow">
    <input class="input" id="dirNewName" placeholder="输入新目录名（例如: my_project）" style="flex:1">
    <button class="btn btn-sm btn-primary" onclick="submitDirMkdir()">创建</button>
    <button class="btn btn-sm" onclick="toggleDirMkdir(false)">取消</button>
  </div>
  <div class="dir-section-title"><span>子目录（点击进入）</span><span id="dirDirCount">0</span></div>
  <div id="dirGrid" class="dir-grid"></div>
  <div class="dir-section-title"><span>当前目录文件（仅预览感知）</span><span id="dirFileCount">0</span></div>
  <div id="dirFiles" class="dir-files"></div>
  <div class="dir-foot">
    <span class="dir-foot-path" id="dirFootPath">-</span>
    <div class="row" style="gap:6px">
      <button class="btn" onclick="closeDirPicker()">取消</button>
      <button class="btn btn-primary" onclick="selectDirPickerCurrent()">使用当前目录</button>
    </div>
  </div>
</div></div>

<div class="modal-bg" id="editQueueModal"><div class="modal">
  <h3>编辑未发送消息 <span id="editQueueIdTag" style="color:var(--muted);font-size:12px;font-weight:400"></span></h3>
  <textarea class="input" id="editQueueText" style="min-height:110px;height:120px;padding:10px;resize:vertical;line-height:1.5" placeholder="修改消息内容（Enter 保存，Shift+Enter 换行）"></textarea>
  <div class="modal-foot">
    <button class="btn" onclick="closeModals()">取消</button>
    <button class="btn" onclick="submitEditQueue(false)">保存</button>
    <button class="btn btn-primary" onclick="submitEditQueue(true)">保存并立即发送</button>
  </div>
</div></div>

<div class="modal-bg" id="renameModal"><div class="modal">
  <h3>重命名会话</h3><label>新会话名称</label><input class="input" id="renameInput">
  <div class="modal-foot"><button class="btn" onclick="closeModals()">取消</button><button class="btn btn-primary" onclick="submitRename()">保存</button></div>
</div></div>

<div class="modal-bg" id="killModal"><div class="modal">
  <h3>确认关闭会话？</h3>
  <p style="font-size:13px;color:var(--muted);line-height:1.5">确定终止 <b style="color:var(--accent)" id="killNode"></b> 上的 tmux 会话 <b style="color:var(--err)" id="killName"></b> 吗？</p>
  <div class="modal-foot"><button class="btn" onclick="closeModals()">取消</button><button class="btn btn-danger" onclick="submitKill()">确认关闭</button></div>
</div></div>

<div class="toast" id="toast"></div>

<script>
const STATE_LABEL = {
  waiting_input: '等待审批', running: '运行中', done: '已完成',
  error: '异常', idle: '空闲', exited: '已退出', shell: 'Shell'
};
const PRIO = { waiting_input: 0, error: 1, running: 2, done: 3, idle: 4, shell: 5, exited: 6 };

let panes = [], allSessionPanes = [], nodes = [];
let hubUrl = window.location.origin, agentToken = '', latestAgentVer = '';
let selectedKey = null, activeTab = 'transcript';
let displayMode = 'wrap', lastPaneCols = 0, lastPlainTail = '';
let currentAltScreen = false, currentScrolledHint = false;
let wheelLock = false, keypadOpen = false;
let tailReqSeq = 0, tailBusy = false, lastRenderedTailKey = '', lastRenderedTailHtml = '', forceTailBottom = false;
let transcriptReqSeq = 0, transcriptBusy = false, lastTranscriptKey = '', lastTranscriptSig = '', lastEventsSig = '';
let optimisticMsg = null, fastPollUntil = 0, pollTimer = null, actDetailsOpen = false;
let queueItemsAll = [], pendingQueueItems = [], queueScope = 'all', lastQueueSig = '';
let prevStates = new Map(), notifHistory = [], unreadNotifs = 0;
let browserNotifEnabled = (typeof Notification !== 'undefined' && Notification.permission === 'granted' && localStorage.getItem('aip_bnotif') === '1');
let soundNotifEnabled = localStorage.getItem('aip_sound') !== '0'; // enabled by default (works over HTTP!)
const BASE_TITLE = 'ai-panel · 多机 AI 会话控制台';

function playChime(kind) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = kind === 'error' ? [440, 330] : (kind === 'waiting_input' ? [660, 880] : [523.25, 659.25]);
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = 'sine'; osc.frequency.value = freq;
      const t0 = ctx.currentTime + i * 0.13;
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.exponentialRampToValueAtTime(0.08, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(t0); osc.stop(t0 + 0.3);
    });
  } catch (e) {}
}
function toggleSoundNotif() {
  soundNotifEnabled = !soundNotifEnabled;
  localStorage.setItem('aip_sound', soundNotifEnabled ? '1' : '0');
  updateNotifButtons();
  if (soundNotifEnabled) { playChime('done'); toast('已开启提示音提醒'); }
  else toast('已关闭提示音提醒');
}
function updateNotifButtons() {
  const sb = document.getElementById('soundNotifBtn');
  if (sb) { sb.textContent = soundNotifEnabled ? '提示音: 开' : '提示音: 关'; sb.classList.toggle('btn-active', soundNotifEnabled); }
  const bb = document.getElementById('browserNotifBtn');
  if (bb) bb.textContent = browserNotifEnabled ? '桌面提醒: 开' : '开启桌面提醒';
}
function updateTabTitle() {
  document.title = unreadNotifs > 0 ? `(${unreadNotifs}) ${BASE_TITLE}` : BASE_TITLE;
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && unreadNotifs > 0) {
    // Keep unread count until user opens Notification modal, just stop blinking urgency.
    updateTabTitle();
  }
});
let skillCache = { commands: [], skills: [], tool: '' }, activeSkillTab = 'commands';
let toolInfoCache = null, subwinMode = 'split_h', activeDiffFile = '';
let msgCopyStore = [], codeCopyStore = [];
let lastMdRaw = '', mdShowRaw = false;

function toast(msg, isErr) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => { el.className = 'toast'; }, 2600);
}
function fmtAge(ts) {
  if (!ts) return '-';
  const s = Math.max(0, Math.floor(Date.now()/1000 - ts));
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s/60) + 'm';
  return Math.floor(s/3600) + 'h' + Math.floor((s%3600)/60) + 'm';
}
function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function copyText(txt, okMsg) {
  const s = String(txt == null ? '' : txt);
  const done = () => toast(okMsg || '已复制');
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = s;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, s.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) done(); else toast('复制失败，请手动选中复制', true);
    } catch (e) {
      toast('复制失败，请手动选中复制', true);
    }
  };
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(s).then(done).catch(fallback);
  } else {
    fallback();
  }
}
function setHtmlIfChanged(el, html) {
  if (!el || el._lastHtml === html) return false;
  el._lastHtml = html; el.innerHTML = html; return true;
}
function isViewerNearBottom() {
  const v = document.getElementById('viewerArea');
  return !v || (v.scrollHeight - v.scrollTop - v.clientHeight) < 80;
}
function updateJumpPill() {
  const btn = document.getElementById('jumpBottomBtn');
  if (!btn) return;
  if (activeTab === 'tail' && currentScrolledHint) {
    btn.textContent = '↓ Back to bottom (Esc)';
    btn.classList.add('show');
  } else if ((activeTab === 'transcript' || activeTab === 'tail') && !isViewerNearBottom()) {
    btn.textContent = '↓ 回到最新';
    btn.classList.add('show');
  } else {
    btn.classList.remove('show');
  }
}
function jumpToBottom() {
  if (activeTab === 'tail' && currentScrolledHint) {
    sendKey('esc', true);
    return;
  }
  const v = document.getElementById('viewerArea');
  v.scrollTop = v.scrollHeight;
  updateJumpPill();
}
document.getElementById('viewerArea').addEventListener('scroll', () => {
  updateJumpPill();
  syncActivePromptOnScroll();
}, { passive: true });

/* Offline recursive-descent LaTeX -> HTML renderer (no CDN needed) */
const _TEX_SYMS = {
  alpha:'α', beta:'β', gamma:'γ', delta:'δ', epsilon:'ε', varepsilon:'ε', zeta:'ζ',
  eta:'η', theta:'θ', vartheta:'ϑ', iota:'ι', kappa:'κ', lambda:'λ', mu:'μ', nu:'ν',
  xi:'ξ', pi:'π', rho:'ρ', sigma:'σ', tau:'τ', upsilon:'υ', phi:'φ', varphi:'φ',
  chi:'χ', psi:'ψ', omega:'ω',
  Alpha:'Α', Beta:'Β', Gamma:'Γ', Delta:'Δ', Theta:'Θ', Lambda:'Λ', Xi:'Ξ',
  Pi:'Π', Sigma:'Σ', Phi:'Φ', Psi:'Ψ', Omega:'Ω',
  cdot:'·', times:'×', div:'÷', pm:'±', mp:'∓', ast:'∗', star:'⋆',
  cap:'∩', cup:'∪', sqcap:'⊓', sqcup:'⊔', uplus:'⊎',
  in:'∈', notin:'∉', ni:'∋', subset:'⊂', subseteq:'⊆', supset:'⊃', supseteq:'⊇',
  sim:'∼', simeq:'≃', approx:'≈', equiv:'≡', ne:'≠', neq:'≠',
  le:'≤', leq:'≤', ge:'≥', geq:'≥', ll:'≪', gg:'≫', propto:'∝',
  to:'→', rightarrow:'→', leftarrow:'←', leftrightarrow:'↔',
  Rightarrow:'⇒', Leftarrow:'⇐', Leftrightarrow:'⇔', mapsto:'↦',
  forall:'∀', exists:'∃', nexists:'∄', emptyset:'∅', varnothing:'∅',
  infty:'∞', partial:'∂', nabla:'∇', degree:'°', circ:'∘', bullet:'•',
  ldots:'…', cdots:'⋯', dots:'…', vdots:'⋮', ddots:'⋱',
  mid:'∣', parallel:'∥', perp:'⊥', angle:'∠',
  langle:'⟨', rangle:'⟩', lfloor:'⌊', rfloor:'⌋', lceil:'⌈', rceil:'⌉',
  quad:'\u2003', qquad:'\u2003\u2003', ',':'\u2009', ';':'\u2005', '!':'', ' ':'\u00a0',
};
const _TEX_BB = { E:'𝔼', P:'ℙ', R:'ℝ', N:'ℕ', Z:'ℤ', Q:'ℚ', C:'ℂ', I:'𝕀', '1':'𝟙' };
const _TEX_LIMIT_OPS = {
  sum:'∑', prod:'∏', int:'∫', max:'max', min:'min', argmax:'arg max', argmin:'arg min',
  sup:'sup', inf:'inf', lim:'lim',
};
const _TEX_FUNCS = new Set(['log','ln','exp','sin','cos','tan','cot','sec','csc','softmax','sigmoid','relu','diag','rank','tr','var','cov']);

function renderLatex(raw, isDisplay) {
  const s = String(raw || '').trim();
  let pos = 0;

  const skipWs = () => { while (pos < s.length && /\s/.test(s[pos])) pos++; };
  const readBraced = () => {
    skipWs();
    if (s[pos] === '{') {
      let depth = 0, start = pos + 1;
      while (pos < s.length) {
        if (s[pos] === '{') depth++;
        else if (s[pos] === '}') { depth--; if (depth === 0) { const inner = s.slice(start, pos); pos++; return inner; } }
        pos++;
      }
      return s.slice(start);
    }
    if (s[pos] === '\\') {
      const m = s.slice(pos).match(/^\\([A-Za-z]+|.)/);
      if (m) { pos += m[0].length; return m[0]; }
    }
    return s[pos++] || '';
  };

  const readScript = () => {
    let sub = '', sup = '';
    while (true) {
      skipWs();
      if (s[pos] === '_' && !sub) { pos++; sub = readBraced(); }
      else if (s[pos] === '^' && !sup) { pos++; sup = readBraced(); }
      else break;
    }
    return { sub, sup };
  };

  const parseSeq = () => {
    const out = [];
    while (pos < s.length) {
      skipWs();
      if (pos >= s.length) break;
      const ch = s[pos];

      if (ch === '{') {
        const inner = readBraced();
        const sc = readScript();
        let node = renderLatexInner(inner, isDisplay);
        if (sc.sub) node += '<sub>' + renderLatexInner(sc.sub, false) + '</sub>';
        if (sc.sup) node += '<sup>' + renderLatexInner(sc.sup, false) + '</sup>';
        out.push(node);
        continue;
      }

      if (ch === '\\') {
        pos++;
        if (pos >= s.length) break;
        const cmdMatch = s.slice(pos).match(/^([A-Za-z]+|.)/);
        if (!cmdMatch) break;
        const cmd = cmdMatch[1];
        pos += cmd.length;

        if (cmd === 'left' || cmd === 'right') {
          skipWs();
          let d = s[pos] || '';
          if (d === '\\') {
            const dm = s.slice(pos).match(/^\\([{}|]|langle|rangle|lfloor|rfloor|lceil|rceil)/);
            if (dm) { d = dm[1]; pos += dm[0].length; }
          } else if (d) { pos++; }
          if (d === '.') continue;
          const mapped = _TEX_SYMS[d] || d;
          out.push(`<span class="m-delim">${esc(mapped)}</span>`);
          continue;
        }
        if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
          const num = readBraced(), den = readBraced();
          out.push(`<span class="m-frac"><span class="m-num">${renderLatexInner(num, false)}</span><span class="m-den">${renderLatexInner(den, false)}</span></span>`);
          continue;
        }
        if (cmd === 'sqrt') {
          const body = readBraced();
          out.push(`<span class="m-sqrt"><span class="m-sqrt-sym">√</span><span class="m-sqrt-body">${renderLatexInner(body, false)}</span></span>`);
          continue;
        }
        if (cmd === 'text' || cmd === 'mathrm' || cmd === 'operatorname') {
          const txt = readBraced();
          const sc = readScript();
          let node = `<span class="m-text">${esc(txt)}</span>`;
          if (sc.sub) node += '<sub>' + renderLatexInner(sc.sub, false) + '</sub>';
          if (sc.sup) node += '<sup>' + renderLatexInner(sc.sup, false) + '</sup>';
          out.push(node);
          continue;
        }
        if (cmd === 'mathbf' || cmd === 'boldsymbol') {
          const txt = readBraced();
          out.push(`<b>${renderLatexInner(txt, false)}</b>`);
          continue;
        }
        if (cmd === 'mathbb') {
          const symRaw = readBraced().trim();
          const glyph = _TEX_BB[symRaw] || symRaw;
          const sc = readScript();
          if (isDisplay && (sc.sub || sc.sup)) {
            out.push(`<span class="m-op">${sc.sup?`<span class="m-op-sup">${renderLatexInner(sc.sup,false)}</span>`:''}<span class="m-op-main m-bb">${esc(glyph)}</span>${sc.sub?`<span class="m-op-sub">${renderLatexInner(sc.sub,false)}</span>`:''}</span>`);
          } else {
            let node = `<span class="m-bb">${esc(glyph)}</span>`;
            if (sc.sub) node += '<sub>' + renderLatexInner(sc.sub, false) + '</sub>';
            if (sc.sup) node += '<sup>' + renderLatexInner(sc.sup, false) + '</sup>';
            out.push(node);
          }
          continue;
        }
        if (cmd === 'mathcal') {
          const txt = readBraced();
          out.push(`<span class="m-var">${esc(txt)}</span>`);
          continue;
        }
        if (cmd === 'bar' || cmd === 'overline') {
          const body = readBraced();
          const sc = readScript();
          let node = `<span class="m-bar">${renderLatexInner(body, false)}</span>`;
          if (sc.sub) node += '<sub>' + renderLatexInner(sc.sub, false) + '</sub>';
          if (sc.sup) node += '<sup>' + renderLatexInner(sc.sup, false) + '</sup>';
          out.push(node);
          continue;
        }
        if (cmd === 'hat' || cmd === 'widehat') {
          const body = readBraced();
          out.push(`${renderLatexInner(body, false)}&#x0302;`);
          continue;
        }
        if (cmd === 'tilde' || cmd === 'widetilde') {
          const body = readBraced();
          out.push(`${renderLatexInner(body, false)}&#x0303;`);
          continue;
        }
        if (cmd === 'vec') {
          const body = readBraced();
          out.push(`${renderLatexInner(body, false)}&#x20d7;`);
          continue;
        }
        if (_TEX_LIMIT_OPS[cmd]) {
          const mainSym = _TEX_LIMIT_OPS[cmd];
          const sc = readScript();
          if (isDisplay && (sc.sub || sc.sup)) {
            out.push(`<span class="m-op">${sc.sup?`<span class="m-op-sup">${renderLatexInner(sc.sup,false)}</span>`:''}<span class="m-op-main">${esc(mainSym)}</span>${sc.sub?`<span class="m-op-sub">${renderLatexInner(sc.sub,false)}</span>`:''}</span>`);
          } else {
            let node = `<span class="m-rm">${esc(mainSym)}</span>`;
            if (sc.sub) node += '<sub>' + renderLatexInner(sc.sub, false) + '</sub>';
            if (sc.sup) node += '<sup>' + renderLatexInner(sc.sup, false) + '</sup>';
            out.push(node);
          }
          continue;
        }
        if (_TEX_FUNCS.has(cmd)) {
          const sc = readScript();
          let node = `<span class="m-rm">${esc(cmd)}</span>`;
          if (sc.sub) node += '<sub>' + renderLatexInner(sc.sub, false) + '</sub>';
          if (sc.sup) node += '<sup>' + renderLatexInner(sc.sup, false) + '</sup>';
          out.push(node);
          continue;
        }
        if (_TEX_SYMS[cmd] !== undefined) {
          const sc = readScript();
          const sym = _TEX_SYMS[cmd];
          const isGreek = /^[α-ωΑ-Ω]$/.test(sym);
          let node = isGreek ? `<span class="m-var">${esc(sym)}</span>` : `<span class="m-sym">${esc(sym)}</span>`;
          if (sc.sub) node += '<sub>' + renderLatexInner(sc.sub, false) + '</sub>';
          if (sc.sup) node += '<sup>' + renderLatexInner(sc.sup, false) + '</sup>';
          out.push(node);
          continue;
        }
        out.push(`<span class="m-rm">${esc(cmd)}</span>`);
        continue;
      }

      if (ch === '_' || ch === '^') {
        const sc = readScript();
        if (sc.sub) out.push('<sub>' + renderLatexInner(sc.sub, false) + '</sub>');
        if (sc.sup) out.push('<sup>' + renderLatexInner(sc.sup, false) + '</sup>');
        continue;
      }

      if (ch === '-') { pos++; out.push('<span class="m-sym">−</span>'); continue; }
      if ('+=<>~'.includes(ch)) { pos++; out.push(`<span class="m-sym">${esc(ch)}</span>`); continue; }
      if (/[A-Za-z]/.test(ch)) {
        // Group multi-letter words like Cost, Complexity, Sim, Cos so they stay readable.
        const wm = s.slice(pos).match(/^[A-Za-z]+/);
        const word = wm[0]; pos += word.length;
        const sc = readScript();
        let node = word.length === 1 ? `<span class="m-var">${esc(word)}</span>` : `<span class="m-var">${esc(word)}</span>`;
        if (sc.sub) node += '<sub>' + renderLatexInner(sc.sub, false) + '</sub>';
        if (sc.sup) node += '<sup>' + renderLatexInner(sc.sup, false) + '</sup>';
        out.push(node);
        continue;
      }
      if (/[0-9]/.test(ch)) {
        const nm = s.slice(pos).match(/^[0-9.]+/);
        const num = nm[0]; pos += num.length;
        const sc = readScript();
        let node = esc(num);
        if (sc.sub) node += '<sub>' + renderLatexInner(sc.sub, false) + '</sub>';
        if (sc.sup) node += '<sup>' + renderLatexInner(sc.sup, false) + '</sup>';
        out.push(node);
        continue;
      }
      pos++;
      out.push(esc(ch));
    }
    return out.join('');
  };
  return parseSeq();
}
function renderLatexInner(src, isDisplay) { return renderLatex(src, isDisplay); }

/* Lightweight zero-dep offline syntax highlighter for fenced code blocks */
const _HL_KW = /\b(def|class|return|import|from|as|if|elif|else|for|while|try|except|finally|with|async|await|lambda|yield|pass|break|continue|raise|and|or|not|in|is|const|let|var|function|new|typeof|export|default|switch|case|do|fn|pub|struct|enum|impl|match|select|where|join|left|right|inner|group|order|by|limit|having|insert|into|values|update|set|delete|create|table|union|distinct|echo|fi|then|done|esac|export|local|source|sudo|int|float|double|char|void|bool|auto|namespace|template|typename|public|private|protected|virtual|override|include|define|nullptr|sizeof|true|false|null|True|False|None|undefined|self|this)\b/g;
function highlightCode(src, lang) {
  const s = String(src || '');
  const l = String(lang || '').toLowerCase();
  if (!s || l === 'text' || l === 'txt' || l === 'plain' || /[│├└┌┐┘─┬┴┼]/.test(s)) return esc(s);
  if (l === 'diff' || l === 'patch') {
    return s.split('\n').map(ln => {
      if (ln.startsWith('@@')) return `<span class="tok-diff-hunk">${esc(ln)}</span>`;
      if (ln.startsWith('+') && !ln.startsWith('+++')) return `<span class="tok-diff-add">${esc(ln)}</span>`;
      if (ln.startsWith('-') && !ln.startsWith('---')) return `<span class="tok-diff-del">${esc(ln)}</span>`;
      return esc(ln);
    }).join('\n');
  }
  const st = [];
  const hold = (html) => { const k = st.length; st.push(html); return '\x00HL' + k + '\x00'; };
  // 1. Stash comments and strings first so keywords inside them stay untouched.
  let out = s.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\\n])*`)/g, (m) => hold(`<span class="tok-str">${esc(m)}</span>`));
  if (['py','python','sh','bash','zsh','shell','yaml','yml','toml','r','ruby'].includes(l)) {
    out = out.replace(/(#[^\n]*)/g, (m) => hold(`<span class="tok-cmt">${esc(m)}</span>`));
  } else if (['sql'].includes(l)) {
    out = out.replace(/(--[^\n]*)/g, (m) => hold(`<span class="tok-cmt">${esc(m)}</span>`));
  } else {
    out = out.replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g, (m) => hold(`<span class="tok-cmt">${esc(m)}</span>`));
  }
  out = esc(out);
  if (l === 'json' || l === 'yaml' || l === 'yml') {
    out = out.replace(/(\x00HL(\d+)\x00)(\s*:)/g, (_, ph, idx, col) => {
      const orig = st[Number(idx)].replace('tok-str', 'tok-key');
      st[Number(idx)] = orig;
      return ph + col;
    });
  }
  out = out.replace(_HL_KW, '<span class="tok-kw">$1</span>');
  out = out.replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="tok-num">$1</span>');
  out = out.replace(/\b([A-Za-z_][A-Za-z0-9_]*)(?=\s*\()/g, (m) => m.startsWith('tok-') ? m : `<span class="tok-fn">${m}</span>`);
  out = out.replace(/\x00HL(\d+)\x00/g, (_, idx) => st[Number(idx)]);
  return out;
}

/* Rich offline Markdown engine: headings, fenced code+copy, LaTeX math, tables, quotes, ordered/unordered lists, hr, inline styles */
function renderMarkdownRich(src, collectCopy) {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;

  const inline = (s) => {
    const protectedSpans = [];
    const stash = (html) => {
      const id = protectedSpans.length;
      protectedSpans.push(html);
      return '\x00ST' + id + '\x00';
    };
    // 1. Protect inline code spans first.
    let t = s.replace(/`([^`]+)`/g, (_, c) => stash('<code>' + esc(c) + '</code>'));
    // 2. Protect inline LaTeX \( ... \)
    t = t.replace(/\\\((.+?)\\\)/g, (_, tex) => stash(`<span class="math-inline">${renderLatex(tex, false)}</span>`));
    // 3. Protect inline single $...$ (strict: no leading/trailing space, not purely digits/currency)
    t = t.replace(/(^|[^\w\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_, pre, tex) => pre + stash(`<span class="math-inline">${renderLatex(tex, false)}</span>`));
    // 3b. Protect markdown file:// links as clean compact filename pills (no raw file:/// URL clutter!)
    t = t.replace(/\[([^\]]+)\]\((file:\/\/[^\s)]+)\)/g, (_, label, furl) => {
      const cleanPath = furl.replace(/^file:\/\//, '');
      return stash(`<span class="file-ref" title="${esc(cleanPath)}">${esc(label)}</span>`);
    });
    t = esc(t);
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    t = t.replace(/(^|[^\*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    t = t.replace(/([✓✔])/g, '<span class="sg-ok">$1</span>');
    t = t.replace(/([✗✘])/g, '<span class="sg-err">$1</span>');
    t = t.replace(/(⚠)/g, '<span class="sg-warn">$1</span>');
    t = t.replace(/\x00ST(\d+)\x00/g, (_, id) => protectedSpans[Number(id)]);
    return t;
  };

  const isTableSep = (ln) => /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(ln);
  const splitCells = (ln) => ln.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    // Display math block: \[ ... \] (single or multi-line)
    if (trimmed.startsWith('\\[')) {
      if (trimmed.endsWith('\\]') && trimmed.length >= 4) {
        out.push(`<div class="math-block">${renderLatex(trimmed.slice(2, -2), true)}</div>`);
        i++; continue;
      }
      const mbuf = [trimmed.slice(2)];
      i++;
      while (i < lines.length) {
        const lt = lines[i].trim();
        if (lt.endsWith('\\]')) { mbuf.push(lt.slice(0, -2)); i++; break; }
        if (lt === '\\]') { i++; break; }
        mbuf.push(lines[i]); i++;
      }
      out.push(`<div class="math-block">${renderLatex(mbuf.join('\n'), true)}</div>`);
      continue;
    }

    // Display math block: $$ ... $$ (single or multi-line)
    if (trimmed.startsWith('$$')) {
      if (trimmed.endsWith('$$') && trimmed.length >= 4) {
        out.push(`<div class="math-block">${renderLatex(trimmed.slice(2, -2), true)}</div>`);
        i++; continue;
      }
      const mbuf = [trimmed.slice(2)];
      i++;
      while (i < lines.length) {
        const lt = lines[i].trim();
        if (lt.endsWith('$$')) { mbuf.push(lt.slice(0, -2)); i++; break; }
        if (lt === '$$') { i++; break; }
        mbuf.push(lines[i]); i++;
      }
      out.push(`<div class="math-block">${renderLatex(mbuf.join('\n'), true)}</div>`);
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim() || 'text';
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        buf.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      const codeStr = buf.join('\n');
      let copyBtn = '';
      if (collectCopy) {
        const cid = codeCopyStore.length;
        codeCopyStore.push(codeStr);
        copyBtn = `<button class="code-copy" onclick="copyText(codeCopyStore[${cid}],'已复制代码')">复制</button>`;
      }
      out.push(`<div class="code-block"><div class="code-hdr"><span>${esc(lang)}</span>${copyBtn}</div><pre>${highlightCode(codeStr, lang)}</pre></div>`);
      continue;
    }

    // Blank line
    if (!trimmed) { i++; continue; }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr>'); i++; continue;
    }

    // Heading
    const hm = raw.match(/^(#{1,4})\s+(.*)$/);
    if (hm) {
      const lvl = hm[1].length;
      out.push(`<h${lvl}>${inline(hm[2])}</h${lvl}>`); i++; continue;
    }

    // Table
    if (raw.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = splitCells(raw);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitCells(lines[i]));
        i++;
      }
      let th = '<thead><tr>' + headers.map(h => `<th>${inline(h)}</th>`).join('') + '</tr></thead>';
      let tb = '<tbody>' + rows.map(r => '<tr>' + headers.map((_, ci) => `<td>${inline(r[ci] || '')}</td>`).join('') + '</tr>').join('') + '</tbody>';
      out.push(`<div class="md-table-wrap"><table>${th}${tb}</table></div>`);
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(raw)) {
      const qbuf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qbuf.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      out.push('<blockquote>' + qbuf.map(inline).join('<br>') + '</blockquote>');
      continue;
    }

    // Unordered list (supports nested indentation cleanly)
    if (/^\s*[-*•]\s+/.test(raw)) {
      const baseIndent = (raw.match(/^(\s*)/) || ['',''])[1].length;
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const ind = (lines[i].match(/^(\s*)/) || ['',''])[1].length;
        const txt = inline(lines[i].replace(/^\s*[-*•]\s+/, ''));
        if (ind >= baseIndent + 2 && items.length) {
          const prev = items[items.length - 1];
          const sub = [];
          while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i]) && ((lines[i].match(/^(\s*)/) || ['',''])[1].length >= baseIndent + 2)) {
            sub.push('<li>' + inline(lines[i].replace(/^\s*[-*•]\s+/, '')) + '</li>');
            i++;
          }
          items[items.length - 1] = prev.replace(/<\/li>$/, '<ul>' + sub.join('') + '</ul></li>');
          continue;
        }
        items.push('<li>' + txt + '</li>');
        i++;
      }
      out.push('<ul>' + items.join('') + '</ul>');
      continue;
    }

    // Ordered list (supports nested bullet sub-items)
    if (/^\s*\d+[.)]\s+/.test(raw)) {
      const baseIndent = (raw.match(/^(\s*)/) || ['',''])[1].length;
      const items = [];
      while (i < lines.length) {
        if (/^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push('<li>' + inline(lines[i].replace(/^\s*\d+[.)]\s+/, '')) + '</li>');
          i++;
        } else if (items.length && /^\s*[-*•]\s+/.test(lines[i]) && ((lines[i].match(/^(\s*)/) || ['',''])[1].length >= baseIndent + 2)) {
          const sub = [];
          while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i]) && ((lines[i].match(/^(\s*)/) || ['',''])[1].length >= baseIndent + 2)) {
            sub.push('<li>' + inline(lines[i].replace(/^\s*[-*•]\s+/, '')) + '</li>');
            i++;
          }
          items[items.length - 1] = items[items.length - 1].replace(/<\/li>$/, '<ul>' + sub.join('') + '</ul></li>');
        } else {
          break;
        }
      }
      out.push('<ol>' + items.join('') + '</ol>');
      continue;
    }

    // Paragraph (preserve intentional single line breaks for ASCII diagrams / lists)
    const pbuf = [];
    while (
      i < lines.length && lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('\\[') &&
      !lines[i].trim().startsWith('$$') &&
      !lines[i].match(/^#{1,4}\s+/) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))
    ) {
      pbuf.push(lines[i]);
      i++;
    }
    // Heuristic: keep monospace box-drawing diagrams intact inside <pre>
    const joined = pbuf.join('\n');
    if (/[│├└┌┐┘─┬┴┼]/.test(joined) && pbuf.length >= 2) {
      out.push(`<div class="code-block"><pre>${esc(joined)}</pre></div>`);
    } else {
      out.push('<p>' + pbuf.map(inline).join('<br>') + '</p>');
    }
  }
  return out.join('\n');
}

async function apiGet(url) {
  const res = await fetch(url);
  if (res.status === 401) { window.location.href = '/login'; return null; }
  return await res.json();
}
async function apiCmd(cmd, args, nodeOverride, silent) {
  const p = currentPane();
  const node = nodeOverride || (p ? p.node_id : 'local');
  const res = await fetch('/api/command', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ai-panel' },
    body: JSON.stringify({ cmd, args, node })
  });
  if (res.status === 401) { window.location.href = '/login'; return null; }
  const data = await res.json();
  if (!res.ok || !data.ok) { if (!silent) toast(data.error || '操作失败', true); return data; }
  if (!silent) toast(data.message || '操作成功');
  return data;
}
function currentPane() {
  return allSessionPanes.find(p => p.remote_key === selectedKey) || panes.find(p => p.remote_key === selectedKey) || null;
}

function toggleKeypad(forceState) {
  keypadOpen = (typeof forceState === 'boolean') ? forceState : !keypadOpen;
  document.getElementById('keypadBar').classList.toggle('open', keypadOpen);
  document.getElementById('keypadToggleBtn').classList.toggle('btn-active', keypadOpen);
}
function toggleMoreMenu(e) { e.stopPropagation(); document.getElementById('moreMenu').classList.toggle('open'); }
function closeMoreMenu() { document.getElementById('moreMenu').classList.remove('open'); }
document.addEventListener('click', closeMoreMenu);

function pushNotif(pane, oldSt, newSt) {
  const label = STATE_LABEL[newSt] || newSt;
  const msg = `[${pane.node_id}] ${pane.session} (${pane.tool}): ${STATE_LABEL[oldSt]||oldSt} → ${label}`;
  notifHistory.unshift({ ts: Date.now()/1000, msg, status: newSt, key: pane.remote_key });
  if (notifHistory.length > 80) notifHistory.length = 80;
  unreadNotifs++; updateNotifBadge(); updateTabTitle(); toast(msg, newSt === 'error');
  if (soundNotifEnabled) playChime(newSt);
  if (browserNotifEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try { new Notification('ai-panel · ' + label, { body: msg }); } catch (e) {}
  }
}
function updateNotifBadge() {
  const el = document.getElementById('notifBadge');
  if (unreadNotifs > 0) { el.style.display = 'inline-block'; el.textContent = unreadNotifs > 99 ? '99+' : unreadNotifs; }
  else el.style.display = 'none';
}
function renderNotifHint() {
  const box = document.getElementById('notifHintBox');
  if (!box) return;
  const origin = window.location.origin;
  if (!window.isSecureContext) {
    box.innerHTML =
      `<div style="padding:8px 11px;border-radius:8px;border:1px solid rgba(251,191,36,.35);background:rgba(251,191,36,.08);color:var(--text-soft)">` +
      `<b>提示音与标签页角标已可直接工作（无需授权）</b>。<br>` +
      `当前地址 <code>${esc(origin)}</code> 是 HTTP（非 HTTPS 安全上下文），浏览器会自动拦截系统桌面通知。如需开启原生桌面通知，二选一：<br>` +
      `① Chrome/Edge 打开 <code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code>，填入 <code>${esc(origin)}</code> 设为 Enabled 并重启浏览器；<br>` +
      `② 用 SSH 端口转发 <code>ssh -L 8455:127.0.0.1:8455 &lt;开发机&gt;</code> 后访问 <code>http://localhost:8455</code>（localhost 天然允许通知）。` +
      `</div>`;
  } else if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
    box.innerHTML = `<div style="padding:8px 11px;border-radius:8px;border:1px solid rgba(248,113,113,.35);background:rgba(248,113,113,.08);color:var(--text-soft)">浏览器已拒绝该站点通知权限，请点击地址栏左侧图标 → 将「通知」改为「允许」。</div>`;
  } else {
    box.innerHTML = `已停用外部群机器人，所有任务完成 / 等待审批 / 异常提醒均在网页内闭环（含提示音与标题角标）。`;
  }
}
function toggleBrowserNotif() {
  if (typeof Notification === 'undefined' || !window.isSecureContext) {
    renderNotifHint();
    toast('HTTP 地址被浏览器禁止弹窗通知，请看弹窗内的 1 分钟开启方法（提示音已可用）', true);
    return;
  }
  if (Notification.permission === 'denied') {
    renderNotifHint();
    toast('请在浏览器地址栏左侧把「通知」改为允许', true);
    return;
  }
  if (browserNotifEnabled) {
    browserNotifEnabled = false; localStorage.setItem('aip_bnotif','0');
    updateNotifButtons(); return;
  }
  Notification.requestPermission().then(perm => {
    if (perm === 'granted') {
      browserNotifEnabled = true; localStorage.setItem('aip_bnotif','1');
      updateNotifButtons(); renderNotifHint();
      new Notification('ai-panel', { body: '桌面通知已开启' });
      toast('已开启桌面提醒');
    } else {
      renderNotifHint();
      toast('未授予通知权限（已保留提示音与标题角标提醒）', true);
    }
  });
}
function openNotifModal() {
  unreadNotifs = 0; updateNotifBadge(); updateTabTitle();
  updateNotifButtons(); renderNotifHint();
  const box = document.getElementById('notifList');
  box.innerHTML = notifHistory.length ? notifHistory.map(n => `<div class="ev-item" style="cursor:pointer" onclick="closeModals();selectPane('${esc(n.key)}')">
    <div class="ev-top"><span class="badge ${esc(n.status)}">${STATE_LABEL[n.status]||n.status}</span><span>${new Date(n.ts*1000).toLocaleTimeString()}</span></div><div>${esc(n.msg)}</div></div>`).join('')
    : '<div class="empty" style="padding:28px">暂无新通知</div>';
  document.getElementById('notifModal').classList.add('open');
}
function clearNotifs() { notifHistory = []; unreadNotifs = 0; updateNotifBadge(); updateTabTitle(); openNotifModal(); }

async function fetchNodes() {
  const data = await apiGet('/api/nodes');
  if (!data || !data.ok) return;
  nodes = data.nodes || []; hubUrl = data.hub_url || window.location.origin; agentToken = data.agent_token || ''; latestAgentVer = data.latest_agent_version || '';
  document.getElementById('nodeCount').textContent = nodes.filter(n => n.online).length;
  const sel = document.getElementById('nodeFilter'), prev = sel.value;
  setHtmlIfChanged(sel, '<option value="all">全部节点</option>' + nodes.map(n => `<option value="${esc(n.node_id)}">${esc(n.node_id)}${n.online?'':' (离线)'}</option>`).join(''));
  if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
  const nsel = document.getElementById('newNode'), nprev = nsel.value;
  setHtmlIfChanged(nsel, nodes.filter(n => n.online).map(n => `<option value="${esc(n.node_id)}">${esc(n.node_id)} (${esc(n.ip||n.hostname)})</option>`).join(''));
  if ([...nsel.options].some(o => o.value === nprev)) nsel.value = nprev;
}
function openNodesModal() {
  fetchNodes().then(() => {
    document.getElementById('nodesList').innerHTML = nodes.map(n => {
      const outdated = n.node_id !== 'local' && n.online && latestAgentVer && n.version && n.version !== latestAgentVer;
      const verTag = n.node_id === 'local' ? '' : ` · v${esc(n.version||'?')}`;
      const actBtn = outdated
        ? (n.version === '0.1.0'
            ? `<button class="btn btn-sm btn-warn" style="margin-left:8px" onclick="copyUpgradeCmd()">复制升级命令</button>`
            : `<button class="btn btn-sm" style="margin-left:8px" onclick="upgradeRemoteNode('${esc(n.node_id)}')">升级到 v${esc(latestAgentVer)}</button>`)
        : '';
      return `<div class="node-row">
      <div><span class="dot ${n.online?'online':'offline'}"></span> <b>${esc(n.node_id)}</b> <span style="color:var(--muted);margin-left:6px">${esc(n.hostname)} (${esc(n.ip||'-')})${verTag}</span></div>
      <div class="row" style="color:var(--muted)">pane: ${n.pane_count||0} · ${n.online?'在线':'离线'}${actBtn}</div></div>`;
    }).join('');
    document.getElementById('agentCmdBox').textContent =
      `curl -sS ${hubUrl}/agent/ai_panel_agent.py -o ai_panel_agent.py\nnohup python3 ai_panel_agent.py --hub ${hubUrl} --token ${agentToken} --node "$(hostname -s)" > agent.log 2>&1 &`;
    document.getElementById('a2aCmdBox').textContent =
      `# 列出全部机器上的可调用 Agent\n./bin/ai-panel a2a list\n# 同步调用远端会话并等待回复（替换节点名与会话名）\n./bin/ai-panel a2a ask "NODE_NAME::SESSION_NAME" "请帮我检查最新训练指标" --from "local::codex" --timeout 120\n# HTTP API 方式（任意语言 / 远端机器可用）\ncurl -sS --noproxy '*' -H "Authorization: Bearer ${agentToken}" ${hubUrl}/api/a2a/agents`;
    document.getElementById('nodesModal').classList.add('open');
  });
}
function copyAgentCmd() { copyText(document.getElementById('agentCmdBox').textContent, '已复制接入命令'); }
function copyUpgradeCmd() {
  const cmd = `pkill -f ai_panel_agent.py || true\ncurl -sS ${hubUrl}/agent/ai_panel_agent.py -o ai_panel_agent.py\nnohup python3 ai_panel_agent.py --hub ${hubUrl} --token ${agentToken} --node "$(hostname -s)" > agent.log 2>&1 &`;
  copyText(cmd, '已复制远端升级命令，请在远端机器执行');
}
async function upgradeRemoteNode(nodeId) {
  const d = await apiCmd('self_update', {}, nodeId);
  if (d && d.ok) { toast(`已触发 ${nodeId} 自动升级，约 3 秒后重连`); setTimeout(() => { fetchNodes(); openNodesModal(); }, 3500); }
}
function copyA2aCmd() { copyText(document.getElementById('a2aCmdBox').textContent, '已复制 A2A 示例'); }

async function fetchPanes() {
  const all = document.getElementById('includeAll').checked ? '1' : '0';
  const nf = document.getElementById('nodeFilter').value || 'all';
  const fullData = await apiGet(`/api/panes?include_all=1&node=${encodeURIComponent(nf)}`);
  if (!fullData || !fullData.ok) return;
  allSessionPanes = (fullData.panes || []).map(p => { p.node_id = p.node_id || 'local'; p.remote_key = p.remote_key || `${p.node_id}::${p.pane_id}`; return p; });
  const incoming = all === '1' ? allSessionPanes : allSessionPanes.filter(p => p.tracked !== false && p.status !== 'shell');
  const firstRun = prevStates.size === 0;
  for (const p of incoming) {
    const oldSt = prevStates.get(p.remote_key);
    if (!firstRun && oldSt && oldSt !== p.status) {
      if (p.status === 'waiting_input' || p.status === 'error' || (p.status === 'done' && (oldSt === 'running' || oldSt === 'waiting_input'))) {
        if (!p.muted) pushNotif(p, oldSt, p.status);
      }
    }
    prevStates.set(p.remote_key, p.status);
  }
  panes = incoming;
  const c = fullData.counts || {}, wc = c.waiting_input || 0, ec = c.error || 0;
  document.getElementById('cWait').textContent = wc;
  document.getElementById('cRun').textContent = c.running || 0;
  document.getElementById('cDone').textContent = c.done || 0;
  document.getElementById('cErr').textContent = ec;
  const ib = document.getElementById('inboxBadge');
  if (wc + ec > 0) { ib.style.display = 'inline-block'; ib.textContent = wc + ec; } else ib.style.display = 'none';
  if (selectedKey && !currentPane()) selectedKey = null;
  renderList(); updateDetailHeader();
}

function renderList() {
  const q = document.getElementById('searchInput').value.trim().toLowerCase();
  const sf = document.getElementById('statusFilter').value;
  const tf = document.getElementById('toolFilter').value;
  let items = panes.slice();
  if (sf === 'attention') items = items.filter(p => ['waiting_input','error','done'].includes(p.status));
  else if (sf !== 'all') items = items.filter(p => p.status === sf);
  if (tf !== 'all') items = items.filter(p => p.tool === tf);
  if (q) items = items.filter(p => (p.session||'').toLowerCase().includes(q) || (p.node_id||'').toLowerCase().includes(q) || (p.title||'').toLowerCase().includes(q) || (p.cwd||'').toLowerCase().includes(q));
  items.sort((a, b) => (PRIO[a.status] ?? 9) - (PRIO[b.status] ?? 9) || a.node_id.localeCompare(b.node_id) || a.session.localeCompare(b.session));
  const box = document.getElementById('sessionList');
  if (!items.length) { setHtmlIfChanged(box, '<div style="text-align:center;color:var(--muted);padding:28px 10px;font-size:13px">没有匹配的会话</div>'); return; }
  const html = items.map(p => {
    const active = p.remote_key === selectedKey ? ' active' : '';
    const sibCount = allSessionPanes.filter(x => x.node_id === p.node_id && x.session === p.session).length;
    const subTag = sibCount > 1 ? `<span class="tool-tag">⧉${sibCount}窗</span>` : '';
    return `<div class="card${active}" onclick="selectPane('${esc(p.remote_key)}')">
      <div class="card-top"><span class="sess-name">${esc(p.session)}</span><span class="badge ${esc(p.status)}"><span class="dot ${esc(p.status)}"></span>${STATE_LABEL[p.status]||p.status}</span></div>
      <div class="card-meta"><span class="${p.node_id!=='local'?'node-tag remote':'node-tag'}">${esc(p.node_id)}</span><span class="tool-tag" data-tool="${esc(p.tool)}">${esc(p.tool)}</span>${subTag}<span>${fmtAge(p.status_since)}${p.muted?' · 静音':''}</span></div>
      ${p.title ? `<div class="card-title">${esc(p.title)}</div>` : ''}
    </div>`;
  }).join('');
  setHtmlIfChanged(box, html);
}

function mobileBackToList() {
  document.body.classList.remove('mobile-detail');
}
window.addEventListener('resize', () => {
  if (window.innerWidth > 860) document.body.classList.remove('mobile-detail');
});

function selectPane(key) {
  const changed = selectedKey !== key;
  selectedKey = key;
  if (window.innerWidth <= 860) document.body.classList.add('mobile-detail');
  const p = currentPane();
  if (changed && p) {
    forceTailBottom = true; lastRenderedTailKey = ''; lastRenderedTailHtml = '';
    lastTranscriptKey = ''; lastTranscriptSig = ''; lastEventsSig = ''; activeDiffFile = '';
    histIdx = -1; histDraft = ''; histItems = [];
    lastTranscriptPrompts = []; activePromptIdx = -1; pendingJumpIdx = null; lastPromptsSig = '';
    currentInteractivePrompt = null; lastInteractiveSig = ''; renderInteractivePrompt(null);
    const mb = document.getElementById('modelPickBtn'); if (mb) mb.textContent = '模型';
    // Smart unified default view: reading-first Markdown chat for Codex, Claude, AND agy on ALL nodes!
    // Auto-open terminal when waiting for approval / trust prompt so user can confirm immediately.
    const preferChat = ['codex', 'claude', 'agy'].includes(p.tool) && p.status !== 'waiting_input';
    activeTab = preferChat ? 'transcript' : 'tail';
    // Auto-show keypad if waiting for approval or in terminal mode.
    toggleKeypad(p.status === 'waiting_input' || activeTab === 'tail');
  }
  renderList(); updateDetailHeader(); renderPromptOutline(); updateComposerQueuePill(); switchTab(activeTab, true);
  fetchSkillsForCurrent(); fetchToolInfo();
}

function renderSubwinBar() {
  const p = currentPane(), box = document.getElementById('subwinTabs');
  if (!p) { setHtmlIfChanged(box, ''); return; }
  const sibs = allSessionPanes.filter(x => x.node_id === p.node_id && x.session === p.session)
    .sort((a,b) => (a.window_index||0)-(b.window_index||0) || (a.pane_index||0)-(b.pane_index||0));
  if (sibs.length <= 1) { setHtmlIfChanged(box, ''); return; }
  setHtmlIfChanged(box, sibs.map(s => `<div class="sw-tab${s.remote_key===selectedKey?' active':''}" onclick="selectPane('${esc(s.remote_key)}')"><span class="dot ${esc(s.status)}"></span>w${s.window_index||1}.p${s.pane_index||1} ${esc(s.tool)}</div>`).join(''));
}

function updateDetailHeader() {
  const p = currentPane();
  const empty = document.getElementById('noSelect'), wrap = document.getElementById('detailWrap');
  if (!p) { empty.style.display = 'flex'; wrap.style.display = 'none'; const ap = document.getElementById('asidePrompts'); if (ap) ap.style.display = 'none'; return; }
  empty.style.display = 'none'; wrap.style.display = 'flex';
  document.getElementById('dSession').textContent = p.session;
  const b = document.getElementById('dBadge'); b.className = 'badge ' + p.status;
  b.innerHTML = `<span class="dot ${esc(p.status)}"></span>${STATE_LABEL[p.status]||p.status}`;
  const dtEl = document.getElementById('dTool'); dtEl.textContent = p.tool; dtEl.setAttribute('data-tool', p.tool);
  const dn = document.getElementById('dNode'); dn.textContent = p.node_id;
  dn.className = p.node_id !== 'local' ? 'node-tag remote' : 'node-tag';
  document.getElementById('dMeta').textContent = `${p.target} · ${p.cwd||'-'}`;
  const mb = document.getElementById('muteBtn');
  mb.textContent = p.muted ? '取消静音' : '静音';
  mb.style.display = p.node_id === 'local' ? 'block' : 'none';
  renderSubwinBar();
}

function switchTab(tab, fromSelect) {
  activeTab = tab;
  document.querySelectorAll('.tab').forEach(el => el.classList.toggle('active', el.dataset.tab === tab));
  document.getElementById('transcriptBox').style.display = tab === 'transcript' ? 'flex' : 'none';
  document.getElementById('tailPre').style.display = tab === 'tail' ? 'block' : 'none';
  document.getElementById('gitDiffBox').style.display = tab === 'git_diff' ? 'block' : 'none';
  document.getElementById('toolInfoBox').style.display = tab === 'tool_info' ? 'block' : 'none';
  document.getElementById('eventsBox').style.display = tab === 'events' ? 'block' : 'none';
  document.getElementById('queueBox').style.display = tab === 'queue' ? 'block' : 'none';
  document.getElementById('termControls').style.display = tab === 'tail' ? 'flex' : 'none';
  document.getElementById('viewerArea').classList.toggle('term-mode', tab === 'tail');
  if (!fromSelect && tab === 'tail') toggleKeypad(true);
  refreshActiveTab();
  setTimeout(updateJumpPill, 80);
}

function applyDisplayMode() {
  const pre = document.getElementById('tailPre'), btn = document.getElementById('fitBtn'), viewer = document.getElementById('viewerArea');
  if (displayMode === 'wrap') {
    pre.classList.add('wrap'); pre.style.fontSize = '12.5px'; btn.textContent = '自动折行'; btn.classList.add('btn-active');
  } else if (displayMode === 'raw') {
    pre.classList.remove('wrap'); pre.style.fontSize = '12.5px'; btn.textContent = '原始 1:1'; btn.classList.remove('btn-active');
  } else {
    pre.classList.remove('wrap'); btn.textContent = '自适应'; btn.classList.add('btn-active');
    if (lastPaneCols > 0 && viewer) {
      const avail = Math.max(320, viewer.clientWidth - 32);
      const sz = Math.max(9.0, Math.min(13.0, avail / (lastPaneCols * 0.605)));
      pre.style.fontSize = sz.toFixed(1) + 'px';
    }
  }
}
function cycleDisplayMode() {
  displayMode = displayMode === 'wrap' ? 'fit' : (displayMode === 'fit' ? 'raw' : 'wrap');
  applyDisplayMode();
}
window.addEventListener('resize', () => { if (displayMode === 'fit') applyDisplayMode(); });

function enhanceTerminalHtml(html) {
  return html ? html.replace(/((?:↓\s*)?Back to bottom(?:\s*·\s*esc)?)/gi, '<span class="term-link" onclick="sendKey(\'esc\',true)" title="点击发送 Esc 回到最新">$1</span>') : '';
}
function copyPlainTail() { if (lastPlainTail) copyText(lastPlainTail, '已复制终端文本'); }

async function fetchTail(isPoll) {
  const p = currentPane(); if (!p) return;
  if (isPoll && tailBusy) return;
  const key = p.remote_key, seq = ++tailReqSeq; tailBusy = true;
  const lines = document.getElementById('tailLines').value;
  try {
    const data = await apiGet(`/api/tail?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&lines=${lines}`);
    if (!data || seq !== tailReqSeq || selectedKey !== key) return;
    const pre = document.getElementById('tailPre'), dim = document.getElementById('dimBadge'), v = document.getElementById('viewerArea');
    const wasNearBottom = isViewerNearBottom(), prevScrollTop = v.scrollTop;
    if (data.ok) {
      lastPlainTail = data.text || ''; lastPaneCols = data.pane_width || 0;
      currentAltScreen = !!data.alternate_on; currentScrolledHint = !!data.scrolled_hint;
      renderInteractivePrompt(parseInteractivePromptClient(lastPlainTail));
      const nextHtml = data.html ? enhanceTerminalHtml(data.html) : esc(data.text || '(暂无输出)');
      const changed = (key !== lastRenderedTailKey) || (nextHtml !== lastRenderedTailHtml);
      if (changed) { pre.innerHTML = nextHtml; lastRenderedTailKey = key; lastRenderedTailHtml = nextHtml; }
      applyDisplayMode();
      dim.textContent = (data.pane_width && data.pane_height) ? `${data.pane_width}×${data.pane_height}${data.alternate_on?' · 全屏':''}` : '';
      if (changed || forceTailBottom) {
        if (forceTailBottom || (document.getElementById('autoScroll').checked && !data.scrolled_hint && wasNearBottom)) v.scrollTop = v.scrollHeight;
        else v.scrollTop = prevScrollTop;
        forceTailBottom = false;
      }
      updateJumpPill();
    } else {
      currentAltScreen = false; currentScrolledHint = false;
      pre.textContent = '读取失败: ' + (data.error || ''); lastRenderedTailHtml = ''; dim.textContent = '';
    }
  } finally { if (seq === tailReqSeq) tailBusy = false; }
}

document.getElementById('viewerArea').addEventListener('wheel', (e) => {
  if (activeTab !== 'tail' || !currentAltScreen || Math.abs(e.deltaY) < 12) return;
  const v = e.currentTarget;
  if ((e.deltaY < 0 && v.scrollTop > 2) || (e.deltaY > 0 && v.scrollTop + v.clientHeight < v.scrollHeight - 2)) return;
  e.preventDefault();
  if (wheelLock) return;
  wheelLock = true;
  sendKey(e.deltaY < 0 ? 'pgup' : 'pgdn', true).finally(() => setTimeout(() => { wheelLock = false; }, 220));
}, { passive: false });

function fmtTok(n) {
  const v = Number(n || 0);
  if (!v) return '0';
  if (v >= 1000000) return (v / 1000000).toFixed(1) + 'M';
  if (v >= 1000) return (v / 1000).toFixed(1) + 'k';
  return String(v);
}
function fmtElapsedIso(isoStr, fallbackTsSec) {
  let start = 0;
  if (isoStr) {
    const t = Date.parse(isoStr);
    if (!Number.isNaN(t)) start = t / 1000;
  }
  if (!start && fallbackTsSec) start = Number(fallbackTsSec);
  if (!start) return '';
  const s = Math.max(0, Math.floor(Date.now() / 1000 - start));
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm' + (s % 60) + 's';
  return Math.floor(s / 3600) + 'h' + Math.floor((s % 3600) / 60) + 'm';
}
function panePendingQueue(p) {
  if (!p || p.node_id !== 'local') return [];
  return pendingQueueItems.filter(it => it.target === p.pane_id || it.target === p.session || it.session === p.session);
}
function updateComposerQueuePill() {
  const pill = document.getElementById('composerQueuePill');
  if (!pill) return;
  const p = currentPane();
  const cnt = p ? panePendingQueue(p).length : 0;
  if (cnt > 0) { pill.style.display = 'inline-flex'; pill.textContent = `暂存 ${cnt}`; }
  else { pill.style.display = 'none'; }
}

async function fetchTranscript(manual) {
  const p = currentPane(); if (!p) return;
  if (!manual && transcriptBusy) return;
  const key = p.remote_key, seq = ++transcriptReqSeq;
  transcriptBusy = true;
  const box = document.getElementById('transcriptBox'), v = document.getElementById('viewerArea');
  const isNew = key !== lastTranscriptKey;
  if (isNew) { actDetailsOpen = false; lastTranscriptUserMsgs = []; lastTranscriptPrompts = []; activePromptIdx = -1; lastPromptsSig = ''; renderPromptOutline(); box.innerHTML = `<div class="msg-card"><div class="skel" style="width:28%"></div><div class="skel" style="width:92%"></div><div class="skel" style="width:84%"></div><div class="skel" style="width:65%"></div></div>`; }
  let data = null;
  try {
    const url = `/api/transcript?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}&limit=80`;
    data = await apiGet(url);
  } finally {
    if (seq === transcriptReqSeq) transcriptBusy = false;
  }
  if (!data || seq !== transcriptReqSeq || selectedKey !== key) return;
  if (!data.ok) { box.innerHTML = `<div class="empty">${esc(data.error||'读取失败')}</div>`; return; }
  const msgs = data.messages || [];
  lastTranscriptUserMsgs = msgs.filter(m => m.role === 'user' && (m.text||'').trim()).map(m => m.text.trim()).slice(-20).reverse();
  const nextPrompts = [];
  let pNum = 0;
  msgs.forEach((m, idx) => {
    const raw = (m.text || '').trim();
    if (m.role === 'user' && raw) {
      pNum++;
      nextPrompts.push({ idx, num: pNum, text: raw, ts: m.ts || '' });
    }
  });
  lastTranscriptPrompts = nextPrompts.reverse();
  renderPromptOutline();
  // Clear optimistic user bubble once the real message appears or after 30s.
  if (optimisticMsg && optimisticMsg.key === key) {
    const matched = msgs.slice(-4).some(m => m.role === 'user' && (m.text||'').trim() === optimisticMsg.text.trim());
    if (matched || (Date.now() - optimisticMsg.ts) > 30000) optimisticMsg = null;
  }
  const act = data.live_activity || null;
  const ls = data.live_status || null;
  if (ls && ls.interactive_prompt) {
    renderInteractivePrompt(ls.interactive_prompt);
  } else if (p.node_id !== 'local') {
    probeInteractivePromptFromTail(p);
  } else {
    renderInteractivePrompt(null);
  }
  const optActive = !!(optimisticMsg && optimisticMsg.key === key);
  const showAct = !!((act && act.active) || p.status === 'running' || (ls && ls.status_line) || optActive);
  const qItems = panePendingQueue(p);
  const meta = data.meta || {};
  const tok = meta.tokens || (act && act.last_tokens) || null;
  if (!data.available && !msgs.length && !optActive) {
    const isOldAgent = p.node_id !== 'local' && String(data.message || '').includes('远端节点暂请');
    const emptyHtml = isOldAgent
      ? `<div class="empty" style="padding:36px;flex-direction:column;gap:12px;text-align:center"><div style="color:var(--heading);font-weight:600">远端节点 ${esc(p.node_id)} 仍在运行旧版 ai_panel_agent.py（v0.1.0）</div><div style="font-size:12.5px;color:var(--muted);max-width:520px;line-height:1.6">Hub 已支持远端「对话」功能（最新 v${esc(latestAgentVer||'0.2.2')}）。请在远端机器执行一次升级命令（升级后后续支持网页一键更新）：</div><div class="row" style="gap:8px"><button class="btn btn-primary" onclick="copyUpgradeCmd()">复制远端升级命令</button><button class="btn" onclick="switchTab('tail')">先看「终端」视图</button></div></div>`
      : `<div class="empty" style="padding:36px;flex-direction:column;gap:10px"><div>${esc(data.message||'暂无结构化对话记录')}</div><button class="btn btn-primary" onclick="switchTab('tail')">切换到「终端」视图</button></div>`;
    if (lastTranscriptSig !== emptyHtml) { box.innerHTML = emptyHtml; lastTranscriptSig = emptyHtml; }
    lastTranscriptKey = key; return;
  }
  if (!msgs.length && !showAct && !qItems.length && !optActive) {
    const emptyHtml = `<div class="empty" style="padding:36px;flex-direction:column;gap:10px"><div>${esc(data.message||'暂无结构化对话记录')}</div><button class="btn btn-primary" onclick="switchTab('tail')">切换到「终端」视图</button></div>`;
    if (lastTranscriptSig !== emptyHtml) { box.innerHTML = emptyHtml; lastTranscriptSig = emptyHtml; }
    lastTranscriptKey = key; return;
  }
  const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
  const actSig = act ? `${act.active?1:0}|${act.tool_count||0}|${act.current_tool||''}|${act.last_update_at||''}|${(act.thinking||'').slice(0,40)}` : 'none';
  const lsSig = ls ? `${ls.status_line||''}|${(ls.live_preview||[]).join('\n')}` : '';
  const optSig = optActive ? `${optimisticMsg.ts}:${optimisticMsg.state}` : '';
  const qSig = qItems.map(it => `${it.id}:${(it.text||'').length}:${(it.text||'').slice(0,24)}`).join('|');
  const tokSig = tok ? `${tok.input||0}/${tok.output||0}/${tok.cache||0}` : '';
  const sig = `${key}|${p.status}|${data.source_file||''}|${msgs.length}|${lastMsg?(lastMsg.text||'').length:0}|${lastMsg?(lastMsg.tools||[]).length:0}|${actSig}|${lsSig}|${optSig}|${qSig}|${meta.model||''}|${tokSig}`;
  if (!manual && !isNew && sig === lastTranscriptSig) return;

  const prevDet = box.querySelector('details.activity-line');
  if (prevDet) actDetailsOpen = !!prevDet.open;
  const wasNearBottom = isViewerNearBottom(), prevScrollTop = v.scrollTop;
  msgCopyStore = []; codeCopyStore = [];
  const metaParts = [`${data.message_count||msgs.length} 条`];
  if (meta.model) metaParts.push(esc(meta.model));
  const mbEl = document.getElementById('modelPickBtn');
  if (mbEl) {
    const sm = String(meta.model || '').split(' · ')[0];
    mbEl.textContent = sm ? `模型 · ${sm.length>18?sm.slice(0,16)+'…':sm}` : '模型';
  }
  if (tok && (tok.input || tok.output)) {
    metaParts.push(`${fmtTok(tok.input)} / ${fmtTok(tok.output)} tok`);
  }
  const hdr = `<div class="chat-meta-bar"><div class="meta-line">${metaParts.join('<span class="meta-sep">·</span>')}</div><button class="meta-link" onclick="switchTab('tail')">终端</button></div>`;
  const cards = msgs.map((m, idx) => {
    const isUser = m.role === 'user';
    const mid = msgCopyStore.length; msgCopyStore.push(m.text || '');
    const ts = m.ts ? new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    let toolHtml = '';
    if (m.tools && m.tools.length) {
      const tcnt = m.tool_count || m.tools.length;
      toolHtml = `<details class="tool-fold"><summary>已调用 ${tcnt} 个工具</summary><div class="tool-list">${m.tools.map(t => `<div title="${esc(t)}">${esc(t)}</div>`).join('')}</div></details>`;
    }
    const longUser = isUser && (m.text||'').length > 280;
    const bodyHtml = m.text ? renderMarkdownRich(m.text, !isUser) : '';
    const wrappedBody = longUser
      ? `<div id="um_s_${idx}" class="md-view">${renderMarkdownRich(m.text.slice(0,220)+'…', false)}</div><div id="um_f_${idx}" class="md-view" style="display:none">${bodyHtml}</div><button class="user-fold-btn" onclick="toggleUserFold(${idx},this)">展开</button>`
      : (bodyHtml ? `<div class="md-view">${bodyHtml}</div>` : '');
    const footHtml = m.text ? `<div class="msg-foot">${ts ? `<span>${esc(ts)}</span>` : ''}<button class="msg-copy" onclick="copyText(msgCopyStore[${mid}],'已复制')">复制</button></div>` : '';
    const msgIdAttr = isUser ? ` id="umsg_${idx}" data-msg-idx="${idx}"` : '';
    return `<div${msgIdAttr} class="msg-card${isUser?' user':''}">${toolHtml}${wrappedBody}${footHtml}</div>`;
  }).join('');

  let optHtml = '';
  if (optActive) {
    optHtml = `<div class="msg-card user optimistic"><div class="md-view">${renderMarkdownRich(optimisticMsg.text, false)}</div><div class="msg-opt-tag">${esc(optimisticMsg.state || '已发送，等待响应…')}</div></div>`;
  }

  let actHtml = '';
  const isActuallyRunning = p.status === 'running' || p.status === 'waiting_input' || optActive;
  const statusLine = (ls && ls.status_line) ? ls.status_line : '';
  const previewLines = (ls && Array.isArray(ls.live_preview)) ? ls.live_preview : [];
  const thinkingTxt = (isActuallyRunning && act && act.thinking) ? act.thinking : '';
  if (isActuallyRunning || (act && act.tool_count > 0) || statusLine) {
    const tc = (act && act.tool_count) || 0;
    const cur = (act && act.current_tool) || '';
    const recent = (act && act.recent_tools) || [];
    const elapsed = isActuallyRunning ? fmtElapsedIso(act && act.started_at, p.status_since) : '';
    const title = isActuallyRunning
      ? (p.status === 'waiting_input' ? '等待确认' : (tc > 0 ? `正在执行 · ${tc} 步` : '等待响应…'))
      : (p.status === 'done' ? `近期工具 · ${tc} 步` : `上次停在 · ${tc} 步`);
    const dotCls = p.status === 'waiting_input' ? 'dot waiting_input' : (isActuallyRunning ? 'dot running' : 'dot idle');
    const primaryDetail = statusLine || cur;
    const curHtml = primaryDetail ? `<span class="activity-cur" title="${esc(primaryDetail)}">${esc(primaryDetail)}</span>` : '';
    const elHtml = elapsed ? `<span class="activity-elapsed">${esc(elapsed)}</span>` : '';
    const thinkHtml = thinkingTxt ? `<div class="activity-thinking">${esc(thinkingTxt)}</div>` : '';
    const prevHtml = (isActuallyRunning && previewLines.length)
      ? `<div class="activity-preview">${previewLines.map(ln => `<div title="${esc(ln)}">${esc(ln)}</div>`).join('')}</div>`
      : '';
    if (recent.length) {
      actHtml = `<details class="activity-line"${actDetailsOpen?' open':''}><summary class="activity-summary"><span class="${dotCls}"></span><span>${esc(title)}</span>${curHtml}${elHtml}</summary>${thinkHtml}${prevHtml}<div class="tool-list">${recent.map(t => `<div title="${esc(t)}">${esc(t)}</div>`).join('')}</div></details>`;
    } else if (isActuallyRunning || statusLine) {
      actHtml = `<div class="activity-line"><div class="activity-summary" style="cursor:default"><span class="${dotCls}"></span><span>${esc(title)}</span>${curHtml}${elHtml}</div>${thinkHtml}${prevHtml}</div>`;
    }
  }

  let qHtml = '';
  if (qItems.length) {
    qHtml = qItems.map(it => `<div class="queue-inline-card">
      <div class="queue-inline-head">
        <span>暂存 #${it.id}</span>
        <span>
          <button class="queue-inline-act" onclick="openEditQueueModal(${it.id})">编辑</button>
          <button class="queue-inline-act" onclick="sendQueueNow(${it.id})">立即发送</button>
          <button class="queue-inline-act danger" onclick="dropQueue(${it.id})">取消</button>
        </span>
      </div>
      <div class="queue-inline-text">${esc(it.text)}</div>
    </div>`).join('');
  }

  box.setAttribute('data-tool', String(data.tool || p.tool || 'agy').toLowerCase());
  box.innerHTML = hdr + cards + optHtml + actHtml + qHtml;
  lastTranscriptKey = key; lastTranscriptSig = sig;
  if (pendingJumpIdx !== null) {
    const targetIdx = pendingJumpIdx;
    pendingJumpIdx = null;
    requestAnimationFrame(() => scrollToPromptNode(targetIdx));
  } else if (isNew || optActive || (document.getElementById('autoScroll').checked && wasNearBottom)) {
    v.scrollTop = v.scrollHeight;
  } else {
    v.scrollTop = prevScrollTop;
  }
  updateJumpPill();
  syncActivePromptOnScroll();
}

function togglePromptsPanel() {
  promptsPanelOpen = !promptsPanelOpen;
  try { localStorage.setItem('ai_panel_prompts_open', promptsPanelOpen ? '1' : '0'); } catch (_) {}
  lastPromptsSig = '';
  renderPromptOutline();
}
function renderPromptOutline() {
  const wrap = document.getElementById('asidePrompts');
  const list = document.getElementById('promptList');
  const cnt = document.getElementById('promptCount');
  const chev = document.getElementById('promptChev');
  if (!wrap || !list || !cnt || !chev) return;
  const p = currentPane();
  if (!p) { wrap.style.display = 'none'; return; }
  wrap.style.display = 'flex';
  wrap.classList.toggle('collapsed', !promptsPanelOpen);
  chev.textContent = promptsPanelOpen ? '▾' : '▸';
  cnt.textContent = String(lastTranscriptPrompts.length);
  const sig = `${p.remote_key}|${promptsPanelOpen?1:0}|${lastTranscriptPrompts.map(x => `${x.idx}:${x.text.length}:${x.text.slice(0,16)}`).join('|')}`;
  if (sig === lastPromptsSig) { renderPromptOutlineActive(); return; }
  lastPromptsSig = sig;
  if (!lastTranscriptPrompts.length) {
    list.innerHTML = '<div class="aside-prompts-empty">暂无提问记录</div>';
    return;
  }
  list.innerHTML = lastTranscriptPrompts.map(it => {
    const preview = it.text.replace(/\s+/g, ' ').trim();
    const ts = it.ts ? new Date(it.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    const act = it.idx === activePromptIdx ? ' active' : '';
    return `<button class="prompt-item${act}" data-prompt-idx="${it.idx}" onclick="jumpToPrompt(${it.idx})" title="${esc(it.text.slice(0, 600))}"><span class="prompt-idx">#${it.num}</span><span class="prompt-body"><span class="prompt-text">${esc(preview)}</span>${ts ? `<span class="prompt-time">${esc(ts)}</span>` : ''}</span></button>`;
  }).join('');
}
function renderPromptOutlineActive() {
  const list = document.getElementById('promptList');
  if (!list) return;
  list.querySelectorAll('.prompt-item').forEach(el => {
    el.classList.toggle('active', Number(el.dataset.promptIdx) === activePromptIdx);
  });
}
function jumpToPrompt(idx) {
  const p = currentPane(); if (!p) return;
  activePromptIdx = idx;
  forceTailBottom = false;
  renderPromptOutlineActive();
  if (window.innerWidth <= 860) document.body.classList.add('mobile-detail');
  if (activeTab !== 'transcript') {
    pendingJumpIdx = idx;
    switchTab('transcript');
    if (document.getElementById('umsg_' + idx)) {
      pendingJumpIdx = null;
      requestAnimationFrame(() => scrollToPromptNode(idx));
    }
    return;
  }
  scrollToPromptNode(idx);
}
function scrollToPromptNode(idx) {
  const el = document.getElementById('umsg_' + idx);
  if (!el) return;
  forceTailBottom = false;
  activePromptIdx = idx;
  renderPromptOutlineActive();
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.classList.remove('jump-flash');
  void el.offsetWidth;
  el.classList.add('jump-flash');
  setTimeout(updateJumpPill, 220);
}
let _promptSyncRaf = 0;
function syncActivePromptOnScroll() {
  if (activeTab !== 'transcript' || !lastTranscriptPrompts.length) return;
  if (_promptSyncRaf) return;
  _promptSyncRaf = requestAnimationFrame(() => {
    _promptSyncRaf = 0;
    const v = document.getElementById('viewerArea');
    if (!v) return;
    const vTop = v.getBoundingClientRect().top + 52;
    let bestIdx = lastTranscriptPrompts[lastTranscriptPrompts.length - 1].idx;
    for (let i = lastTranscriptPrompts.length - 1; i >= 0; i--) {
      const it = lastTranscriptPrompts[i];
      const el = document.getElementById('umsg_' + it.idx);
      if (!el) continue;
      if (el.getBoundingClientRect().top <= vTop) bestIdx = it.idx;
    }
    if (bestIdx !== activePromptIdx) {
      activePromptIdx = bestIdx;
      renderPromptOutlineActive();
    }
  });
}
function toggleUserFold(idx, btn) {
  const s = document.getElementById('um_s_'+idx), f = document.getElementById('um_f_'+idx);
  const open = f.style.display === 'none';
  s.style.display = open ? 'none' : 'block'; f.style.display = open ? 'block' : 'none';
  btn.textContent = open ? '收起' : '展开';
}

async function fetchGitDiff(filePath) {
  const p = currentPane(); if (!p) return;
  if (typeof filePath === 'string') activeDiffFile = filePath;
  const box = document.getElementById('gitDiffBox');
  box.innerHTML = '<div style="color:var(--muted);padding:12px">检查 Git 变更中...</div>';
  const data = await apiGet(`/api/git_diff?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}&file=${encodeURIComponent(activeDiffFile)}`);
  if (!data || !data.ok) { box.innerHTML = `<div class="empty">${esc((data&&data.error)||'读取失败')}</div>`; return; }
  if (!data.is_git) { box.innerHTML = `<div class="empty">${esc(data.message||'非 Git 仓库')}</div>`; return; }
  const files = data.files || [];
  let html = `<div class="info-sec"><div class="row" style="flex-wrap:wrap;justify-content:space-between;margin-bottom:8px">
    <div><span class="tool-tag" style="background:rgba(56,189,248,.16);color:#7dd3fc">branch: ${esc(data.branch)}</span><span style="font-size:12px;color:var(--muted);margin-left:8px">${esc(data.repo_root)} · ${files.length} 个变更</span></div>
    <button class="btn" onclick="fetchGitDiff('')">全部 diff</button></div>`;
  if (files.length) html += `<div class="row" style="flex-wrap:wrap;gap:5px">` + files.map(f => `<span class="diff-file${f.path===activeDiffFile?' active':''}" onclick="fetchGitDiff('${esc(f.path).replace(/'/g,"\\'")}')"><b style="color:var(--wait)">${esc(f.status)}</b>${esc(f.path)}</span>`).join('') + `</div>`;
  html += `</div>`;
  if (data.stat) html += `<pre class="ev-item" style="font-family:ui-monospace,monospace;white-space:pre;overflow-x:auto">${esc(data.stat)}</pre>`;
  if (!data.diff || !data.diff.trim()) html += '<div class="empty" style="padding:28px">工作区干净</div>';
  else {
    html += `<div class="diff-code">` + data.diff.split('\n').map(ln => {
      let cls = 'dl';
      if (ln.startsWith('diff --git')||ln.startsWith('--- ')||ln.startsWith('+++ ')) cls += ' dl-hdr';
      else if (ln.startsWith('@@')) cls += ' dl-hunk';
      else if (ln.startsWith('+')) cls += ' dl-add';
      else if (ln.startsWith('-')) cls += ' dl-del';
      return `<span class="${cls}">${esc(ln)}</span>`;
    }).join('') + `</div>`;
    if (data.truncated) html += '<div style="color:var(--wait);font-size:12px;margin-top:6px">内容超过 60KB 已截断</div>';
  }
  box.innerHTML = html;
}

async function fetchEvents() {
  const p = currentPane();
  const q = p && p.node_id === 'local' ? '&pane_id=' + encodeURIComponent(p.pane_id) : '';
  const data = await apiGet('/api/events?limit=60' + q);
  if (!data || !data.ok) return;
  const items = data.events || [], sig = items.length ? `${p?p.remote_key:''}|${items[0].id}|${items.length}` : 'empty';
  if (sig === lastEventsSig) return; lastEventsSig = sig;
  document.getElementById('eventsBox').innerHTML = items.length ? items.map(e => `<div class="ev-item"><div class="ev-top"><span>[${esc(e.kind)}] ${esc(e.old_status)} → ${esc(e.new_status)} (${esc(e.source)})</span><span>${new Date((e.ts||0)*1000).toLocaleTimeString()}</span></div><div style="white-space:pre-wrap;color:#dbe7f8">${esc((e.message||'').slice(0,400))}</div></div>`).join('') : '<div class="empty">暂无事件</div>';
}
const QUEUE_STATUS_LABEL = { pending: '排队中', sent: '已发送', failed: '失败', cancelled: '已取消' };
function setQueueScope(sc) {
  queueScope = sc === 'current' ? 'current' : 'all';
  renderQueueBox();
}
function renderQueueBox() {
  const box = document.getElementById('queueBox');
  if (!box) return;
  const p = currentPane();
  const visible = (queueScope === 'current' && p && p.node_id === 'local')
    ? queueItemsAll.filter(it => it.target === p.pane_id || it.target === p.session || it.session === p.session)
    : queueItemsAll;
  const pendCnt = visible.filter(it => it.status === 'pending').length;
  const histCnt = visible.length - pendCnt;
  const toolbar = `<div class="queue-toolbar">
    <div class="row" style="gap:6px">
      <button class="btn btn-sm${queueScope==='current'?' btn-active':''}" onclick="setQueueScope('current')">当前会话</button>
      <button class="btn btn-sm${queueScope==='all'?' btn-active':''}" onclick="setQueueScope('all')">全部会话</button>
      <span style="font-size:11.5px;color:var(--muted);margin-left:4px">排队 ${pendCnt} · 历史 ${histCnt}</span>
    </div>
    <button class="btn btn-sm" onclick="clearQueueHistory()" ${histCnt?'':'disabled'}>清空历史</button>
  </div>`;
  const body = visible.length ? visible.map(it => {
    const st = it.status || 'pending';
    const ts = it.sent_at || it.created_at;
    const acts = st === 'pending'
      ? `<span class="row" style="gap:4px"><button class="btn btn-sm" onclick="openEditQueueModal(${it.id})">编辑</button><button class="btn btn-sm" onclick="sendQueueNow(${it.id})">立即发送</button><button class="btn btn-sm btn-danger" onclick="dropQueue(${it.id})">取消</button></span>`
      : `<span style="font-size:11px;color:var(--muted)">${ts ? new Date(ts*1000).toLocaleTimeString() : ''}</span>`;
    const meta = [it.session || it.target, it.tool || '', it.source || ''].filter(Boolean).join(' · ');
    const note = (st !== 'pending' && it.result) ? `<div style="font-size:11px;color:var(--muted);margin-top:4px">${esc(it.result)}</div>` : '';
    return `<div class="ev-item">
      <div class="ev-top">
        <span class="row" style="gap:6px;flex-wrap:wrap"><span class="q-status ${esc(st)}">${QUEUE_STATUS_LABEL[st]||esc(st)}</span><span>#${it.id}</span><span>${esc(meta)}</span></span>
        ${acts}
      </div>
      <div style="white-space:pre-wrap;word-break:break-word;color:var(--text-soft)">${esc(it.text)}</div>
      ${note}
    </div>`;
  }).join('') : '<div class="empty" style="padding:28px">暂无队列记录</div>';
  setHtmlIfChanged(box, toolbar + body);
}
async function fetchQueue() {
  const data = await apiGet('/api/queue?status=all');
  if (!data || !data.ok) return;
  queueItemsAll = data.items || [];
  pendingQueueItems = queueItemsAll.filter(it => it.status === 'pending');
  document.getElementById('qCount').textContent = pendingQueueItems.length;
  updateComposerQueuePill();
  const qSig = queueItemsAll.map(it => `${it.id}:${it.status}:${(it.text||'').length}:${(it.text||'').slice(0,24)}`).join('|');
  renderQueueBox();
  if (qSig !== lastQueueSig) {
    lastQueueSig = qSig;
    if (selectedKey && activeTab === 'transcript') fetchTranscript(false);
  }
}
async function fetchSkillsForCurrent() {
  const p = currentPane(); if (!p) return;
  const t = ['claude','codex','agy','agent'].includes(p.tool) ? p.tool : '';
  if (!t) { skillCache = { commands:[], skills:[], tool:p.tool }; document.getElementById('skillBadgeCount').textContent='0'; document.getElementById('quickCmds').innerHTML=''; return; }
  const data = await apiGet(`/api/skills?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(t)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}`);
  if (!data || !data.ok || !data.data) return;
  skillCache = { tool: t, commands: data.data.commands || [], skills: data.data.skills || [] };
  document.getElementById('skillBadgeCount').textContent = String(skillCache.commands.length + skillCache.skills.length);
  document.getElementById('quickCmds').innerHTML = skillCache.commands.slice(0, 5).map(c => `<button class="btn btn-sm" style="font-size:11px;font-family:ui-monospace,monospace" title="${esc(c.desc)}" onclick="insertCommand('${esc(c.cmd)} ')">${esc(c.cmd)}</button>`).join('');
}
async function fetchToolInfo() {
  const p = currentPane(); if (!p) return;
  const data = await apiGet(`/api/tool_info?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}`);
  if (!data || !data.ok || !data.data) return;
  toolInfoCache = data.data;
  document.getElementById('toolShortcuts').innerHTML = (toolInfoCache.shortcuts||[]).map(s => `<button class="kbtn tool" title="${esc(s.desc||'')}" onclick="sendKey('${esc(s.key)}')">${esc(s.label)}</button>`).join('');
  let h = '';
  if ((toolInfoCache.extra_launch_hints||[]).length) h += `<div class="info-sec"><h4>快捷启动命令</h4><div class="row" style="flex-wrap:wrap">` + toolInfoCache.extra_launch_hints.map(x => `<button class="btn" onclick="insertCommand('${esc(x.cmd)}')">${esc(x.label)}: <code>${esc(x.cmd)}</code></button>`).join('') + `</div></div>`;
  if ((toolInfoCache.plans||[]).length) h += `<div class="info-sec"><h4>Claude Plans (${toolInfoCache.plans.length}) — 点击预览</h4>` + toolInfoCache.plans.map(pl => `<div class="ev-item" style="cursor:pointer" onclick="openArtifact('claude_plan','${esc(pl.name)}','')"><div class="ev-top"><b style="color:var(--accent)">${esc(pl.name)}</b><span>预览</span></div><div style="color:#cbd5e1">${esc(pl.preview)}</div></div>`).join('') + `</div>`;
  if ((toolInfoCache.subagents||[]).length) h += `<div class="info-sec"><h4>Claude 子 Agent (${toolInfoCache.subagents.length})</h4>` + toolInfoCache.subagents.map(sa => `<div class="ev-item"><div class="ev-top"><b>${esc(sa.id)}</b><span>${esc(sa.type)}</span></div><div style="color:var(--muted)">${esc(sa.project)}</div></div>`).join('') + `</div>`;
  if ((toolInfoCache.sessions||[]).length) h += `<div class="info-sec"><h4>Claude 会话 (${toolInfoCache.sessions.length})</h4>` + toolInfoCache.sessions.map(s => `<div class="ev-item"><div class="ev-top"><b>${esc(s.name)}</b><span>${esc(s.status)} · v${esc(s.version)}</span></div><div style="color:var(--muted)">${esc(s.cwd)}</div></div>`).join('') + `</div>`;
  if ((toolInfoCache.models||[]).length) h += `<div class="info-sec"><h4>Codex 可用模型</h4><div class="row" style="flex-wrap:wrap">` + toolInfoCache.models.map(m => `<span class="tool-tag" style="padding:3px 7px;font-size:11.5px;text-transform:none">${esc(m)}</span>`).join('') + `</div></div>`;
  if ((toolInfoCache.recent_prompts||[]).length) h += `<div class="info-sec"><h4>Codex 近期指令（点击填入）</h4>` + toolInfoCache.recent_prompts.map(rp => `<div class="ev-item" style="cursor:pointer" onclick="insertCommand('${esc(rp.text).replace(/'/g,'')}')">${esc(rp.text)}</div>`).join('') + `</div>`;
  if ((toolInfoCache.conversations||[]).length) h += `<div class="info-sec"><h4>agy 最近对话与 Artifacts</h4>` + toolInfoCache.conversations.map(c => `<div class="ev-item"><div class="ev-top"><b>${esc(c.short_id)}</b><span>${esc(c.id)}</span></div><div class="row" style="flex-wrap:wrap;gap:5px;margin-top:4px">${(c.artifacts||[]).length ? c.artifacts.map(a => `<button class="btn" style="padding:2px 7px;font-size:11px" onclick="openArtifact('agy_artifact','${esc(a)}','${esc(c.id)}')">${esc(a)}</button>`).join('') : '<span style="color:var(--muted)">(无 .md 产物)</span>'}</div></div>`).join('') + `</div>`;
  document.getElementById('toolInfoBox').innerHTML = h || '<div class="empty">当前工具暂无额外元数据</div>';
}

async function openArtifact(kind, name, convId) {
  const data = await apiGet(`/api/artifact?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}&conv_id=${encodeURIComponent(convId||'')}`);
  if (!data || !data.ok) { toast((data&&data.error)||'读取失败', true); return; }
  lastMdRaw = data.content || ''; mdShowRaw = false; codeCopyStore = [];
  document.getElementById('mdTitle').textContent = name + (data.truncated?' (已截断)':'');
  document.getElementById('mdRendered').innerHTML = renderMarkdownRich(lastMdRaw, true);
  document.getElementById('mdRaw').textContent = lastMdRaw;
  document.getElementById('mdRendered').style.display = 'block';
  document.getElementById('mdRaw').style.display = 'none';
  document.getElementById('mdToggleBtn').textContent = '源码';
  document.getElementById('mdModal').classList.add('open');
}
function toggleMdRaw() { mdShowRaw = !mdShowRaw; document.getElementById('mdRendered').style.display = mdShowRaw?'none':'block'; document.getElementById('mdRaw').style.display = mdShowRaw?'block':'none'; document.getElementById('mdToggleBtn').textContent = mdShowRaw?'渲染预览':'源码'; }
function copyMdRaw() { copyText(lastMdRaw, '已复制 Markdown'); }

async function openInboxModal() {
  document.getElementById('inboxModal').classList.add('open');
  const body = document.getElementById('inboxBody');
  const urgent = allSessionPanes.filter(p => p.status === 'waiting_input' || p.status === 'error');
  if (!urgent.length) { body.innerHTML = '<div class="empty" style="padding:36px">当前所有节点均无待审批或异常会话</div>'; return; }
  body.innerHTML = '<div style="color:var(--muted);padding:12px">加载上下文...</div>';
  const cards = await Promise.all(urgent.map(async p => {
    const t = await apiGet(`/api/tail?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&lines=12`);
    const ctxHtml = (t && t.ok && t.html) ? t.html : esc((t && t.text) || p.last_summary || '');
    const id = 'ib_' + p.remote_key.replace(/[^a-zA-Z0-9_]/g,'_');
    return `<div class="inbox-card${p.status==='error'?' err':''}">
      <div class="row" style="justify-content:space-between;flex-wrap:wrap"><div class="row"><span class="badge ${esc(p.status)}">${STATE_LABEL[p.status]||p.status}</span><b>${esc(p.session)}</b><span class="node-tag${p.node_id!=='local'?' remote':''}">${esc(p.node_id)}</span><span class="tool-tag">${esc(p.tool)}</span></div><button class="btn" onclick="closeModals();selectPane('${esc(p.remote_key)}')">打开</button></div>
      <div class="inbox-pre">${ctxHtml}</div>
      <div class="row" style="flex-wrap:wrap;gap:5px"><button class="btn btn-ok" onclick="inboxApprove('${esc(p.node_id)}','${esc(p.pane_id)}','y')">批准 y</button><button class="btn btn-warn" onclick="inboxApprove('${esc(p.node_id)}','${esc(p.pane_id)}','n')">拒绝 n</button><button class="kbtn" onclick="inboxKey('${esc(p.node_id)}','${esc(p.pane_id)}','1')">1</button><button class="kbtn" onclick="inboxKey('${esc(p.node_id)}','${esc(p.pane_id)}','2')">2</button><button class="kbtn" onclick="inboxKey('${esc(p.node_id)}','${esc(p.pane_id)}','enter')">Enter</button><button class="btn btn-danger" onclick="inboxKey('${esc(p.node_id)}','${esc(p.pane_id)}','c-c')">Ctrl-C</button><input class="input" id="${id}" placeholder="快速回复..." style="flex:1;min-width:130px;padding:4px 8px"><button class="btn btn-primary" onclick="inboxSend('${esc(p.node_id)}','${esc(p.pane_id)}','${id}')">发送</button></div>
    </div>`;
  }));
  body.innerHTML = cards.join('');
}
async function inboxApprove(n,p,d){ await apiCmd('approve',{target:p,decision:d},n); setTimeout(async()=>{await fetchPanes();openInboxModal();},450); }
async function inboxKey(n,p,k){ await apiCmd('send_key',{target:p,key:k},n,true); setTimeout(async()=>{await fetchPanes();openInboxModal();},350); }
async function inboxSend(n,p,id){ const txt=(document.getElementById(id)||{}).value||''; if(!txt.trim())return; await apiCmd('send',{target:p,text:txt,force:true},n); setTimeout(async()=>{await fetchPanes();openInboxModal();},500); }

const TERM_OVERLAY_CMDS = new Set(['/status','/usage','/cost','/context','/mcp','/memory','/permissions','/approvals','/resume','/rewind','/skills','/hooks','/model']);
let cachedModels = [];
function openNativeSlashInTerm(cmdTxt) {
  const p = currentPane(); if (!p) return;
  closeModals(); closeAc();
  switchTab('tail', true);
  toggleKeypad(true);
  apiCmd('send', { target: p.pane_id, text: cmdTxt, queue: false }).then(() => {
    fastPollUntil = Date.now() + 8000;
    setTimeout(() => fetchTail(false), 320);
    setTimeout(() => fetchTail(false), 900);
  });
}
async function openModelModal() {
  const p = currentPane(); if (!p) return;
  document.getElementById('modelModalTitle').textContent = `切换模型 · ${p.session} (${p.tool.toUpperCase()})`;
  document.getElementById('customModelInput').value = '';
  const body = document.getElementById('modelListBody');
  const hint = document.getElementById('modelCurHint');
  body.innerHTML = '<div style="color:var(--muted);padding:12px">读取可用模型中...</div>';
  document.getElementById('modelModal').classList.add('open');
  const data = await apiGet(`/api/models?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}`);
  if (!data || !data.ok) { body.innerHTML = `<div class="empty">${esc((data&&data.error)||'读取失败')}</div>`; return; }
  const cur = data.current_model || '';
  const curEff = (data.current_effort || '').toLowerCase();
  const eff = data.current_effort ? ` · ${data.current_effort}` : '';
  hint.textContent = (cur ? `当前模型：${cur}${eff} · ` : '') + (data.note || '');
  const effBox = document.getElementById('effortPickerBox');
  const effList = data.available_efforts || [];
  if (effBox && effList.length) {
    const modeLabel = data.effort_mode === 'direct'
      ? '点击直接发送 /effort 切换'
      : (data.effort_mode === 'model_suffix' ? '自动切换同系列模型变体' : '点击打开原生 /model 菜单选档位');
    effBox.style.display = 'block';
    effBox.innerHTML = `<div class="effort-head"><span><b style="color:var(--heading)">Effort（推理强度）</b>${curEff?` · 当前 ${esc(curEff)}`:''}</span><span style="font-size:11px">${modeLabel}</span></div>`
      + `<div class="effort-pills">${effList.map(lv => `<button type="button" class="effort-pill${lv.toLowerCase()===curEff?' active':''}" onclick="applySwitchEffort('${esc(lv)}')">${esc(lv)}</button>`).join('')}</div>`;
  } else if (effBox) {
    effBox.style.display = 'none';
  }
  cachedModels = data.models || [];
  body.innerHTML = cachedModels.length
    ? cachedModels.map((m, i) => {
        const isCur = cur && m.id.toLowerCase() === cur.toLowerCase();
        const effTag = (m.efforts && m.efforts.length) ? `<span style="font-size:10.5px;color:var(--muted)">${esc(m.efforts.join(' / '))}</span>` : '';
        return `<div class="model-row${isCur?' active':''}" onclick="selectModelAt(${i})">
          <div style="min-width:0;flex:1">
            <div class="model-name">${esc(m.label)} ${isCur?'<span class="tool-tag" style="margin-left:4px">当前</span>':''}</div>
            ${(m.desc || effTag) ? `<div class="model-desc">${esc(m.desc)}${m.desc&&effTag?' · ':''}${effTag}</div>` : ''}
          </div>
          <button type="button" class="btn btn-sm${isCur?'':' btn-primary'}">${isCur?'已选':'切换'}</button>
        </div>`;
      }).join('')
    : '<div class="empty" style="padding:24px">未检测到本地模型列表，可在上方输入模型名或点击「在终端打开 /model」</div>';
}
async function selectModelAt(idx) {
  const m = cachedModels[idx]; if (!m) return;
  await applySwitchModel(m.id);
}
async function switchCustomModel() {
  const v = (document.getElementById('customModelInput').value || '').trim();
  if (!v) { toast('请输入模型名', true); return; }
  await applySwitchModel(v);
}
async function applySwitchEffort(eff) {
  const p = currentPane(); if (!p) return;
  const d = await apiCmd('switch_effort', { target: p.pane_id, effort: eff });
  if (d && d.ok) {
    closeModals();
    fastPollUntil = Date.now() + 8000;
    if (d.open_terminal) {
      switchTab('tail', true);
      toggleKeypad(true);
      setTimeout(() => fetchTail(false), 320);
      setTimeout(() => fetchTail(false), 900);
    } else {
      setTimeout(() => { fetchPanes(); refreshActiveTab(); }, 500);
    }
  }
}
async function applySwitchModel(modelId) {
  const p = currentPane(); if (!p) return;
  const d = await apiCmd('switch_model', { target: p.pane_id, model: modelId });
  if (d && d.ok) {
    closeModals();
    fastPollUntil = Date.now() + 8000;
    const mb = document.getElementById('modelPickBtn');
    if (mb) mb.textContent = `模型 · ${modelId.length>18?modelId.slice(0,16)+'…':modelId}`;
    setTimeout(() => { fetchPanes(); refreshActiveTab(); }, 500);
  }
}
async function openStatusModal() {
  const p = currentPane(); if (!p) return;
  document.getElementById('statusModalTitle').textContent = `状态与用量 · ${p.session} (${p.tool.toUpperCase()})`;
  const body = document.getElementById('statusModalBody');
  body.innerHTML = '<div style="color:var(--muted);padding:12px">读取会话指标中...</div>';
  document.getElementById('statusModal').classList.add('open');
  const d = await apiGet(`/api/cli_status?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}`);
  if (!d || !d.ok) { body.innerHTML = `<div class="empty">${esc((d&&d.error)||'读取失败')}</div>`; return; }
  const lt = d.last_tokens || {}, tt = d.total_tokens || {};
  const modelLabel = d.model ? (d.model + (d.effort ? ` · ${d.effort}` : '')) : '未知';
  const ctxHtml = d.context_window > 0
    ? `<div class="stat-box"><div class="k">上下文窗口占用</div><div class="v">${d.context_used_pct}%</div><div style="font-size:11px;color:var(--muted);margin-top:2px">${fmtTok(d.context_used)} / ${fmtTok(d.context_window)}</div><div class="ctx-bar"><div style="width:${Math.min(100, d.context_used_pct||0)}%"></div></div></div>`
    : '';
  const totHtml = (tt.total || tt.input || tt.output)
    ? `<div class="stat-box"><div class="k">会话累计 Token</div><div class="v">${fmtTok(tt.total || ((tt.input||0)+(tt.output||0)))}</div><div style="font-size:11px;color:var(--muted);margin-top:2px">输入 ${fmtTok(tt.input)} · 输出 ${fmtTok(tt.output)}${tt.cache?` · 缓存 ${fmtTok(tt.cache)}`:''}</div></div>`
    : '';
  const qBtns = (d.quick_commands || []).map(c => `<button class="btn btn-sm" title="${esc(c.desc)}" onclick="${c.cmd==='/diff'?"closeModals();switchTab('git_diff')":`openNativeSlashInTerm('${esc(c.cmd)}')`}">${esc(c.cmd)}</button>`).join('');
  body.innerHTML = `<div class="stat-grid">
      <div class="stat-box"><div class="k">当前状态</div><div class="v">${esc(STATE_LABEL[d.pane_status||p.status]||p.status)}</div><div style="font-size:11px;color:var(--muted);margin-top:2px">${esc(p.node_id)} · ${esc(p.tool)}</div></div>
      <div class="stat-box"><div class="k">当前模型</div><div class="v" style="font-size:12.5px">${esc(modelLabel)}</div><div style="margin-top:6px"><button class="btn btn-sm" onclick="openModelModal()">切换模型</button></div></div>
      <div class="stat-box"><div class="k">最近调用 Token</div><div class="v">${fmtTok(lt.input)} / ${fmtTok(lt.output)}</div><div style="font-size:11px;color:var(--muted);margin-top:2px">输入 / 输出${lt.cache?` · 缓存 ${fmtTok(lt.cache)}`:''}</div></div>
      ${totHtml}${ctxHtml}
    </div>
    <div style="font-size:11.5px;color:var(--muted);margin-bottom:10px;word-break:break-all">目录：${esc(d.cwd||p.cwd||'-')}${d.source_file?` · 记录：${esc(d.source_file)}`:''}</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:6px">在原生终端中一键运行（自动切到「终端」视图并展开方向键）：</div>
    <div class="row" style="flex-wrap:wrap;gap:6px">${qBtns}</div>`;
}
function handleSmartSlash(rawTxt) {
  const t = (rawTxt || '').trim();
  const tl = t.toLowerCase();
  if (tl === '/model' || tl === '/effort') { openModelModal(); return true; }
  if (tl === '/status' || tl === '/usage' || tl === '/cost') { openStatusModal(); return true; }
  if (tl === '/diff') { closeModals(); switchTab('git_diff'); return true; }
  if (TERM_OVERLAY_CMDS.has(tl)) { openNativeSlashInTerm(t); return true; }
  return false;
}

function insertCommand(txt){ const ta=document.getElementById('sendText'); ta.value=txt; autoSizeComposer(); ta.focus(); closeAc(); }
async function sendDirectCommand(txt){
  if (handleSmartSlash(txt)) return;
  const p=currentPane(); if(!p)return; closeModals(); closeAc();
  const d=await apiCmd('send',{target:p.pane_id,text:txt,queue:document.getElementById('queueSend').checked});
  if(d&&d.ok) setTimeout(()=>{fetchPanes();refreshActiveTab();},350);
}
function openSkillsModal(){ const p=currentPane(); if(!p)return; document.getElementById('skillsTitle').textContent=`${p.tool.toUpperCase()} 命令与 Skills (${p.node_id})`; document.getElementById('skillSearch').value=''; document.getElementById('skillsModal').classList.add('open'); renderSkillsModal(); }
function switchSkillTab(tab){ activeSkillTab=tab; document.getElementById('skTabCmd').classList.toggle('btn-active',tab==='commands'); document.getElementById('skTabSk').classList.toggle('btn-active',tab==='skills'); renderSkillsModal(); }
function renderSkillsModal(){
  const q=document.getElementById('skillSearch').value.trim().toLowerCase(), box=document.getElementById('skillsBody');
  const list=activeSkillTab==='commands'?skillCache.commands:skillCache.skills;
  const f=q?list.filter(it=>((it.cmd||it.invoke||'')+' '+(it.desc||'')).toLowerCase().includes(q)):list;
  box.innerHTML=f.length?f.map(it=>{const inv=it.cmd||it.invoke;return `<div class="skill-row"><div class="skill-main"><div><span class="skill-name">${esc(inv)}</span>${it.source?`<span class="tool-tag" style="margin-left:5px">${esc(it.source)}</span>`:''}</div><div class="skill-desc" title="${esc(it.desc)}">${esc(it.desc)}</div></div><div class="row"><button class="btn" onclick="closeModals();insertCommand('${esc(inv)} ')">填入</button><button class="btn btn-primary" onclick="sendDirectCommand('${esc(inv)}')">发送</button></div></div>`;}).join(''):'<div class="empty" style="padding:24px">无匹配结果</div>';
}
function updateAutocomplete(){
  const val=document.getElementById('sendText').value, pop=document.getElementById('acPop');
  if((!val.startsWith('/')&&!val.startsWith('$'))||val.includes('\n')||val.includes(' ')){pop.classList.remove('open');return;}
  const q=val.slice(1).toLowerCase();
  const all=[...skillCache.commands.map(c=>({inv:c.cmd,desc:c.desc})),...skillCache.skills.map(s=>({inv:s.invoke,desc:s.desc}))].filter(it=>!q||it.inv.toLowerCase().includes(q)||it.desc.toLowerCase().includes(q)).slice(0,12);
  if(!all.length){pop.classList.remove('open');return;}
  pop.innerHTML=all.map(it=>`<div class="ac-item" onclick="insertCommand('${esc(it.inv)} ')"><span class="ac-cmd">${esc(it.inv)}</span><span class="ac-desc">${esc(it.desc)}</span></div>`).join('');
  pop.classList.add('open');
}
function closeAc(){ document.getElementById('acPop').classList.remove('open'); }
function refreshActiveTab(){
  if(activeTab==='transcript') fetchTranscript(true);
  else if(activeTab==='tail') fetchTail(false);
  else if(activeTab==='git_diff') fetchGitDiff('');
  else if(activeTab==='tool_info') fetchToolInfo();
  else if(activeTab==='events') fetchEvents();
  else if(activeTab==='queue') fetchQueue();
}
async function sendPrompt(){
  const p=currentPane(); if(!p)return;
  const ta=document.getElementById('sendText'), txt=ta.value;
  if(!txt.trim()){toast('请输入指令',true);return;}
  closeAc();
  const wantQueue = document.getElementById('queueSend').checked;
  if (!wantQueue && handleSmartSlash(txt)) { pushPromptHistory(p.remote_key, txt); ta.value=''; autoSizeComposer(); histIdx=-1; return; }
  if (!wantQueue && activeTab === 'transcript') {
    optimisticMsg = { key: p.remote_key, text: txt, ts: Date.now(), state: '发送中…' };
    lastTranscriptSig = '';
    fetchTranscript(true);
  }
  const d=await apiCmd('send',{target:p.pane_id,text:txt,queue:wantQueue});
  if(d&&d.ok){
    pushPromptHistory(p.remote_key, txt);
    histIdx = -1; histDraft = ''; histItems = [];
    ta.value=''; autoSizeComposer(); forceTailBottom=true;
    if(d.queued) {
      optimisticMsg = null;
      toast(`已暂存为 #${d.queue_id}，可编辑、取消或立即发送`);
    } else {
      if (optimisticMsg && optimisticMsg.key === p.remote_key) optimisticMsg.state = '已送达，等待响应…';
      fastPollUntil = Date.now() + 10000;
    }
    await fetchQueue();
    fetchPanes();
    if(activeTab==='transcript') fetchTranscript(true);
    else if(activeTab==='tail') setTimeout(()=>fetchTail(false),180);
    else if(activeTab==='queue') renderQueueBox();
  } else {
    optimisticMsg = null;
    if(activeTab==='transcript') fetchTranscript(true);
  }
}
async function sendApprove(dec){ const p=currentPane(); if(!p)return; await apiCmd('approve',{target:p.pane_id,decision:dec}); setTimeout(()=>{fetchPanes();refreshActiveTab();},300); }
async function sendCancel(){ const p=currentPane(); if(!p)return; await apiCmd('cancel',{target:p.pane_id}); setTimeout(()=>{fetchPanes();refreshActiveTab();},300); }
async function sendKey(k, silent){ const p=currentPane(); if(!p)return; await apiCmd('send_key',{target:p.pane_id,key:k},null,!!silent); setTimeout(()=>fetchTail(false),180); }
async function toggleMute(){ const p=currentPane(); if(!p)return; await apiCmd(p.muted?'unmute':'mute',{target:p.session}); fetchPanes(); }
let editingQueueId = 0;
function openEditQueueModal(id) {
  const it = queueItemsAll.find(x => Number(x.id) === Number(id));
  if (!it) { toast('未找到待编辑消息', true); return; }
  editingQueueId = Number(it.id);
  document.getElementById('editQueueIdTag').textContent = '#' + editingQueueId;
  const ta = document.getElementById('editQueueText');
  ta.value = it.text || '';
  document.getElementById('editQueueModal').classList.add('open');
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 20);
}
async function submitEditQueue(sendNow) {
  if (!editingQueueId) return;
  const txt = (document.getElementById('editQueueText').value || '').trim();
  if (!txt) { toast('消息内容不能为空', true); return; }
  const qid = editingQueueId;
  const d = await apiCmd('edit_queue', { id: qid, text: txt }, 'local');
  if (!d || !d.ok) return;
  if (sendNow) {
    const s = await apiCmd('send_queue_now', { id: qid }, 'local');
    if (s && s.ok) toast(`已保存并发送 #${qid}`);
  }
  editingQueueId = 0;
  closeModals();
  await fetchQueue();
  fetchPanes();
  if (activeTab === 'transcript') fetchTranscript(true);
}
document.getElementById('editQueueText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    submitEditQueue(false);
  }
});
async function dropQueue(id){ await apiCmd('drop_queue',{id},'local'); await fetchQueue(); if(activeTab==='transcript') fetchTranscript(true); }
async function sendQueueNow(id){ const d=await apiCmd('send_queue_now',{id},'local'); if(d&&d.ok) toast(`已立即发送 #${id}`); await fetchQueue(); fetchPanes(); if(activeTab==='transcript') fetchTranscript(true); }
async function clearQueueHistory(){ await apiCmd('clear_queue_history',{},'local'); await fetchQueue(); }

const FOLDER_ICO = '<svg class="ico" viewBox="0 0 24 24"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
const FILE_ICO = '<svg class="ico" style="width:12px;height:12px" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
let dirState = { targetInputId: 'newCwd', node: 'local', path: '', parent: '', home: '', dirs: [], crumbs: [] };
function fmtBytes(n) {
  const v = Number(n || 0);
  if (v < 1024) return v + 'B';
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + 'K';
  if (v < 1024 * 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + 'M';
  return (v / (1024 * 1024 * 1024)).toFixed(1) + 'G';
}
function openDirPicker(inputId, nodeSelectId) {
  const p = currentPane();
  const node = nodeSelectId ? ((document.getElementById(nodeSelectId)||{}).value || 'local') : ((p && p.node_id) || 'local');
  dirState.targetInputId = inputId || 'newCwd';
  dirState.node = node;
  const tag = document.getElementById('dirNodeTag');
  if (tag) { tag.textContent = node; tag.className = node !== 'local' ? 'node-tag remote' : 'node-tag'; }
  toggleDirMkdir(false);
  const seed = ((document.getElementById(dirState.targetInputId)||{}).value || '').trim();
  document.getElementById('dirModal').classList.add('open');
  loadDirPicker(seed);
}
function closeDirPicker() {
  document.getElementById('dirModal').classList.remove('open');
  toggleDirMkdir(false);
}
async function loadDirPicker(path) {
  const grid = document.getElementById('dirGrid');
  const filesBox = document.getElementById('dirFiles');
  grid.innerHTML = '<div style="color:var(--muted);font-size:12px;padding:8px">读取目录中...</div>';
  const showHidden = document.getElementById('dirShowHidden').checked ? '1' : '0';
  const qs = `node=${encodeURIComponent(dirState.node)}&path=${encodeURIComponent(path||'')}&show_hidden=${showHidden}`;
  const data = await apiGet('/api/list_dir?' + qs);
  if (!data || !data.ok) {
    const errMsg = (data && data.error) || '读取目录失败';
    grid.innerHTML = `<div style="color:var(--err);font-size:12px;padding:8px">${esc(errMsg)}</div>`;
    if (path) toast(errMsg, true);
    return;
  }
  dirState.path = data.path || '';
  dirState.parent = data.parent || '';
  dirState.home = data.home || '';
  dirState.dirs = data.dirs || [];
  dirState.crumbs = data.breadcrumbs || [];
  document.getElementById('dirPathInput').value = dirState.path;
  document.getElementById('dirFootPath').textContent = dirState.path;
  document.getElementById('dirFootPath').title = dirState.path;
  document.getElementById('dirUpBtn').disabled = !dirState.parent;
  const crumbsEl = document.getElementById('dirCrumbs');
  crumbsEl.innerHTML = dirState.crumbs.map((c, i) => {
    const isLast = i === dirState.crumbs.length - 1;
    const sep = i > 0 ? '<span class="dir-crumb-sep">/</span>' : '';
    const lbl = c.label === '/' ? '/' : esc(c.label);
    return `${sep}<button type="button" class="dir-crumb${isLast?' active':''}" onclick="openCrumbAt(${i})">${lbl}</button>`;
  }).join('');
  const dirs = dirState.dirs;
  document.getElementById('dirDirCount').textContent = data.truncated ? `${dirs.length}/${data.dir_count||dirs.length}` : String(dirs.length);
  grid.innerHTML = dirs.length
    ? dirs.map((d, i) => `<button type="button" class="dir-btn" title="${esc(d.path)}" onclick="openDirAt(${i})">${FOLDER_ICO}<span class="dir-name">${esc(d.name)}</span>${d.is_git?'<span class="dir-git">git</span>':''}</button>`).join('')
    : '<div style="color:var(--muted);font-size:12px;padding:10px 4px">（当前目录无子目录）</div>';
  const files = data.files || [];
  document.getElementById('dirFileCount').textContent = String(data.file_count != null ? data.file_count : files.length);
  filesBox.innerHTML = files.length
    ? files.map(f => `<span class="dir-file-chip" title="${esc(f.name)} (${fmtBytes(f.size)})">${FILE_ICO}<span class="fn">${esc(f.name)}</span><span class="fs">${fmtBytes(f.size)}</span></span>`).join('')
    : '<span style="color:var(--muted);font-size:12px">（无文件或已隐藏）</span>';
}
function openDirAt(idx) { const d = dirState.dirs[idx]; if (d) loadDirPicker(d.path); }
function openCrumbAt(idx) { const c = dirState.crumbs[idx]; if (c) loadDirPicker(c.path); }
function dirJumpUp() { if (dirState.parent) loadDirPicker(dirState.parent); }
function dirJumpHome() { loadDirPicker(''); }
function dirJumpInput() { loadDirPicker(document.getElementById('dirPathInput').value.trim()); }
function selectDirPickerCurrent() {
  if (!dirState.path) { toast('请先选择一个有效目录', true); return; }
  const inp = document.getElementById(dirState.targetInputId);
  if (inp) inp.value = dirState.path;
  closeDirPicker();
  toast('已选择目录: ' + dirState.path);
}
function toggleDirMkdir(force) {
  const row = document.getElementById('dirMkdirRow');
  if (!row) return;
  const open = typeof force === 'boolean' ? force : !row.classList.contains('open');
  row.classList.toggle('open', open);
  if (open) {
    const inp = document.getElementById('dirNewName');
    inp.value = '';
    setTimeout(() => inp.focus(), 20);
  }
}
async function submitDirMkdir() {
  const name = (document.getElementById('dirNewName').value || '').trim();
  if (!name) { toast('请输入新目录名称', true); return; }
  const res = await apiCmd('mkdir', { parent: dirState.path, name }, dirState.node);
  if (res && res.ok) {
    toggleDirMkdir(false);
    loadDirPicker(res.path || dirState.path);
  }
}

function closeModals(){ document.querySelectorAll('.modal-bg').forEach(m=>m.classList.remove('open')); }
function openNewModal(){ fetchNodes().then(()=>{document.getElementById('newModal').classList.add('open');document.getElementById('newName').focus();}); }
function openSubwinModal(mode){ const p=currentPane(); if(!p)return; subwinMode=mode; document.getElementById('subwinTitle').textContent=mode==='split_h'?'左右分屏':mode==='split_v'?'上下分屏':'新建子窗口'; document.getElementById('swNameWrap').style.display=mode==='new_window'?'block':'none'; document.getElementById('swName').value=''; document.getElementById('swCwd').value=p.cwd||''; document.getElementById('subwinModal').classList.add('open'); }
function openRenameModal(){ const p=currentPane(); if(!p)return; document.getElementById('renameInput').value=p.session; document.getElementById('renameModal').classList.add('open'); document.getElementById('renameInput').focus(); }
function openKillModal(){ const p=currentPane(); if(!p)return; document.getElementById('killNode').textContent=p.node_id; document.getElementById('killName').textContent=p.session; document.getElementById('killModal').classList.add('open'); }
async function submitNewSession(){ const node=document.getElementById('newNode').value||'local'; const d=await apiCmd('new_session',{name:document.getElementById('newName').value.trim(),tool:document.getElementById('newTool').value,cwd:document.getElementById('newCwd').value.trim()},node); if(d&&d.ok){closeModals();document.getElementById('newName').value='';setTimeout(fetchPanes,700);} }
async function submitSubwin(){ const p=currentPane(); if(!p)return; const tool=document.getElementById('swTool').value, cwd=document.getElementById('swCwd').value.trim(); const d=subwinMode==='new_window'?await apiCmd('new_window',{session:p.session,window_name:document.getElementById('swName').value.trim(),tool,cwd}):await apiCmd('split_pane',{target:p.pane_id,direction:subwinMode==='split_v'?'v':'h',tool,cwd}); if(d&&d.ok){closeModals();setTimeout(async()=>{await fetchPanes();if(d.pane_id)selectPane(`${p.node_id}::${d.pane_id}`);},600);} }
async function zoomCurrentPane(){ const p=currentPane(); if(!p)return; await apiCmd('zoom_pane',{target:p.pane_id}); setTimeout(()=>fetchTail(false),300); }
async function killCurrentPane(){ const p=currentPane(); if(!p)return; const sibs=allSessionPanes.filter(x=>x.node_id===p.node_id&&x.session===p.session); if(!confirm(`确认关闭 ${sibs.length<=1?'整个会话 '+p.session:'子窗格 '+p.pane_id}？`))return; const d=await apiCmd('kill_pane',{target:p.pane_id}); if(d&&d.ok){selectedKey=null;setTimeout(async()=>{await fetchPanes();const r=allSessionPanes.find(x=>x.node_id===p.node_id&&x.session===p.session);if(r)selectPane(r.remote_key);},500);} }
async function submitRename(){ const p=currentPane(); if(!p)return; const d=await apiCmd('rename_session',{old_name:p.session,new_name:document.getElementById('renameInput').value.trim()}); if(d&&d.ok){closeModals();setTimeout(fetchPanes,500);} }
async function submitKill(){ const p=currentPane(); if(!p)return; const d=await apiCmd('kill_session',{session:p.session}); if(d&&d.ok){closeModals();selectedKey=null;mobileBackToList();setTimeout(fetchPanes,500);} }
async function logout(){ await fetch('/api/auth/logout',{method:'POST'}); window.location.href='/login'; }

let promptHistMap = {};
try { promptHistMap = JSON.parse(localStorage.getItem('aip_prompt_hist') || '{}') || {}; } catch (e) { promptHistMap = {}; }
let lastTranscriptUserMsgs = [], histIdx = -1, histDraft = '', histItems = [];
let lastTranscriptPrompts = [], activePromptIdx = -1, pendingJumpIdx = null, lastPromptsSig = '';
let promptsPanelOpen = (function(){ try { return localStorage.getItem('ai_panel_prompts_open') !== '0'; } catch (_) { return true; } })();
let currentInteractivePrompt = null, lastInteractiveSig = '', ipBusy = false, ipProbeTs = 0;

function dedupeRepeatedTextClient(parts) {
  const cleaned = parts.map(p => String(p||'').replace(/\s+/g,' ').trim()).filter(Boolean);
  if (!cleaned.length) return '';
  const n = cleaned.length;
  if (n >= 2 && n % 2 === 0 && cleaned.slice(0, n/2).join('\n') === cleaned.slice(n/2).join('\n')) {
    return cleaned.slice(0, n/2).join(' ');
  }
  const joined = cleaned.join(' ');
  const words = joined.split(' ');
  if (words.length >= 4 && words.length % 2 === 0) {
    const h = words.length / 2;
    if (words.slice(0, h).join(' ') === words.slice(h).join(' ')) return words.slice(0, h).join(' ');
  }
  return joined;
}
function parseInteractivePromptClient(rawText) {
  if (!rawText) return null;
  const lines = String(rawText).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').split(/\r?\n/);
  const nonEmpty = lines.map(l => l.replace(/\s+$/,'')).filter(l => l.trim());
  if (!nonEmpty.length) return null;
  const tailStr = nonEmpty.slice(-36).join('\n');
  if (/>\s*_?\s*Session status\b|←\/→\s*tabs\b.*esc\s+close|Context window:\s*\[|Weekly limit:\s*\[/i.test(tailStr)) return null;
  const win = lines.slice(-45);
  let block = win;
  for (let i = win.length - 1; i >= 0; i--) {
    const st = win[i].trim();
    if (st.length >= 20 && /^[─━═\-]+$/.test(st)) { block = win.slice(i + 1); break; }
  }
  const blockText = block.join('\n');
  const hasHint = /↑\s*\/\s*↓\s+to\s+(?:navigate|select|choose|move)|enter to (?:confirm|submit|select)|esc to cancel|space to (?:select|toggle)|ask\s*[·•]\s*question\s+\d+/i.test(blockText);
  if (!hasHint && !/do you trust the contents of this project|do you want to (?:proceed|continue|run|allow)/i.test(blockText)) return null;
  let title = '', question = '', hint = '', hasSubmit = false, multi = false, cursorIdx = -1;
  const options = [];
  const optRe = /^\s*([❯>›])?\s*(\d+)\.\s*(\[[\s✔✓xX]\])?\s*(.+)$/;
  const submitRe = /^\s*([❯>›])?\s*(?:Submit|Confirm|提交|确认)\s*$/i;
  const trustRe = /^\s*([❯>›])?\s*((?:Yes,.*|No,.*))$/i;
  const hintRe = /↑\s*\/\s*↓|enter to (?:confirm|submit|select)|esc to cancel|space to (?:select|toggle)|enter confirm/i;
  const titleRe = /^\s*(Ask\s*[·•]\s*Question\s+\d+.*?)\s*$/i;
  let curParts = [];
  const flush = () => {
    if (options.length && curParts.length) options[options.length - 1].label = dedupeRepeatedTextClient(curParts).slice(0, 240);
    curParts = [];
  };
  for (const ln of block) {
    const st = ln.trim();
    if (!st) continue;
    if (hintRe.test(st)) { flush(); hint = st.slice(0, 160); continue; }
    const mt = st.match(titleRe);
    if (mt && !options.length) { title = mt[1].trim(); continue; }
    const ms = ln.match(submitRe);
    if (ms && options.length) { flush(); hasSubmit = true; if (ms[1]) cursorIdx = options.length; continue; }
    const mo = ln.match(optRe);
    if (mo) {
      flush();
      const chk = mo[3] || '';
      const isChecked = !!(chk && /[✔✓xX]/.test(chk));
      if (chk) multi = true;
      const isCur = !!mo[1];
      if (isCur) cursorIdx = options.length;
      options.push({ num: Number(mo[2]), label: '', checked: isChecked, selected: isCur });
      curParts = [mo[4].trim()];
      continue;
    }
    if (options.length && !hasSubmit && /^\s{3,}|\t/.test(ln)) { curParts.push(st); continue; }
    if (!options.length && !question) question = st.slice(0, 200);
    else if (!options.length && question && st !== title) question = (question + ' ' + st).slice(0, 240);
  }
  flush();
  if (!options.length) {
    for (const ln of block) {
      const m = ln.match(trustRe);
      if (m) {
        const isCur = !!m[1];
        if (isCur) cursorIdx = options.length;
        options.push({ num: options.length + 1, label: m[2].trim().slice(0, 180), checked: false, selected: isCur });
      }
    }
  }
  if (!options.length) return null;
  if (!multi && /多选|multiple/i.test(question)) multi = true;
  return { kind: (title || hasSubmit || multi) ? 'ask_question' : 'choice', title: title || '等待选择', question, multi, has_submit: hasSubmit, cursor_idx: cursorIdx, options, hint };
}
async function probeInteractivePromptFromTail(p) {
  if (!p || Date.now() - ipProbeTs < 4000) return;
  ipProbeTs = Date.now();
  const key = p.remote_key;
  const data = await apiGet(`/api/tail?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&lines=50`);
  if (!data || !data.ok || selectedKey !== key) return;
  lastPlainTail = data.text || '';
  renderInteractivePrompt(parseInteractivePromptClient(lastPlainTail));
}
function renderInteractivePrompt(ip) {
  const card = document.getElementById('interactivePromptCard');
  if (!card) return;
  currentInteractivePrompt = ip || null;
  if (!ip || !ip.options || !ip.options.length) {
    if (lastInteractiveSig !== '') { card.classList.remove('open'); card.innerHTML = ''; lastInteractiveSig = ''; }
    return;
  }
  const sig = JSON.stringify([ip.title, ip.question, ip.cursor_idx, ip.has_submit, ip.options.map(o => [o.num, o.checked, o.selected, o.label.slice(0, 60)])]);
  if (sig === lastInteractiveSig) { card.classList.add('open'); return; }
  lastInteractiveSig = sig;
  const optsHtml = ip.options.map((o, i) => {
    const isFocused = ip.cursor_idx === i || o.selected;
    const mark = ip.multi ? (o.checked ? '[✓]' : '[ ]') : `${o.num}.`;
    return `<button type="button" class="ip-opt${o.checked?' checked':''}${isFocused?' focused':''}" onclick="chooseInteractiveOption(${i})" title="点击选中/切换第 ${o.num} 项"><span class="ip-opt-mark">${isFocused?'❯ ':'  '}${esc(mark)}</span><span class="ip-opt-text">${esc(o.label)}</span></button>`;
  }).join('');
  const subBtn = ip.has_submit
    ? `<button type="button" class="btn btn-sm btn-primary" onclick="submitInteractivePrompt()">${ip.cursor_idx === ip.options.length ? '❯ ' : ''}提交 Submit</button>`
    : '';
  card.innerHTML = `<div class="ip-inner">
    <div class="ip-head">
      <span class="ip-title"><span class="dot waiting_input"></span>${esc(ip.title || '等待选择')}${ip.multi?' · 可多选':''}</span>
      <div class="row" style="gap:4px">
        <button type="button" class="kbtn" onclick="sendInteractiveKey('up')" title="上移">↑</button>
        <button type="button" class="kbtn" onclick="sendInteractiveKey('down')" title="下移">↓</button>
        <button type="button" class="kbtn" onclick="sendInteractiveKey('space')" title="空格切换">Space</button>
        <button type="button" class="kbtn" onclick="sendInteractiveKey('enter')" title="回车确认">Enter</button>
        <button type="button" class="kbtn" onclick="sendInteractiveKey('esc')" title="取消">Esc</button>
      </div>
    </div>
    ${ip.question ? `<div class="ip-q">${esc(ip.question)}</div>` : ''}
    <div class="ip-opts">${optsHtml}</div>
    <div class="ip-actions">
      <span class="ip-hint">${esc(ip.hint || '点击选项即可远程操控终端菜单')}</span>
      <div class="row" style="gap:6px">${subBtn}<button type="button" class="btn btn-sm" onclick="sendInteractiveKey('esc')">取消</button></div>
    </div>
  </div>`;
  card.classList.add('open');
}
async function sendKeySeq(keys) {
  const p = currentPane(); if (!p || ipBusy) return;
  ipBusy = true;
  try {
    for (let i = 0; i < keys.length; i++) {
      await apiCmd('send_key', { target: p.pane_id, key: keys[i] }, null, true);
      if (i + 1 < keys.length) await new Promise(r => setTimeout(r, 70));
    }
    ipProbeTs = 0;
    fastPollUntil = Date.now() + 6000;
    setTimeout(() => { fetchTail(false); if (activeTab === 'transcript') fetchTranscript(true); fetchPanes(); }, 260);
    setTimeout(() => { ipProbeTs = 0; if (activeTab === 'transcript') fetchTranscript(true); }, 800);
  } finally {
    ipBusy = false;
  }
}
async function sendInteractiveKey(k) { await sendKeySeq([k]); }
async function chooseInteractiveOption(idx) {
  const ip = currentInteractivePrompt;
  if (!ip || !ip.options || idx < 0 || idx >= ip.options.length) return;
  if (ip.cursor_idx >= 0) {
    const delta = idx - ip.cursor_idx;
    const keys = [];
    const dir = delta > 0 ? 'down' : 'up';
    for (let i = 0; i < Math.abs(delta); i++) keys.push(dir);
    keys.push('enter');
    await sendKeySeq(keys);
  } else {
    const num = String(ip.options[idx].num);
    if (/^[1-9]$/.test(num)) await sendKeySeq([num]);
    else toast('未能识别当前光标位置，请用卡片右上角 ↑/↓/Enter 操作', true);
  }
}
async function submitInteractivePrompt() {
  const ip = currentInteractivePrompt;
  if (!ip || !ip.options) return;
  if (ip.cursor_idx >= 0 && ip.has_submit) {
    const delta = ip.options.length - ip.cursor_idx;
    const keys = [];
    const dir = delta > 0 ? 'down' : 'up';
    for (let i = 0; i < Math.abs(delta); i++) keys.push(dir);
    keys.push('enter');
    await sendKeySeq(keys);
  } else {
    await sendKeySeq(['enter']);
  }
}
function pushPromptHistory(key, text) {
  const t = String(text || '').trim();
  if (!key || !t) return;
  const arr = Array.isArray(promptHistMap[key]) ? promptHistMap[key] : [];
  const filtered = arr.filter(x => x !== t);
  filtered.unshift(t);
  promptHistMap[key] = filtered.slice(0, 40);
  try { localStorage.setItem('aip_prompt_hist', JSON.stringify(promptHistMap)); } catch (e) {}
}
function buildRecallItems(p) {
  if (!p) return [];
  const out = [], seen = new Set();
  const push = (text, meta) => {
    const t = String(text || '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    out.push({ text: t, meta: meta || '' });
  };
  // 1. Unsent/pending queued messages first (newest first).
  panePendingQueue(p).slice().reverse().forEach(it => push(it.text, `未发送 #${it.id}`));
  // 2. Sent commands recorded in browser history for this session.
  (Array.isArray(promptHistMap[p.remote_key]) ? promptHistMap[p.remote_key] : []).forEach(t => push(t, ''));
  // 3. Fallback: recent user messages from live transcript.
  lastTranscriptUserMsgs.forEach(t => push(t, ''));
  return out;
}

const sendTa = document.getElementById('sendText');
function autoSizeComposer() {
  if (!sendTa) return;
  const isMob = window.matchMedia && window.matchMedia('(max-width: 860px)').matches;
  const minH = isMob ? 46 : 44, maxH = isMob ? 120 : 160;
  sendTa.style.height = minH + 'px';
  if (sendTa.value && sendTa.scrollHeight > minH) {
    sendTa.style.height = Math.min(sendTa.scrollHeight, maxH) + 'px';
  }
}
sendTa.addEventListener('input', () => { histIdx = -1; autoSizeComposer(); updateAutocomplete(); });
sendTa.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeAc(); return; }
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
    const beforeCaret = sendTa.value.slice(0, sendTa.selectionStart || 0);
    if (histIdx >= 0 || !sendTa.value || beforeCaret.indexOf('\n') === -1) {
      const p = currentPane();
      if (histIdx < 0) {
        histDraft = sendTa.value;
        histItems = buildRecallItems(p);
      }
      if (histItems.length && histIdx + 1 < histItems.length) {
        e.preventDefault();
        histIdx++;
        const item = histItems[histIdx];
        sendTa.value = item.text;
        autoSizeComposer();
        sendTa.setSelectionRange(item.text.length, item.text.length);
        closeAc();
        if (item.meta) toast(`已召回 ${item.meta}`);
      }
      return;
    }
  }
  if (e.key === 'ArrowDown' && histIdx >= 0 && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
    const afterCaret = sendTa.value.slice(sendTa.selectionEnd || 0);
    if (afterCaret.indexOf('\n') === -1) {
      e.preventDefault();
      histIdx--;
      const nextVal = histIdx >= 0 ? histItems[histIdx].text : histDraft;
      sendTa.value = nextVal;
      autoSizeComposer();
      sendTa.setSelectionRange(nextVal.length, nextVal.length);
      closeAc();
      return;
    }
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendPrompt();
  }
});

function quickFilterStatus(st) {
  const el = document.getElementById('statusFilter');
  if (!el) return;
  el.value = (el.value === st) ? 'all' : st;
  renderList();
}
document.querySelectorAll('.modal-bg').forEach(bg => {
  bg.addEventListener('click', (e) => {
    if (e.target !== bg) return;
    if (bg.id === 'dirModal') closeDirPicker();
    else closeModals();
  });
});
document.getElementById('dirPathInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); dirJumpInput(); }
});
document.getElementById('dirNewName').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); submitDirMkdir(); }
});
document.getElementById('customModelInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); switchCustomModel(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (document.getElementById('dirModal').classList.contains('open')) { closeDirPicker(); return; }
    closeModals(); closeMoreMenu(); closeAc();
  }
});

const _THEMES = ['graphite', 'paper', 'slate'];
const _THEME_LABELS = { graphite: '石墨', paper: '暖纸', slate: '靛青' };
function applyTheme(t) {
  const th = _THEMES.includes(t) ? t : 'graphite';
  document.documentElement.setAttribute('data-theme', th);
  localStorage.setItem('aip_theme', th);
  const btn = document.getElementById('themeBtn');
  if (btn) btn.textContent = _THEME_LABELS[th] || '主题';
}
function cycleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'graphite';
  applyTheme(_THEMES[(_THEMES.indexOf(cur) + 1) % _THEMES.length]);
}
applyTheme(localStorage.getItem('aip_theme') || 'graphite');

function currentPollInterval() {
  const p = currentPane();
  if (Date.now() < fastPollUntil) return 750;
  if (p && (p.status === 'running' || p.status === 'waiting_input')) return 850;
  return 2000;
}
function scheduleNextPoll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    if (!document.hidden) {
      const fast = currentPollInterval() < 1200;
      if (selectedKey && activeTab === 'transcript') fetchTranscript(false);
      else if (selectedKey && activeTab === 'tail') fetchTail(true);
      else if (activeTab === 'events') fetchEvents();
      if (!fast || (Math.floor(Date.now() / 800) % 2 === 0)) {
        fetchNodes(); fetchPanes(); fetchQueue();
      }
    }
    scheduleNextPoll();
  }, currentPollInterval());
}
(async function init(){
  const me = await apiGet('/api/me');
  if (me && me.ok) { const ul = document.getElementById('userLabel'); if (ul) { ul.textContent = me.username + ' · 退出'; } }
  await fetchNodes(); await fetchPanes(); await fetchQueue();
  scheduleNextPoll();
})();
</script>
</body>
</html>
"""
