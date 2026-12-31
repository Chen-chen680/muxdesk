"""Self-contained offline HTML/CSS/JS templates for the MuxDesk Web console.

The standalone document embeds every feature. Normal Web requests use a
versioned shell and locally served, on-demand feature scripts.
"""

import hashlib
import json
import os

from .agent_shared import HARNESS_CONTROLS

_CONTROLS_JS = "const harnessControls = " + json.dumps(HARNESS_CONTROLS) + ";\n"

_ASSETS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web_assets")
_JS_MODULES = (
    "01_core.js",
    "18_view_state.js",
    "19_history.js",
    "24_ux.js",
    "30_navigation.js",
    "02_panes_and_views.js",
    "22_transcript.js",
    "03_controls.js",
    "23_composer.js",
    "25_tools.js",
    "26_review.js",
    "27_work.js",
    "28_selection.js",
    "29_harness.js",
    "31_activity.js",
    "21_btw.js",
    "04_prefs_and_features.js",
    "05_data_viewer.js",
    "06_mobile_ux.js",
    "20_workspace.js",
    "07_multi_layout.js",
    "08_memory.js",
    "09_ku_studio.js",
    "10_ku_editor.js",
    "16_models.js",
    "17_overview.js",
    "11_tasks.js",
    "32_workflow.js",
    "33_flow_view.js",
    "12_git_diff.js",
    "13_memory_audit.js",
    "14_usage.js",
)


def _read_asset(*parts):
    path = os.path.join(_ASSETS_DIR, *parts)
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


BRAND_SVG = _read_asset("brand.svg").strip()


def _load_page(name):
    return (_read_asset(name)
            .replace("<!--MUXDESK_MARK-->", BRAND_SVG)
            .replace("/*__MUXDESK_THEME__*/", _read_asset("theme-init.js")))


def load_login_html():
    return _load_page("login.html")


def load_styles_css():
    return _read_asset("styles.css") + "\n" + _read_asset("experience.css")


def load_app_js():
    return _CONTROLS_JS + "".join(_read_asset("js", name) for name in _JS_MODULES)


def load_app_html():
    html_skel = _load_page("index.html")
    css = load_styles_css()
    js = load_app_js()
    return (
        html_skel
        .replace("/*__MUXDESK_CSS__*/\n", css, 1)
        .replace("/*__MUXDESK_JS__*/\n", js, 1)
    )


# Overlap authenticated reads with static downloads. Only the last event is
# needed because a cursor gap triggers a full reconciliation.
_EARLY_READ = """<script>
(() => {
  const start = window.muxdeskStartup = {};
  start.panes = fetch('/api/panes?include_all=1&cursor=1&node=all')
    .then(r => r.ok ? r.json() : null).catch(() => null);
  if (typeof EventSource !== 'undefined') {
    const stream = start.stream = new EventSource('/api/events_stream');
    start.remember = e => { start.latest = e; };
    stream.addEventListener('state', start.remember);
  }
})();
</script>"""


def load_app_html_split(css_hash="", js_hash=""):
    """Return lightweight HTML shell referencing versioned immutable static assets."""
    html_skel = _load_page("index.html")
    c_ver = css_hash or CSS_HASH
    j_ver = js_hash or JS_HASH
    return (
        html_skel
        .replace("<style>", '<link rel="preload" as="script" href="/static/app.js?v={}">'.format(j_ver)
                 + _EARLY_READ + "<style>", 1)
        .replace("<style>\n/*__MUXDESK_CSS__*/\n</style>", '<link rel="stylesheet" href="/static/styles.css?v={}">'.format(c_ver), 1)
        .replace("<script>\n/*__MUXDESK_JS__*/\n</script>", '<script src="/static/app.js?v={}"></script>'.format(j_ver), 1)
    )


LOGIN_HTML = load_login_html()
APP_CSS = load_styles_css()
APP_JS = load_app_js()
CSS_HASH = hashlib.sha1(APP_CSS.encode("utf-8")).hexdigest()[:12]
_FEATURES = {
    "tools": ("25_tools.js",),
    "review": ("26_review.js",),
    "work": ("27_work.js",),
    "selection": ("28_selection.js",),
    "harness": ("29_harness.js",),
    "layout": ("07_multi_layout.js",),
    "btw": ("21_btw.js",),
    "models": ("16_models.js",),
    "overview": ("17_overview.js", "31_activity.js"),
    "viewer": ("05_data_viewer.js",),
    "editor": ("09_ku_studio.js", "10_ku_editor.js"),
    "tasks": ("11_tasks.js",),
    "workflow": ("32_workflow.js", "33_flow_view.js"),
    "diff": ("12_git_diff.js",),
    "audit": ("13_memory_audit.js",),
    "usage": ("14_usage.js",),
}
FEATURE_JS = {name: "\n".join(_read_asset("js", f) for f in files).encode("utf-8")
              for name, files in _FEATURES.items()}
FEATURE_VERSIONS = {key: hashlib.sha1(data).hexdigest()[:12] for key, data in FEATURE_JS.items()}
_lazy_files = {f for files in _FEATURES.values() for f in files}
BOOT_JS = (_CONTROLS_JS + "const featureVersions = " + json.dumps(FEATURE_VERSIONS) + ";\n" +
           "\n".join(_read_asset("js", name) for name in _JS_MODULES if name not in _lazy_files))
JS_HASH = hashlib.sha1(BOOT_JS.encode("utf-8")).hexdigest()[:12]
APP_HTML = load_app_html()
APP_HTML_SPLIT = load_app_html_split(CSS_HASH, JS_HASH)
