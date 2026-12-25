"""Self-contained offline HTML/CSS/JS templates for the MuxDesk Web console.

Templates and frontend assets live under ``ai_panel/web_assets/`` with zero
build step and zero external runtime dependencies. They are assembled once at
import time into ``LOGIN_HTML`` and ``APP_HTML`` so responses are served from
memory in a single HTML payload.
"""

import os

_ASSETS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web_assets")
_JS_MODULES = (
    "01_core.js",
    "02_panes_and_views.js",
    "03_controls.js",
    "04_prefs_and_features.js",
    "05_data_viewer.js",
    "06_mobile_ux.js",
    "07_multi_layout.js",
    "08_memory.js",
)


def _read_asset(*parts):
    path = os.path.join(_ASSETS_DIR, *parts)
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def load_login_html():
    return _read_asset("login.html")


def load_app_html():
    html_skel = _read_asset("index.html")
    css = _read_asset("styles.css")
    js = "".join(_read_asset("js", name) for name in _JS_MODULES)
    return (
        html_skel
        .replace("/*__MUXDESK_CSS__*/\n", css, 1)
        .replace("/*__MUXDESK_JS__*/\n", js, 1)
    )


LOGIN_HTML = load_login_html()
APP_HTML = load_app_html()
