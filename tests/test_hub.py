import os
import tempfile

os.environ["HUB_DB_PATH"] = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_MODE"] = "demo"
os.environ["HUB_SECRETS_BACKEND"] = "file"
os.environ["ANTHROPIC_API_KEY"] = ""

from fastapi.testclient import TestClient  # noqa: E402

from hub import db  # noqa: E402
from hub.agents import llm  # noqa: E402
from hub.agents.researchers import AGENTS  # noqa: E402
from hub.app import app  # noqa: E402
from hub.connectors.csv_import import CsvImportConnector  # noqa: E402


import pytest  # noqa: E402

from hub import config, portfolio  # noqa: E402


@pytest.fixture(autouse=True)
def demo_mode(monkeypatch):
    monkeypatch.setattr(config, "MODE", "demo")  # other test modules may import config first
    portfolio.refresh()
    yield
    portfolio.refresh()


def client():
    return TestClient(app)


def test_summary_rolls_up_demo_accounts():
    with client() as c:
        s = c.get("/api/summary").json()
    assert s["net_worth"] == round(s["assets"] + s["liabilities"], 2)
    assert s["liabilities"] < 0
    assert {"Robinhood", "Schwab"} <= {i["name"] for i in s["institutions"]}
    assert abs(sum(a["pct"] for a in s["allocation"]) - 100) < 0.01
    assert s["top_holdings"][0]["value"] >= s["top_holdings"][-1]["value"]


def test_market_endpoints_work_offline():
    with client() as c:
        assert len(c.get("/api/market/indices").json()) == 10
        q = c.get("/api/market/quote/NVDA").json()
        assert q["quote"]["symbol"] == "NVDA" and len(q["history"]) > 100
        rows = c.get("/api/market/screener?min_change=0&sort=price&desc=false").json()
        assert all(r["change_pct"] >= 0 for r in rows)
        assert [r["price"] for r in rows] == sorted(r["price"] for r in rows)
        assert c.get("/api/market/heatmap").json()
        assert c.get("/api/news").json()


def test_agents_file_demo_notes_without_key(monkeypatch):
    monkeypatch.setattr(llm, "has_credentials", lambda: False)
    db.init()
    for agent in AGENTS.values():
        assert agent.run() > 0
    with client() as c:
        res = c.get("/api/research").json()
        assert {n["agent"] for n in res["notes"]} == set(AGENTS)
        assert all(a["status"] == "ok" for a in res["agents"])
        nid = res["notes"][0]["id"]
        c.post(f"/api/research/notes/{nid}/pin?pinned=true", headers={"X-Hub": "1"})
        assert c.get("/api/research").json()["notes"][0]["pinned"]
        assert c.post("/api/research/nope/run", headers={"X-Hub": "1"}).status_code == 404


def test_split_sections():
    md = "intro\n## One\nbody 1\nTags: a, b\n## Two\nbody 2"
    assert llm.split_sections(md) == [("One", "body 1\nTags: a, b"), ("Two", "body 2")]


def test_csv_import(tmp_path, monkeypatch):
    from hub import config
    monkeypatch.setattr(config, "IMPORTS_DIR", tmp_path)
    (tmp_path / "Chase__Checking__checking.csv").write_text(
        "Date,Description,Amount,Balance\n2026-12-01,Payroll,3000.00,5000.00\n2026-11-30,Coffee,(4.50),2000.00\n")
    conn = CsvImportConnector()
    assert conn.available()
    [acct] = conn.accounts()
    assert acct.institution == "Chase" and acct.balance == 5000.0
    assert [t.amount for t in conn.transactions()] == [3000.0, -4.5]


def test_dashboard_served():
    with client() as c:
        r = c.get("/")
        assert r.status_code == 200 and "FERMIN" in r.text
        assert c.get("/static/app.js").status_code == 200


def test_forecast_and_plays_assets_wired_and_served():
    with client() as c:
        html = c.get("/").text
        for asset in ("forecast.js", "plays.js", "screens.css"):
            assert f"/static/{asset}" in html, asset
        # new scripts load before app.js so they can register their views
        assert html.index("/static/forecast.js") < html.index("/static/plays.js") < html.index("/static/app.js")
        assert 'data-view="forecast"' in html and 'data-view="plays"' in html
        # Connect accounts stays the last rail item
        assert html.rindex('data-view="settings"') > html.rindex('data-view="plays"')
        for asset in ("forecast.js", "plays.js", "screens.css"):
            r = c.get(f"/static/{asset}")
            assert r.status_code == 200 and len(r.text) > 500, asset
