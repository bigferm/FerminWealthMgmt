"""The web shell: the files the browser is served and the contracts between them."""
import os
import tempfile

os.environ["HUB_DB_PATH"] = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_MODE"] = "demo"
os.environ["HUB_SECRETS_BACKEND"] = "file"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub.app import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_cosmos_script_is_served_and_declares_its_api(client):
    r = client.get("/static/cosmos.js")
    assert r.status_code == 200
    body = r.text
    for name in ("init", "setMood", "pulse", "setQuality", "destroy"):
        assert name in body
    assert "prefers-reduced-motion" in body
    assert "webglcontextlost" in body and "webglcontextrestored" in body
    assert "visibilitychange" in body


def test_index_uses_the_cosmos_canvas_and_not_the_body_scene(client):
    html = client.get("/").text
    assert 'id="cosmos"' in html
    assert "world-bg" not in html and "world-fx" not in html
    assert "/static/world.js" not in html
    assert "/static/cosmos.js" in html


def test_styles_are_sans_and_define_glass(client):
    css = client.get("/static/ferminal.css").text
    assert "Times New Roman" not in css
    for token in ("--glass:", "--glass-edge:", "--glass-blur:", "--sans:", ".panel"):
        assert token in css
    assert 'data-cosmos="off"' in css


def test_advice_script_is_served_and_loaded(client):
    r = client.get("/static/advice.js")
    assert r.status_code == 200
    assert "rank" in r.text
    assert "/static/advice.js" in client.get("/").text


def test_now_workspace_panels_are_declared(client):
    js = client.get("/static/app.js").text
    for panel in ("panel-networth", "panel-watchlist", "panel-positions", "panel-advice"):
        assert panel in js
    assert "Advice.rank" in js and "Cosmos.setMood" in js and "Cosmos.pulse" in js
    assert "World.setData(data)" not in js


def test_no_references_to_the_old_world_remain(client):
    app = client.get("/static/app.js").text
    assert "World." not in app and "const World" not in app
    assert "world-bg" not in app and "world-fx" not in app and "drawInflow" not in app
    assert client.get("/static/world.js").status_code == 404
    css = client.get("/static/ferminal.css").text
    assert "body.nexus" not in css and ".arrivals" not in css


def test_chapter_sections_are_glass_panels(client):
    css = client.get("/static/ferminal.css").text
    sec = [l for l in css.splitlines() if l.startswith(".sec {")]
    assert sec and "var(--glass)" in sec[0]


def test_cosmos_ships_without_its_test_hook_and_falls_back_to_an_opaque_surface(client):
    assert "_stat" not in client.get("/static/cosmos.js").text
    css = client.get("/static/ferminal.css").text
    off = css.split('data-cosmos="off"] {', 1)[1].split("}", 1)[0]
    assert "--glass: #" in off   # opaque: no alpha channel, so nothing depends on the sky for contrast


# ---- final review fixes ----

def test_cosmos_refuses_software_webgl_and_can_turn_itself_off(client):
    js = client.get("/static/cosmos.js").text
    assert "failIfMajorPerformanceCaveat: true" in js
    assert "turnOff" in js   # still over budget at the light setting: stop drawing and leave the gradient
    assert 'html[data-cosmos="off"] .cosmos' in client.get("/static/ferminal.css").text


def test_ripple_has_no_pow_of_a_negative_base(client):
    js = client.get("/static/cosmos.js").text
    assert "pow((length" not in js


def test_now_refresh_keeps_focus_scroll_and_an_open_drawer(client):
    js = client.get("/static/app.js").text
    for key in ('data-fk="adv:', 'data-fk="pos:', 'data-fk="wl:'):
        assert key in js
    assert "panelScroll" in js
    assert 'classList.contains("hidden")) render()' in js.replace("\n", " ") or "drawerClosed()" in js


def test_unbacked_chapter_figures_have_a_legibility_shadow(client):
    css = client.get("/static/ferminal.css").text
    line = [l for l in css.splitlines() if l.startswith(".figures") and "text-shadow" in l]
    assert line
