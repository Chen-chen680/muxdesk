const STATE_LABEL = {
  waiting_input: '待处理', running: '运行中', done: '已完成',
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
let forceTranscriptBottom = false;
const tabScrollStateMap = {};
let transcriptReqSeq = 0, transcriptBusy = false, lastTranscriptKey = '', lastTranscriptSig = '', lastEventsSig = '';
let optimisticMsg = null, fastPollUntil = 0, pollTimer = null, actDetailsOpen = false;
let queueItemsAll = [], pendingQueueItems = [], queueScope = 'all', lastQueueSig = '';
let prevStates = new Map(), notifHistory = [], unreadNotifs = 0;
let browserNotifEnabled = (typeof Notification !== 'undefined' && Notification.permission === 'granted' && localStorage.getItem('aip_bnotif') === '1');
let soundNotifEnabled = localStorage.getItem('aip_sound') !== '0'; // enabled by default (works over HTTP!)
const BASE_TITLE = 'MuxDesk · 多机 AI 会话控制台';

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
  if (!document.hidden) {
    if (unreadNotifs > 0) updateTabTitle();
    if (typeof onPageResume === 'function') onPageResume();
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
function copyText(txt, okMsg, button) {
  const s = String(txt == null ? '' : txt);
  function done() {
    if (button?.isConnected) {
      button.classList.add('copied');
      clearTimeout(button._copyTimer);
      button._copyTimer=setTimeout(()=>button.classList.remove('copied'),1400);
    }
    toast(okMsg || '已复制');
  }
  function fallback() {
    const ta=document.createElement('textarea'), prev=document.activeElement;
    let ok=false;
    try {
      ta.value=s;
      ta.readOnly=true;
      ta.style.cssText='position:fixed;left:0;top:0;opacity:0;pointer-events:none;font-size:16px';
      document.body.appendChild(ta);
      ta.focus({preventScroll:true});
      ta.select();
      ta.setSelectionRange(0,s.length);
      ok=document.execCommand('copy');
    } catch (_) {
      // Both clipboard methods can be unavailable on an insecure origin.
    } finally {
      ta.remove();
      if (prev?.isConnected) prev.focus?.({preventScroll:true});
    }
    if (ok) done();
    else toast('复制失败，请手动选中复制',true);
  }
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try { navigator.clipboard.writeText(s).then(done,fallback); return; } catch (_) {}
  }
  fallback();
}
function setHtmlIfChanged(el, html) {
  if (!el || el._lastHtml === html) return false;
  el._lastHtml = html; el.innerHTML = html; return true;
}
const _debouncedSaves = {};
function scheduleLocalSave(id, fn, delayMs) {
  const prev = _debouncedSaves[id];
  if (prev && prev.t) clearTimeout(prev.t);
  _debouncedSaves[id] = {
    fn,
    t: setTimeout(() => {
      delete _debouncedSaves[id];
      try { fn(); } catch (_) {}
    }, delayMs || 300),
  };
}
function flushLocalSaves() {
  Object.keys(_debouncedSaves).forEach(k => {
    const ent = _debouncedSaves[k];
    delete _debouncedSaves[k];
    if (ent && ent.t) clearTimeout(ent.t);
    if (ent && typeof ent.fn === 'function') { try { ent.fn(); } catch (_) {} }
  });
}
window.addEventListener('beforeunload', flushLocalSaves);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushLocalSaves(); });
function isViewerNearBottom() {
  const v = document.getElementById('viewerArea');
  // A short upward swipe is intentional. Only tolerate rounding in chat.
  const tolerance = activeTab === 'transcript' ? 3 : 80;
  return !v || (v.scrollHeight - v.scrollTop - v.clientHeight) < tolerance;
}
let _viewerScrollSettleTok = 0;
function cancelViewerScrollSettle() { _viewerScrollSettleTok++; }
function scrollViewerToBottomSettled(v, expectedKey, maxFrames) {
  if (!v) return;
  const tok = ++_viewerScrollSettleTok;
  const limit = maxFrames || 10;
  let lastH = -1, stable = 0, step = 0;
  v.scrollTop = v.scrollHeight;
  const tick = () => {
    if (tok !== _viewerScrollSettleTok) return;
    if (expectedKey && selectedKey !== expectedKey) return;
    const h = v.scrollHeight;
    const target = Math.max(0, h - v.clientHeight);
    if (Math.abs(target - v.scrollTop) > 1) v.scrollTop = target;
    if (h === lastH && Math.abs(target - v.scrollTop) <= 2) stable++;
    else stable = 0;
    lastH = h;
    step++;
    if (stable < 2 && step < limit) requestAnimationFrame(tick);
    else if (typeof updateJumpPill === 'function') updateJumpPill();
  };
  requestAnimationFrame(tick);
}
function scrollViewerToElSettled(v, elId, expectedKey, maxFrames) {
  if (!v) return;
  const tok = ++_viewerScrollSettleTok;
  const limit = maxFrames || 10;
  let lastTop = -1, stable = 0, step = 0;
  const place = () => {
    const el = document.getElementById(elId);
    if (!el) return null;
    return Math.max(0, Math.round(v.scrollTop + (el.getBoundingClientRect().top - v.getBoundingClientRect().top) - 12));
  };
  const t0 = place();
  if (t0 !== null) v.scrollTop = t0;
  const tick = () => {
    if (tok !== _viewerScrollSettleTok) return;
    if (expectedKey && selectedKey !== expectedKey) return;
    const tgt = place();
    if (tgt === null) return;
    if (Math.abs(tgt - v.scrollTop) > 1) v.scrollTop = tgt;
    if (Math.abs(tgt - lastTop) <= 2 && Math.abs(tgt - v.scrollTop) <= 2) stable++;
    else stable = 0;
    lastTop = tgt;
    step++;
    if (stable < 2 && step < limit) requestAnimationFrame(tick);
    else if (typeof updateJumpPill === 'function') updateJumpPill();
  };
  requestAnimationFrame(tick);
}
function updateJumpPill() {
  const btn = document.getElementById('jumpBottomBtn');
  if (!btn) return;
  if (activeTab === 'tail' && currentScrolledHint) {
    if (btn.textContent !== '↓ 返回终端底部') btn.textContent = '↓ 返回终端底部';
    btn.classList.add('show');
  } else if ((activeTab === 'transcript' || activeTab === 'tail') && !isViewerNearBottom()) {
    const label = activeTab === 'transcript' && pendingMobileTranscript?.changed ? '↓ 有新回复' : '↓ 回到最新';
    if (btn.textContent !== label) btn.textContent = label;
    btn.classList.add('show');
  } else {
    btn.classList.remove('show');
  }
}
function jumpToBottom() {
  if (activeTab === 'transcript' && resumeMobileTranscript(true)) return;
  if (activeTab === 'tail' && currentScrolledHint) {
    sendKey('esc', true);
    return;
  }
  const v = document.getElementById('viewerArea');
  scrollViewerToBottomSettled(v, selectedKey);
  if (activeTab === 'transcript' && typeof markCurrentTranscriptRead === 'function') markCurrentTranscriptRead();
  updateJumpPill();
}
(function(){
  const va = document.getElementById('viewerArea');
  if (!va) return;
  ['wheel', 'touchstart', 'pointerdown'].forEach(ev => va.addEventListener(ev, cancelViewerScrollSettle, { passive: true }));
  va.addEventListener('scroll', () => {
    if (activeTab === 'transcript' && pendingMobileTranscript && isViewerNearBottom() && resumeMobileTranscript(false)) return;
    updateJumpPill();
    syncActivePromptOnScroll();
    if (activeTab === 'transcript' && isViewerNearBottom() && typeof markCurrentTranscriptRead === 'function') {
      if (typeof canAutoMarkTranscriptRead !== 'function' || canAutoMarkTranscriptRead()) {
        markCurrentTranscriptRead();
      }
    }
  }, { passive: true });
})();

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
  if (!s || l === 'text' || l === 'txt' || l === 'plain' || (l !== 'json' && l !== 'html' && l !== 'xml' && l !== 'svg' && /[│├└┌┐┘─┬┴┼]/.test(s))) return esc(s);
  if (l === 'diff' || l === 'patch') {
    return s.split('\n').map(ln => {
      if (ln.startsWith('@@')) return `<span class="tok-diff-hunk">${esc(ln)}</span>`;
      if (ln.startsWith('+') && !ln.startsWith('+++')) return `<span class="tok-diff-add">${esc(ln)}</span>`;
      if (ln.startsWith('-') && !ln.startsWith('---')) return `<span class="tok-diff-del">${esc(ln)}</span>`;
      return esc(ln);
    }).join('\n');
  }
  if (l === 'html' || l === 'xml' || l === 'svg') {
    const hst = [];
    const hhold = (html) => { const k = hst.length; hst.push(html); return '\x00HT' + k + '\x00'; };
    const hlTagInner = (inner) => {
      let t = inner;
      const ast = [];
      const ahold = (h) => { const k = ast.length; ast.push(h); return '\x00AT' + k + '\x00'; };
      t = t.replace(/("(?:\\.|[^"])*"|'(?:\\.|[^'])*')/g, (m) => ahold(`<span class="tok-str">${esc(m)}</span>`));
      t = esc(t);
      t = t.replace(/^(\/?[A-Za-z_][\w:.-]*)/, '<span class="tok-tag">$1</span>');
      t = t.replace(/(\s)([A-Za-z_:][\w:.-]*)(\s*=)/g, '$1<span class="tok-attr">$2</span>$3');
      t = t.replace(/\x00AT(\d+)\x00/g, (_, idx) => ast[Number(idx)]);
      return t;
    };
    let out = s.replace(/<!--[\s\S]*?-->/g, (m) => hhold(`<span class="tok-cmt">${esc(m)}</span>`));
    out = out.replace(/<!DOCTYPE[^>]*>/gi, (m) => hhold(`<span class="tok-kw">${esc(m)}</span>`));
    out = out.replace(/<(\/?[A-Za-z_][\w:.-]*(?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?\s*\/?)>/g, (_, inner) =>
      hhold(`<span class="tok-punc">&lt;</span>${hlTagInner(inner)}<span class="tok-punc">&gt;</span>`)
    );
    out = esc(out);
    out = out.replace(/&amp;([#A-Za-z0-9]+;)/g, '<span class="tok-ent">&amp;$1</span>');
    out = out.replace(/\x00HT(\d+)\x00/g, (_, idx) => hst[Number(idx)]);
    return out;
  }
  const st = [];
  const hold = (html) => { const k = st.length; st.push(html); return '\x00HL' + k + '\x00'; };
  // 1. Stash comments and strings first so keywords inside them stay untouched.
  let out = s.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\\n])*`)/g, (m) => hold(`<span class="tok-str">${esc(m)}</span>`));
  if (['py','python','sh','bash','zsh','shell','yaml','yml','toml','ini','r','ruby'].includes(l)) {
    out = out.replace(/(#[^\n]*)/g, (m) => hold(`<span class="tok-cmt">${esc(m)}</span>`));
  } else if (['sql','lua'].includes(l)) {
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
  if (l !== 'json') {
    out = out.replace(/\b([A-Za-z_][A-Za-z0-9_]*)(?=\s*\()/g, (m) => m.startsWith('tok-') ? m : `<span class="tok-fn">${m}</span>`);
  }
  out = out.replace(/\x00HL(\d+)\x00/g, (_, idx) => st[Number(idx)]);
  return out;
}

function onMdImgError(imgEl, rawPath, label) {
  if (!imgEl || !imgEl.parentElement) return;
  const rp = String(rawPath || '').trim();
  const isHttp = /^https?:\/\//i.test(rp);
  if (isHttp) {
    const a = document.createElement('a');
    a.className = 'file-ref';
    a.href = rp;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = '🖼 ' + (label || rp || 'image');
    a.title = '图片加载失败，点击在新标签页打开: ' + rp;
    imgEl.replaceWith(a);
    return;
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'file-ref';
  btn.textContent = '🖼 ' + (label || rp || 'image');
  btn.title = '点击在右侧尝试查看: ' + rp;
  btn.onclick = () => { if (typeof openWorkspaceFile === 'function') openWorkspaceFile(rp); };
  imgEl.replaceWith(btn);
}

function buildWorkspaceImgUrl(rawPath, paneObj, download) {
  const clean = String(rawPath || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean) || /^data:image\//i.test(clean)) return clean;
  if (/^\/api\/uploads\//.test(clean)) return clean;
  const p = paneObj
    || ((typeof multiLayoutActive !== 'undefined' && multiLayoutActive && typeof mlGetFocusedPane === 'function') ? mlGetFocusedPane() : null)
    || (typeof currentPane === 'function' ? currentPane() : null);
  if (!p) return '';
  const stripped = clean.replace(/^file:\/\/(?:localhost)?/i, '');
  return `/api/image?node=${encodeURIComponent(p.node_id || 'local')}&target=${encodeURIComponent(p.pane_id || '')}&cwd=${encodeURIComponent(p.cwd || '')}&path=${encodeURIComponent(stripped)}${download ? '&download=1' : ''}`;
}

function _replaceMdBalanced(str, isImg, handler) {
  const s = String(str || '');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const start = isImg ? s.indexOf('![', i) : s.indexOf('[', i);
    if (start < 0) { out += s.slice(i); break; }
    // Skip `![` when scanning plain links so images remain untouched for their pass.
    if (!isImg && start > 0 && s[start - 1] === '!') {
      out += s.slice(i, start + 1);
      i = start + 1;
      continue;
    }
    const labelStart = start + (isImg ? 2 : 1);
    const labelEnd = s.indexOf(']', labelStart);
    if (labelEnd < 0 || s[labelEnd + 1] !== '(') {
      out += s.slice(i, labelStart);
      i = labelStart;
      continue;
    }
    const label = s.slice(labelStart, labelEnd);
    let pos = labelEnd + 2;
    while (pos < s.length && (s[pos] === ' ' || s[pos] === '\t')) pos++;
    let url = '';
    let title = '';
    let endIdx = -1;
    if (s[pos] === '<') {
      const gt = s.indexOf('>', pos + 1);
      if (gt > pos) {
        url = s.slice(pos + 1, gt).trim();
        pos = gt + 1;
      }
    } else {
      let depth = 0;
      const uStart = pos;
      while (pos < s.length) {
        const ch = s[pos];
        if (ch === '\n' || ch === ' ' || ch === '\t') break;
        if (ch === '(') { depth++; pos++; continue; }
        if (ch === ')') {
          if (depth > 0) { depth--; pos++; continue; }
          break;
        }
        pos++;
      }
      url = s.slice(uStart, pos);
    }
    while (pos < s.length && (s[pos] === ' ' || s[pos] === '\t')) pos++;
    if (url && (s[pos] === '"' || s[pos] === "'")) {
      const q = s[pos];
      const qEnd = s.indexOf(q, pos + 1);
      const nl = s.indexOf('\n', pos + 1);
      if (qEnd > pos && (nl === -1 || qEnd < nl)) {
        title = s.slice(pos + 1, qEnd);
        pos = qEnd + 1;
        while (pos < s.length && (s[pos] === ' ' || s[pos] === '\t')) pos++;
      }
    }
    if (url && s[pos] === ')') {
      endIdx = pos;
    }
    if (endIdx < 0) {
      out += s.slice(i, labelEnd + 1);
      i = labelEnd + 1;
      continue;
    }
    const rep = handler(label, url, title);
    if (rep === null || rep === undefined) {
      out += s.slice(i, endIdx + 1);
    } else {
      out += s.slice(i, start) + rep;
    }
    i = endIdx + 1;
  }
  return out;
}

function _trimBalancedUrl(rawUrl) {
  let u = String(rawUrl || '');
  // Trim unmatched trailing `)` (e.g. `(see https://example.com/a(1))`).
  while (u.endsWith(')')) {
    let opens = 0, closes = 0;
    for (let k = 0; k < u.length; k++) {
      if (u[k] === '(') opens++;
      else if (u[k] === ')') closes++;
    }
    if (closes > opens) u = u.slice(0, -1);
    else break;
  }
  return u;
}

function _isKuDocUrl(u) {
  const re = /^https?:\/\/[^\s"'<>]+\/knowledge\//i;
  return re.test(String(u || '').trim());
}
function openKuDocFromChat(ev, url, title) {
  if (ev && (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button === 1)) return;
  if (typeof openKuDoc === 'function') {
    if (ev) ev.preventDefault();
    openKuDoc(url, title || '', false);
  }
}
// Bind source to each result, independent of transcript, split-pane and reader caches.
function inlineFormula(tex) {
  return `<span class="math-inline" data-tex="${esc(tex)}">${renderLatex(tex,false)}<button type="button" class="result-copy inline-copy" aria-label="复制行内公式" title="复制公式（LaTeX）" onclick="copyResult(this,'tex',event)"></button></span>`;
}
function resultBlock(source,body,tableInfo) {
  const label=tableInfo?'复制表格':'复制公式';
  const hint=tableInfo?'复制为制表符分隔的文本，可粘贴到 Excel 或表格软件':'复制 LaTeX，不含公式定界符';
  return `<div class="md-result" data-source="${esc(source)}">
    <div class="result-bar">
      <span>${tableInfo||'LaTeX'}</span>
      <button type="button" class="result-copy" title="${hint}" onclick="copyResult(this,'${tableInfo?'table':'tex'}',event)">${label}</button>
      <button type="button" class="result-copy" title="复制 Markdown 原文" aria-label="复制 Markdown 原文" onclick="copyResult(this,'markdown',event)">Markdown</button>
    </div>${body}</div>`;
}
function copyResult(button,format,event) {
  event.stopPropagation();
  const result=button.closest('.math-inline,.md-result');
  if (!result) return;
  const source=result.dataset.source;
  if (format==='markdown') return copyText(source,'已复制 Markdown 原文',button);
  if (format==='tex') {
    const tex=result.dataset.tex ?? displayTex(source);
    return copyText(tex.trim(),'已复制 LaTeX 公式',button);
  }
  // Read cells on demand so rich formatting and control labels never leak into TSV.
  const rows=Array.from(result.querySelector('table').rows,row=>Array.from(row.cells,cell=>{
    const copy=cell.cloneNode(true);
    copy.querySelectorAll('[data-tex]').forEach(el=>el.replaceWith(el.dataset.tex));
    copy.querySelectorAll('img').forEach(el=>el.replaceWith(el.alt));
    return copy.textContent.replace(/[\t\r\n]+/g,' ').trim();
  }).join('\t'));
  copyText(rows.join('\n'),'已复制表格，可直接粘贴到表格软件',button);
}
function displayTex(raw) {
  const src=raw.trim();
  const end=src.startsWith('$$')?'$$':'\\]';
  return src.slice(2,src.length>=4 && src.endsWith(end) ? -2 : undefined).trim();
}

/* Rich offline Markdown engine: headings, fenced code+copy, LaTeX math, tables, quotes, ordered/unordered lists, hr, inline styles */
function renderMarkdownRich(src, collectCopy, paneCtx) {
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
    // 1. Protect inline code spans first (make workspace doc/data/image paths directly clickable).
    const _codeFileRe = /^(?:file:\/\/(?:localhost)?|\.\.?\/|\/|[A-Za-z0-9_.\-]+\/)[A-Za-z0-9_.\-\/\u4e00-\u9fa5%]+\.(?:md|markdown|html|htm|svg|png|jpe?g|webp|gif|bmp|ico|avif|csv|tsv|json|jsonl|xlsx|xlsm|xls|txt|log)(?:#L?\d+(?:-L?\d+)?)?$/i;
    let t = s.replace(/`([^`]+)`/g, (_, c) => {
      const ct = c.trim();
      if (_codeFileRe.test(ct) && !/^https?:\/\//i.test(ct)) {
        const cleanC = ct.replace(/^file:\/\/(?:localhost)?/i, '');
        const safeArg = cleanC.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        return stash(`<button type="button" class="file-ref" title="点击在右侧查看: ${esc(cleanC)}" onclick="openWorkspaceFile('${esc(safeArg)}')"><code>${esc(c)}</code></button>`);
      }
      return stash('<code>' + esc(c) + '</code>');
    });
    // 1b. Markdown images ![alt](src "optional title") / ![alt](<src>) / balanced (...) in query URLs
    t = _replaceMdBalanced(t, true, (alt, rawSrc, imgTitle) => {
      const cleanSrc = String(rawSrc || '').trim();
      const ttl = String(imgTitle || '').trim();
      const url = buildWorkspaceImgUrl(cleanSrc, paneCtx, false);
      const disp = String(alt || ttl || '').trim() || cleanSrc.split('/').pop() || 'image';
      if (!url) {
        const safeArg = cleanSrc.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        return stash(`<button type="button" class="file-ref" onclick="openWorkspaceFile('${esc(safeArg)}')">🖼 ${esc(disp)}</button>`);
      }
      const uSafe = esc(url.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
      const dSafe = esc(disp.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
      const pSafe = esc(cleanSrc.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
      const titleAttr = ttl ? ` title="${esc(ttl)}"` : '';
      return stash(`<span class="md-inline-img-wrap"><img class="md-inline-img" src="${esc(url)}" alt="${esc(disp)}"${titleAttr} loading="lazy" referrerpolicy="no-referrer" onclick="openImgLightbox('${uSafe}','${dSafe}','${pSafe}','')" onerror="onMdImgError(this,'${pSafe}','${dSafe}')"></span>`);
    });
    // 2. Protect inline LaTeX \( ... \)
    t = t.replace(/\\\((.+?)\\\)/g, (_, tex) => stash(inlineFormula(tex)));
    // 3. Protect inline single $...$ (strict: no leading/trailing space, not purely digits/currency)
    t = t.replace(/(^|[^\w\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_, pre, tex) => pre + stash(inlineFormula(tex)));
    // 3b-3d. Protect markdown links (file://, http(s)://, workspace relative) with balanced parentheses & optional titles
    t = _replaceMdBalanced(t, false, (label, rawUrl, linkTitle) => {
      const url = String(rawUrl || '').trim();
      if (/^file:\/\//i.test(url)) {
        const cleanPath = url.replace(/^file:\/\/(?:localhost)?/i, '');
        const disp = label.replace(/#L\d+(?:-L?\d+)?$/i, '');
        const safeArg = cleanPath.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        return stash(`<button type="button" class="file-ref" title="${esc(cleanPath)}" onclick="openWorkspaceFile('${esc(safeArg)}')">${esc(disp || label)}</button>`);
      }
      if (/^https?:\/\//i.test(url)) {
        if (_isKuDocUrl(url)) {
          const uSafe = esc(url.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
          const lSafe = esc(String(label || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
          const kuTip = linkTitle ? `${linkTitle}（点击在右侧知识库打开）` : '点击在右侧知识库打开（Ctrl/Cmd+点击新标签）';
          return stash(`<a href="${esc(url)}" class="ku-inline-link" title="${esc(kuTip)}" onclick="openKuDocFromChat(event,'${uSafe}','${lSafe}')">${esc(label)}</a>`);
        }
        const titleAttr = linkTitle ? ` title="${esc(linkTitle)}"` : '';
        return stash(`<a href="${esc(url)}"${titleAttr} target="_blank" rel="noopener noreferrer">${esc(label)}</a>`);
      }
      if (/^(?:mailto:|#|data:|javascript:)/i.test(url)) return null;
      const disp = label.replace(/#L\d+(?:-L?\d+)?$/i, '');
      const safeArg = url.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      return stash(`<button type="button" class="file-ref" title="点击在右侧查看: ${esc(url)}" onclick="openWorkspaceFile('${esc(safeArg)}')">${esc(disp || label)}</button>`);
    });
    // 3e. Protect bare http(s) URLs (preserving balanced parens in query params) before bare workspace file-path matching
    t = t.replace(/(^|[\s(>：,;])(https?:\/\/[^\s<]+)/g, (_, pre, rawUrl) => {
      const url = _trimBalancedUrl(rawUrl);
      const trail = rawUrl.slice(url.length);
      if (_isKuDocUrl(url)) {
        const uSafe = esc(url.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
        return pre + stash(`<a href="${esc(url)}" class="ku-inline-link" title="点击在右侧知识库打开（Ctrl/Cmd+点击新标签）" onclick="openKuDocFromChat(event,'${uSafe}','')">${esc(url)}</a>`) + trail;
      }
      return pre + stash(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>`) + trail;
    });
    // 3f. Make bare workspace doc/data/image paths clickable (e.g. docs/report.md, ./chart.png)
    t = t.replace(/(^|[\s(:：,;'"=（【])((?:\.\.?\/|\/)?[A-Za-z0-9_.\-]+(?:\/[A-Za-z0-9_.\-\u4e00-\u9fa5%]+)+\.(?:md|markdown|html|htm|svg|png|jpe?g|webp|gif|bmp|ico|avif|csv|tsv|json|jsonl|xlsx|xlsm|xls|txt|log)(?:#L?\d+(?:-L?\d+)?)?)(?![A-Za-z0-9_])/gi, (_, pre, fp) => {
      const cleanPath = fp.trim();
      const safeArg = cleanPath.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      return pre + stash(`<button type="button" class="file-ref" title="点击在右侧查看: ${esc(cleanPath)}" onclick="openWorkspaceFile('${esc(safeArg)}')">${esc(cleanPath)}</button>`);
    });
    t = esc(t);
    t = t.replace(/\*\*((?:(?!\*\*).)+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    t = t.replace(/(^|[^\*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    t = t.replace(/([✓✔])/g, '<span class="sg-ok">$1</span>');
    t = t.replace(/([✗✘])/g, '<span class="sg-err">$1</span>');
    t = t.replace(/(⚠)/g, '<span class="sg-warn">$1</span>');
    t = t.replace(/\x00ST(\d+)\x00/g, (_, id) => protectedSpans[Number(id)]);
    return t;
  };

  const isTableSep = (ln) => /^\s*\|(?:\s*:?-{1,}:?\s*\|)+\s*$/.test(ln) || /^\s*:?-{1,}:?(?:\s*\|\s*:?-{1,}:?)+\s*$/.test(ln);
  const splitCells = (ln) => {
    let s = String(ln || '').trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '', tickLen = 0;
    for (let k = 0; k < s.length; k++) {
      const ch = s[k];
      if (ch === '\\' && k + 1 < s.length && s[k + 1] === '|') {
        cur += '|'; k++; continue;
      }
      if (ch === '`') {
        let run = 1;
        while (k + run < s.length && s[k + run] === '`') run++;
        if (tickLen === 0) tickLen = run;
        else if (tickLen === run) tickLen = 0;
        cur += '`'.repeat(run);
        k += run - 1;
        continue;
      }
      if (ch === '|' && tickLen === 0) {
        cells.push(cur.trim());
        cur = '';
        continue;
      }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  };
  const parseAligns = (ln) => splitCells(ln).map(c => {
    const l = c.startsWith(':'), r = c.endsWith(':');
    if (l && r) return 'center';
    if (r) return 'right';
    return 'left';
  });

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    // Preserve display math delimiters, original spacing and line breaks for Markdown.
    if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
      const end=trimmed.startsWith('$$')?'$$':'\\]';
      const start=i++;
      if (trimmed.length<4 || !trimmed.endsWith(end)) {
        while (i<lines.length) {
          if (lines[i++].trim().endsWith(end)) break;
        }
      }
      const source=lines.slice(start,i).join('\n');
      out.push(resultBlock(source,`<div class="math-block">${renderLatex(displayTex(source),true)}</div>`));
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
      out.push(`<div class="code-block"><div class="code-hdr"><span>${esc(lang)}</span><span class="code-hdr-acts"><button type="button" class="code-copy" onclick="uxOpen('code',this.closest('.code-block').querySelector('pre').textContent)">全屏</button><button type="button" class="code-copy code-wrap-btn" onclick="toggleCodeBlockWrap(this)" title="切换此代码块软换行">换行</button>${copyBtn}</span></div><pre>${highlightCode(codeStr, lang)}</pre></div>`);
      continue;
    }

    // Blank line
    if (!trimmed) { i++; continue; }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr>'); i++; continue;
    }

    // Heading (h1-h6)
    const hm = raw.match(/^(#{1,6})\s+(.*)$/);
    if (hm) {
      const lvl = hm[1].length;
      out.push(`<h${lvl}>${inline(hm[2])}</h${lvl}>`); i++; continue;
    }

    // Table (with alignment support)
    if (raw.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const start = i;
      const headers = splitCells(raw);
      const aligns = parseAligns(lines[i + 1]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitCells(lines[i]));
        i++;
      }
      const th = '<thead><tr>' + headers.map((h, ci) => `<th style="text-align:${aligns[ci]||'left'}">${inline(h)}</th>`).join('') + '</tr></thead>';
      const tb = '<tbody>' + rows.map(r => '<tr>' + headers.map((_, ci) => `<td style="text-align:${aligns[ci]||'left'}">${inline(r[ci] || '')}</td>`).join('') + '</tr>').join('') + '</tbody>';
      out.push(resultBlock(lines.slice(start,i).join('\n'),
        `<div class="md-table-wrap"><table>${th}${tb}</table></div>`,
        `表格 · ${rows.length} 行 × ${headers.length} 列`));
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

    const renderLi = (bodyText) => {
      const tm = bodyText.match(/^\[([ xX])\]\s+(.*)$/);
      if (tm) {
        const done = tm[1].toLowerCase() === 'x';
        return `<li class="md-task${done?' done':''}"><span class="md-task-box">${done?'☑':'☐'}</span><span class="md-task-txt">${inline(tm[2])}</span></li>`;
      }
      return '<li>' + inline(bodyText) + '</li>';
    };

    // Unordered / task list (supports nested indentation cleanly)
    if (/^\s*[-*•]\s+/.test(raw)) {
      const baseIndent = (raw.match(/^(\s*)/) || ['',''])[1].length;
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const ind = (lines[i].match(/^(\s*)/) || ['',''])[1].length;
        const bodyTxt = lines[i].replace(/^\s*[-*•]\s+/, '');
        if (ind >= baseIndent + 2 && items.length) {
          const prev = items[items.length - 1];
          const sub = [];
          while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i]) && ((lines[i].match(/^(\s*)/) || ['',''])[1].length >= baseIndent + 2)) {
            sub.push(renderLi(lines[i].replace(/^\s*[-*•]\s+/, '')));
            i++;
          }
          items[items.length - 1] = prev.replace(/<\/li>$/, '<ul>' + sub.join('') + '</ul></li>');
          continue;
        }
        items.push(renderLi(bodyTxt));
        i++;
      }
      out.push('<ul>' + items.join('') + '</ul>');
      continue;
    }

    // Ordered list (preserves start="N", supports nested bullet sub-items & indented continuation lines)
    if (/^\s*(\d+)[.)]\s+/.test(raw)) {
      const baseIndent = (raw.match(/^(\s*)/) || ['',''])[1].length;
      const startNum = parseInt((raw.match(/^\s*(\d+)[.)]\s+/) || ['','1'])[1], 10) || 1;
      const items = [];
      while (i < lines.length) {
        if (/^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push('<li>' + inline(lines[i].replace(/^\s*\d+[.)]\s+/, '')) + '</li>');
          i++;
        } else if (items.length && /^\s*[-*•]\s+/.test(lines[i]) && ((lines[i].match(/^(\s*)/) || ['',''])[1].length >= baseIndent + 2)) {
          const sub = [];
          while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i]) && ((lines[i].match(/^(\s*)/) || ['',''])[1].length >= baseIndent + 2)) {
            sub.push(renderLi(lines[i].replace(/^\s*[-*•]\s+/, '')));
            i++;
          }
          items[items.length - 1] = items[items.length - 1].replace(/<\/li>$/, '<ul>' + sub.join('') + '</ul></li>');
        } else if (items.length && lines[i].trim() && ((lines[i].match(/^(\s*)/) || ['',''])[1].length >= baseIndent + 2) && !lines[i].trim().startsWith('```') && !lines[i].trim().startsWith('#')) {
          items[items.length - 1] = items[items.length - 1].replace(/<\/li>$/, '<br>' + inline(lines[i].trim()) + '</li>');
          i++;
        } else {
          break;
        }
      }
      out.push(`<ol${startNum !== 1 ? ` start="${startNum}"` : ''}>` + items.join('') + '</ol>');
      continue;
    }

    // Paragraph (preserve intentional single line breaks for ASCII diagrams / lists)
    const pbuf = [];
    while (
      i < lines.length && lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('\\[') &&
      !lines[i].trim().startsWith('$$') &&
      !lines[i].match(/^#{1,6}\s+/) &&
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

/* ---- Shared Automatic Markdown Detection, Inline Highlight & Smart Editing ---- */

function hasMarkdownSyntax(raw) {
  const s = String(raw || '');
  if (!s || s.trim().length < 2) return false;
  if (/```[\s\S]*```|```[a-zA-Z0-9_+-]*\n/.test(s)) return true;
  if (/(?:^|\n)#{1,6}\s+\S/.test(s)) return true;
  if (/\*\*[^*\n]+\*\*|__[^_\n]+__/.test(s)) return true;
  if (/`[^`\n]+`/.test(s)) return true;
  if (/(?:^|\n)\s*(?:[-*+]|\d+\.)\s+\S/.test(s)) return true;
  if (/(?:^|\n)\s*>\s+\S/.test(s)) return true;
  if (/\[[^\]\n]{1,100}\]\((?:https?:\/\/|\/|\.\/|\.\.\/)[^)\s]+\)/.test(s)) return true;
  if (/(?:^|\n)\|.+\|\s*\n\|[\s:\-|]+\|/.test(s)) return true;
  if (/\$\$[\s\S]+?\$\$/.test(s)) return true;
  if (/(^|[\s(（])\*[^\s*][^*\n]{0,60}[^\s*]\*(?=$|[\s.,;:!?）)])/.test(s)) return true;
  if (/~~[^~\n]+~~/.test(s)) return true;
  return false;
}

const _mdHlBound = new WeakSet();

function _hlInlineMdSegment(seg) {
  let s = esc(seg);
  // Inline code (`...`) first so markers inside code stay untouched.
  const codeToks = [];
  s = s.replace(/(`+)([^`\n]+?)\1/g, (_, tk, body) => {
    const idx = codeToks.push(`<span class="mdl-code"><span class="mdl-mk">${tk}</span>${body}<span class="mdl-mk">${tk}</span></span>`) - 1;
    return `\x00C${idx}\x00`;
  });
  // Links [label](url)
  s = s.replace(/(!?\[)([^\]]+)(\]\()([^)\s]+)(\))/g, (_, o, txt, m, u, c) =>
    `<span class="mdl-mk">${o}</span><span class="mdl-link">${txt}</span><span class="mdl-mk">${m}</span><span class="mdl-url">${u}</span><span class="mdl-mk">${c}</span>`
  );
  // Bold **...** or __...__ (text-shadow faux-bold avoids caret width drift!)
  s = s.replace(/(\*\*|__)(?!\s)([^\n]+?)(?<!\s)\1/g, (_, mk, body) =>
    `<span class="mdl-mk">${mk}</span><span class="mdl-b">${body}</span><span class="mdl-mk">${mk}</span>`
  );
  // Italic *...*
  s = s.replace(/(^|[\s(（])(\*)(?!\s|\*)([^\n*]+?)(?<!\s)\2(?=$|[\s.,;:!?）)])/g, (_, pre, mk, body) =>
    `${pre}<span class="mdl-mk">${mk}</span><span class="mdl-i">${body}</span><span class="mdl-mk">${mk}</span>`
  );
  // Strikethrough ~~...~~
  s = s.replace(/(~~)(?!\s)([^\n~]+?)(?<!\s)\1/g, (_, mk, body) =>
    `<span class="mdl-mk">${mk}</span><span class="mdl-s">${body}</span><span class="mdl-mk">${mk}</span>`
  );
  // Inline math $...$
  s = s.replace(/(\$)(?!\s|\$)([^\n$]+?)(?<!\s)\1/g, (_, mk, body) =>
    `<span class="mdl-mk">${mk}</span><span class="mdl-math">${body}</span><span class="mdl-mk">${mk}</span>`
  );
  s = s.replace(/\x00C(\d+)\x00/g, (_, i) => codeToks[Number(i)] || '');
  return s;
}

function renderInlineMdHighlight(raw) {
  const lines = String(raw || '').split('\n');
  let inFence = false;
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (/^\s*```/.test(ln)) {
      out.push(`<span class="mdl-fence">${esc(ln)}</span>`);
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      out.push(`<span class="mdl-code-ln">${esc(ln)}</span>`);
      continue;
    }
    const hm = ln.match(/^(#{1,6}\s+)(.*)$/);
    if (hm) {
      out.push(`<span class="mdl-mk">${esc(hm[1])}</span><span class="mdl-h">${_hlInlineMdSegment(hm[2])}</span>`);
      continue;
    }
    const qm = ln.match(/^(\s*&gt;\s?|\s*>\s?)(.*)$/);
    if (qm) {
      out.push(`<span class="mdl-qmk">${esc(qm[1])}</span><span class="mdl-q">${_hlInlineMdSegment(qm[2])}</span>`);
      continue;
    }
    const lm = ln.match(/^(\s*(?:[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+)(.*)$/);
    if (lm) {
      out.push(`<span class="mdl-lmk">${esc(lm[1])}</span>${_hlInlineMdSegment(lm[2])}`);
      continue;
    }
    if (/^\s*(?:---+|===+|\*\*\*+)\s*$/.test(ln)) {
      out.push(`<span class="mdl-mk">${esc(ln)}</span>`);
      continue;
    }
    out.push(_hlInlineMdSegment(ln));
  }
  return out.join('\n') + (String(raw || '').endsWith('\n') ? ' ' : '');
}

function clearAutoMdPreview(hlEl, taEl) {
  if (hlEl) {
    if (hlEl.firstChild) hlEl.replaceChildren();
    hlEl.removeAttribute('data-md-sig');
    hlEl.style.display = 'none';
    const host = taEl || (hlEl.parentElement ? hlEl.parentElement.querySelector('textarea') : null);
    if (host) host.classList.remove('is-md-live');
  }
}

function syncInlineMdBackdrop(el, hlEl) {
  if (!el || !hlEl) return;
  if (!_mdHlBound.has(el)) {
    _mdHlBound.add(el);
    el.addEventListener('scroll', () => { hlEl.scrollTop = el.scrollTop; hlEl.scrollLeft = el.scrollLeft; }, { passive: true });
  }
  const cur = String(el.value || '');
  if (!cur.trim() || !hasMarkdownSyntax(cur)) {
    clearAutoMdPreview(hlEl, el);
    return;
  }
  const sig = `${cur.length}|${cur.slice(0, 48)}|${cur.slice(-48)}`;
  if (hlEl.getAttribute('data-md-sig') !== sig) {
    hlEl.setAttribute('data-md-sig', sig);
    hlEl.innerHTML = renderInlineMdHighlight(cur);
  }
  hlEl.style.display = 'block';
  el.classList.add('is-md-live');
  hlEl.scrollTop = el.scrollTop;
  hlEl.scrollLeft = el.scrollLeft;
}

const _mdPreviewRafMap = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
function scheduleAutoMdPreview(el, hlEl) {
  if (!el || !hlEl) return;
  if (!_mdPreviewRafMap || typeof requestAnimationFrame !== 'function') {
    syncInlineMdBackdrop(el, hlEl);
    return;
  }
  const prev = _mdPreviewRafMap.get(el);
  if (prev) return;
  const raf = requestAnimationFrame(() => {
    _mdPreviewRafMap.delete(el);
    syncInlineMdBackdrop(el, hlEl);
  });
  _mdPreviewRafMap.set(el, raf);
}

function mdApplyToEl(el, start, end, text, selStart, selEnd, onAfter) {
  if (!el) return;
  const val = String(el.value || '');
  el.value = val.slice(0, start) + text + val.slice(end);
  try { el.setSelectionRange(selStart, selEnd); } catch (_) {}
  if (typeof onAfter === 'function') onAfter(el);
  try { el.focus(); } catch (_) {}
}

function mdWrapEl(el, pre, suf, onAfter) {
  if (!el) return;
  const s = el.selectionStart || 0, e = el.selectionEnd || 0;
  const val = String(el.value || ''), sel = val.slice(s, e);
  if (s >= pre.length && val.slice(s - pre.length, s) === pre && val.slice(e, e + suf.length) === suf) {
    mdApplyToEl(el, s - pre.length, e + suf.length, sel, s - pre.length, e - pre.length, onAfter);
    return;
  }
  const rep = pre + sel + suf;
  if (sel) mdApplyToEl(el, s, e, rep, s + pre.length, s + pre.length + sel.length, onAfter);
  else mdApplyToEl(el, s, e, rep, s + pre.length, s + pre.length, onAfter);
}

function mdInsertLinkEl(el, onAfter) {
  if (!el) return;
  const s = el.selectionStart || 0, e = el.selectionEnd || 0;
  const sel = String(el.value || '').slice(s, e);
  if (/^https?:\/\/\S+$/i.test(sel.trim())) {
    const rep = `[链接](${sel.trim()})`;
    mdApplyToEl(el, s, e, rep, s + 1, s + 3, onAfter);
  } else {
    const label = sel || '文字';
    const rep = `[${label}](https://)`;
    const urlStart = s + label.length + 3;
    mdApplyToEl(el, s, e, rep, urlStart, urlStart + 8, onAfter);
  }
}

function handleSmartMdKeydown(e, el, onAfter, allowOpenCmdPalette) {
  if (!e || !el || e.isComposing || e.keyCode === 229) return false;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey) {
    const k = String(e.key || '').toLowerCase();
    if (k === 'b' && !e.shiftKey) { e.preventDefault(); mdWrapEl(el, '**', '**', onAfter); return true; }
    if (k === 'i' && !e.shiftKey) { e.preventDefault(); mdWrapEl(el, '*', '*', onAfter); return true; }
    if (k === 'e' && !e.shiftKey) { e.preventDefault(); mdWrapEl(el, '`', '`', onAfter); return true; }
    if (k === 'k' && !e.shiftKey) {
      if ((el.selectionEnd || 0) > (el.selectionStart || 0)) {
        e.preventDefault();
        mdInsertLinkEl(el, onAfter);
        return true;
      }
      if (allowOpenCmdPalette && typeof openCmdPalette === 'function') {
        e.preventDefault();
        openCmdPalette();
        return true;
      }
    }
  }
  if (e.key === 'Tab' && !mod && !e.altKey) {
    e.preventDefault();
    const s = el.selectionStart || 0, end = el.selectionEnd || 0;
    const val = String(el.value || '');
    if (e.shiftKey) {
      const lineStart = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
      const lineEnd = val.indexOf('\n', end);
      const endPos = lineEnd === -1 ? val.length : lineEnd;
      const lines = val.slice(lineStart, endPos).split('\n');
      const next = lines.map(ln => ln.replace(/^ {1,2}/, '')).join('\n');
      mdApplyToEl(el, lineStart, endPos, next, lineStart, lineStart + next.length, onAfter);
    } else if (s === end) {
      mdApplyToEl(el, s, end, '  ', s + 2, s + 2, onAfter);
    } else {
      const lineStart = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
      const lineEnd = val.indexOf('\n', end);
      const endPos = lineEnd === -1 ? val.length : lineEnd;
      const lines = val.slice(lineStart, endPos).split('\n');
      const next = lines.map(ln => '  ' + ln).join('\n');
      mdApplyToEl(el, lineStart, endPos, next, lineStart, lineStart + next.length, onAfter);
    }
    return true;
  }
  if (!mod && !e.altKey && (el.selectionEnd || 0) > (el.selectionStart || 0)) {
    const pairMap = { '`': '`', '*': '*', '~': '~', '_': '_', '(': ')', '[': ']', '"': '"', "'": "'" };
    if (pairMap[e.key]) {
      e.preventDefault();
      mdWrapEl(el, e.key, pairMap[e.key], onAfter);
      return true;
    }
  }
  if (e.key === 'Enter' && e.shiftKey) {
    const s = el.selectionStart || 0, end = el.selectionEnd || 0;
    if (s === end) {
      const val = String(el.value || '');
      const lineStart = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
      const before = val.slice(lineStart, s);
      const mt = before.match(/^(\s*)(- \[[ xX]\] |[-*+] |\d+\. |>\s?)(.*)$/);
      if (mt) {
        e.preventDefault();
        const indent = mt[1], marker = mt[2], rest = mt[3];
        if (!rest.trim()) {
          mdApplyToEl(el, lineStart, s, indent, lineStart + indent.length, lineStart + indent.length, onAfter);
        } else {
          let nextMarker = marker;
          if (/^- \[[ xX]\] $/.test(marker)) nextMarker = '- [ ] ';
          else if (/^\d+\. $/.test(marker)) nextMarker = (parseInt(marker, 10) + 1) + '. ';
          const ins = '\n' + indent + nextMarker;
          mdApplyToEl(el, s, end, ins, s + ins.length, s + ins.length, onAfter);
        }
        return true;
      }
    }
  }
  return false;
}

/* ---- Claude Code-style Pasted Text Collapse (Composers & Chat Stream) ---- */
const _PASTE_FOLD_LINES = 6;
const _PASTE_FOLD_CHARS = 380;
const pasteFoldStore = {}; // scopeKey -> [{ id, num, token, text, lines, chars, open }]
let _pasteFoldSeq = 0;

function _pasteScopeList(scopeKey) {
  const k = scopeKey || '__default__';
  if (!Array.isArray(pasteFoldStore[k])) pasteFoldStore[k] = [];
  return pasteFoldStore[k];
}

function _jsAttrEsc(s) {
  return esc(String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}

function renderPasteChips(scopeKey, taId, stripId) {
  const stripEl = document.getElementById(stripId);
  if (!stripEl) return;
  const list = _pasteScopeList(scopeKey);
  if (!list.length) {
    stripEl.style.display = 'none';
    stripEl.innerHTML = '';
    return;
  }
  const sKey = _jsAttrEsc(scopeKey);
  const tId = _jsAttrEsc(taId);
  const stId = _jsAttrEsc(stripId);
  stripEl.style.display = 'flex';
  stripEl.innerHTML = list.map(it => {
    const cid = _jsAttrEsc(it.id);
    const sz = typeof fmtBytes === 'function' ? fmtBytes(it.chars) : `${it.chars} 字`;
    return `<div class="paste-chip">
      <div class="paste-chip-hdr">
        <span class="paste-chip-lbl">已粘贴文本 #${it.num} · ${it.lines} 行 · ${sz}</span>
        <span class="paste-chip-acts">
          <button type="button" class="paste-chip-btn" onclick="togglePasteChipPreview('${sKey}','${cid}','${tId}','${stId}')">${it.open ? '收起' : '展开'}</button>
          <button type="button" class="paste-chip-btn" onclick="expandPasteChipIntoInput('${sKey}','${cid}','${tId}','${stId}')" title="把原文展开回输入框以便编辑">编辑</button>
          <button type="button" class="paste-chip-x" onclick="removePasteChip('${sKey}','${cid}','${tId}','${stId}')" title="移除此段粘贴内容">×</button>
        </span>
      </div>
      <pre class="paste-chip-pre" style="display:${it.open ? 'block' : 'none'}">${esc(it.text.slice(0, 12000))}${it.text.length > 12000 ? '\n…（预览已截断，发送时保留完整内容）' : ''}</pre>
    </div>`;
  }).join('');
}

function syncPasteChips(scopeKey, el, stripId) {
  const list = _pasteScopeList(scopeKey);
  if (!list.length) {
    const st = document.getElementById(stripId);
    if (st && st.style.display !== 'none') { st.style.display = 'none'; st.innerHTML = ''; }
    return;
  }
  const val = String((el && el.value) || '');
  const kept = list.filter(it => val.includes(it.token));
  if (kept.length !== list.length) pasteFoldStore[scopeKey || '__default__'] = kept;
  renderPasteChips(scopeKey, el ? el.id : '', stripId);
}

function maybeFoldPastedText(ev, el, scopeKey, stripId, onAfter) {
  const cd = ev && (ev.clipboardData || window.clipboardData);
  if (!cd || !el) return false;
  const raw = String(cd.getData('text') || '');
  if (!raw) return false;
  const norm = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = norm.split('\n').length;
  if (lines < _PASTE_FOLD_LINES && norm.length < _PASTE_FOLD_CHARS) return false;
  ev.preventDefault();
  const list = _pasteScopeList(scopeKey);
  const num = list.length ? (Math.max.apply(null, list.map(x => x.num)) + 1) : 1;
  const id = 'pc_' + (++_pasteFoldSeq) + '_' + Date.now().toString(36);
  const token = `[已粘贴文本 #${num} · ${lines}行]`;
  list.push({ id, num, token, text: norm, lines, chars: norm.length, open: false });
  const s = el.selectionStart || 0, e = el.selectionEnd || 0;
  mdApplyToEl(el, s, e, token, s + token.length, s + token.length, onAfter);
  renderPasteChips(scopeKey, el.id, stripId);
  if (typeof toast === 'function') toast(`已折叠粘贴内容（${lines} 行），发送时自动展开全文`);
  return true;
}

function togglePasteChipPreview(scopeKey, chipId, taId, stripId) {
  const it = _pasteScopeList(scopeKey).find(x => x.id === chipId);
  if (!it) return;
  it.open = !it.open;
  renderPasteChips(scopeKey, taId, stripId);
}

function _triggerPasteInputEvent(el) {
  if (!el) return;
  try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}
}

function expandPasteChipIntoInput(scopeKey, chipId, taId, stripId) {
  const el = document.getElementById(taId);
  const list = _pasteScopeList(scopeKey);
  const idx = list.findIndex(x => x.id === chipId);
  if (idx < 0 || !el) return;
  const it = list[idx];
  el.value = String(el.value || '').split(it.token).join(it.text);
  list.splice(idx, 1);
  renderPasteChips(scopeKey, taId, stripId);
  _triggerPasteInputEvent(el);
  try { el.focus(); } catch (_) {}
}

function removePasteChip(scopeKey, chipId, taId, stripId) {
  const el = document.getElementById(taId);
  const list = _pasteScopeList(scopeKey);
  const idx = list.findIndex(x => x.id === chipId);
  if (idx < 0) return;
  const it = list[idx];
  list.splice(idx, 1);
  if (el) {
    el.value = String(el.value || '').split(it.token).join('').replace(/\n{3,}/g, '\n\n');
    _triggerPasteInputEvent(el);
  }
  renderPasteChips(scopeKey, taId, stripId);
}

function expandPasteTokens(scopeKey, rawText) {
  let out = String(rawText || '');
  const list = _pasteScopeList(scopeKey);
  for (const it of list) {
    if (out.includes(it.token)) out = out.split(it.token).join(it.text);
  }
  return out;
}

function clearPasteChips(scopeKey, stripId) {
  pasteFoldStore[scopeKey || '__default__'] = [];
  const st = document.getElementById(stripId);
  if (st) { st.style.display = 'none'; st.innerHTML = ''; }
}

function isLongUserMessage(rawText) {
  const s = String(rawText || '');
  if (!s) return false;
  return s.length > 260 || s.split('\n').length >= 7;
}

function buildUserFoldHtml(rawText, foldKey, domId, openSet, compactMode) {
  const s = String(rawText || '');
  const lines = s.split('\n');
  const lineCount = lines.length;
  const isOpen = !!(openSet && openSet.has(foldKey));
  let preview = lines.slice(0, compactMode ? 3 : 4).join('\n').slice(0, compactMode ? 180 : 220);
  const hiddenLines = Math.max(0, lineCount - (compactMode ? 3 : 4));
  if (((preview.match(/```/g) || []).length) % 2 === 1) preview += '\n```';
  else if (preview.length < s.length) preview += '…';
  const hdrTxt = hiddenLines > 0 ? `已折叠 · 共 ${lineCount} 行 · ${s.length} 字` : `长输入 · ${s.length} 字`;
  const btnLbl = isOpen ? '收起' : `展开全文${hiddenLines > 0 ? ' (+' + hiddenLines + ' 行)' : ''}`;
  return `<div class="user-fold-bar"><span>${esc(hdrTxt)}</span><button type="button" class="user-fold-btn user-fold-bar-btn" data-uf-key="${esc(foldKey)}" onclick="toggleAnyUserFold('${_jsAttrEsc(domId)}',this)">${esc(btnLbl)}</button></div>`
    + `<div id="${esc(domId)}_s" class="md-view"${isOpen ? ' style="display:none"' : ''}>${renderMarkdownRich(preview, true)}</div>`
    + `<div id="${esc(domId)}_f" class="md-view"${isOpen ? '' : ' style="display:none"'}>${renderMarkdownRich(s, true)}</div>`;
}

function toggleAnyUserFold(domId, btn) {
  const s = document.getElementById(domId + '_s');
  const f = document.getElementById(domId + '_f');
  if (!s || !f || !btn) return;
  const open = f.style.display === 'none';
  s.style.display = open ? 'none' : 'block';
  f.style.display = open ? 'block' : 'none';
  const uk = btn.getAttribute('data-uf-key') || '';
  if (typeof expandedUserFolds !== 'undefined' && uk) {
    if (open) expandedUserFolds.add(uk);
    else expandedUserFolds.delete(uk);
  }
  const origLines = btn.parentElement ? ((btn.parentElement.textContent || '').match(/共\s+(\d+)\s+行/) || [])[1] : '';
  btn.textContent = open ? '收起' : (origLines ? '展开全文' : '展开');
}

