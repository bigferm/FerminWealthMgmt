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
