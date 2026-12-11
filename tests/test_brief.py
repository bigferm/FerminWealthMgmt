import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_MODE"] = "demo"
os.environ["HUB_SECRETS_BACKEND"] = "file"
os.environ["ANTHROPIC_API_KEY"] = ""

import pytest  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import config, db, portfolio  # noqa: E402


@pytest.fixture(autouse=True)
def env(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "t.db")
    monkeypatch.setattr(config, "MODE", "demo")
    db.init()
    portfolio.refresh()
    yield
    portfolio.refresh()


def client(router):
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)
from datetime import datetime, timedelta, timezone

from hub import brief  # noqa: E402
from hub.agents import llm  # noqa: E402
from hub.brief_api import router  # noqa: E402


def _no_llm(monkeypatch):
    monkeypatch.setattr(llm, "has_credentials", lambda: False)


def test_build_has_all_sections():
    doc = brief.build()
    for k in ("headline", "what_changed", "top_movers", "risk_flags", "top_plays", "upcoming_catalysts",
              "next_actions", "disclaimer", "disclaimers"):
        assert k in doc, k
    assert len(doc["top_plays"]) == 3 and doc["top_movers"] and doc["upcoming_catalysts"][0]["status"] == "placeholder"
    assert doc["top_movers"][0]["week_pct"] is not None
    assert "not predictions" in doc["disclaimer"]


def test_net_worth_change_from_snapshots():
    now = datetime.now(timezone.utc)
    snaps = [{"taken_at": (now - timedelta(days=9)).isoformat(), "net_worth": 100.0},
             {"taken_at": (now - timedelta(days=8)).isoformat(), "net_worth": 200.0},
             {"taken_at": (now - timedelta(days=1)).isoformat(), "net_worth": 250.0}]
    nw = brief._net_worth_change(220.0, snaps, now)
    assert nw["week_ago"] == 200.0 and nw["change"] == 20.0 and nw["change_pct"] == 10.0
    assert brief._net_worth_change(5.0, [], now)["change"] is None


def test_empty_portfolio_headline():
    doc = brief.build(summary={"accounts": [], "net_worth": 0})
    assert "Connect an account" in doc["headline"] and doc["top_plays"] == []


def test_generate_without_credentials_degrades(monkeypatch):
    _no_llm(monkeypatch)
    monkeypatch.setattr(brief.advisor, "data_source_of", lambda accts: "live")  # demo data skips the narrative earlier
    doc = brief.generate()
    assert doc["narrative"] is None and "no Claude credentials" in doc["narrative_status"] and doc["id"]


def test_generate_with_narrative_and_failure(monkeypatch):
    monkeypatch.setattr(brief.advisor, "data_source_of", lambda accts: "live")
    monkeypatch.setattr(llm, "has_credentials", lambda: True)
    monkeypatch.setattr(llm, "research", lambda *a, **k: "A calm week.")
    assert brief.generate()["narrative"] == "A calm week."
    def boom(*a, **k):
        raise RuntimeError("api down")
    monkeypatch.setattr(llm, "research", boom)
    d = brief.generate()
    assert d["narrative"] is None and "api down" in d["narrative_status"]


def test_api_flow(monkeypatch):
    _no_llm(monkeypatch)
    with client(router) as c:
        assert c.get("/api/brief/latest").status_code == 404
        a = c.post("/api/brief/generate?narrative=false").json()
        b = c.post("/api/brief/generate").json()
        assert b["id"] == a["id"] + 1
        assert c.get("/api/brief/latest").json()["id"] == b["id"]
        h = c.get("/api/brief/history").json()["briefs"]
        assert [x["id"] for x in h] == [b["id"], a["id"]]
        md = c.get(f"/api/brief/{a['id']}/markdown")
        assert md.status_code == 200 and md.headers["content-type"].startswith("text/markdown")
        assert md.text.startswith("# Portfolio Brief") and "## Next actions" in md.text and "Educational" in md.text
        assert c.get("/api/brief/999/markdown").status_code == 404
