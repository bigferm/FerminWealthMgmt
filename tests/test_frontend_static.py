"""Guards for the static front end (no browser): accessibility landmarks, footer disclaimer, command aliases, timeouts."""
import re
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"
HTML = (WEB / "index.html").read_text(encoding="utf-8")
APP = (WEB / "app.js").read_text(encoding="utf-8")
CSS = (WEB / "styles.css").read_text(encoding="utf-8")


def test_landmarks_skip_link_and_disclaimer():
    assert 'class="skip"' in HTML and 'href="#view"' in HTML
    assert "<main " in HTML and "<footer" in HTML and 'aria-label="Screens"' in HTML
    assert "Educational information, not financial advice. Data may be delayed." in HTML
    assert 'id="toast"' in HTML and 'aria-live="polite"' in HTML


def test_no_command_alias_shadows_a_ticker():
    block = re.search(r"const COMMANDS = \{(.*?)\};", APP, re.S).group(1)
    keys = re.findall(r"\b([A-Z]+):", block)
    assert keys and all(len(k) >= 2 for k in keys)
    for shadowed in ("F", "N", "AI"):
        assert shadowed not in keys
    assert "forecast" in block and "FCST" in keys


def test_read_timeouts_and_slow_hint():
    assert "45000" in APP and "20000" in APP and "SLOW_HINT_MS = 6000" in APP
    assert "market|forecast" in APP


def test_tokens_defined_and_reduced_motion_respected():
    for tok in ("--r-md", "--e-1", "--d-base", "--f-label", "--s-4", "--ease-out", "--focus"):
        assert tok + ":" in CSS
    assert "prefers-reduced-motion" in CSS
    for css in ("styles.css", "screens.css"):
        assert "#4b5664" not in (WEB / css).read_text(encoding="utf-8")


JS = {n: (WEB / n).read_text(encoding="utf-8") for n in ("brief.js", "alerts.js", "rebalance.js", "assets.js")}


def test_new_screens_scripts_rail_and_order():
    app_pos = HTML.index("/static/app.js")
    for name in JS:
        assert HTML.index(f"/static/{name}") < app_pos
    for view in ("assets", "rebalance", "brief", "alerts"):
        assert f'data-view="{view}"' in HTML and f'"{view}"' in APP.split("const VIEW_ORDER")[1].split("\n")[0]
    assert HTML.count('class="rail-sec"') == 5 and 'id="bell"' in HTML and 'id="health-btn"' in HTML


def test_colon_command_scheme_and_ticker_safe_bare_words():
    bare = re.search(r"const BARE_OK = new Set\(\[(.*?)\]\)", APP, re.S).group(1)
    for risky in ("RES", "CASH", "HOME", "TREE", "LINK", "ADV", "HELP"):
        assert f'"{risky}"' not in bare
    for cmd in ("BRIEF", "ALERTS", "REBAL", "ASSETS"):
        assert f"{cmd}:" in APP
    assert 'v.startsWith(":")' in APP


def test_rebalance_is_educational_and_never_posts_trades():
    assert "Educational only" in JS["rebalance.js"] and "No trades are placed" in JS["rebalance.js"]
    assert "/api/rebalance/whatif" in JS["rebalance.js"] and "execute" not in JS["rebalance.js"].lower()


def test_background_refresh_has_no_skeleton_path():
    assert "render(false, true)" in APP and "settled(" in APP
