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

import json
from datetime import datetime, timedelta, timezone

from hub import connectors, health  # noqa: E402
from hub.connectors.base import Connector  # noqa: E402
from hub.health_api import router  # noqa: E402


def test_gather_records_success_and_failure(monkeypatch):
    class Boom(Connector):
        name = "Boom"

        def available(self):
            return True

        def accounts(self):
            raise RuntimeError("token expired")

    monkeypatch.setattr(connectors, "active_connectors", lambda: [Boom()])
    accounts, _, errors = connectors.gather()
    assert accounts == [] and errors
    rec = health._records()["Boom"]
    assert "token expired" in rec["last_error"] and rec["last_success"] is None
    health.record("Boom", True)
    rec = health._records()["Boom"]
    assert rec["last_success"] and rec["last_error"] == ""


def test_status_ok_stale_error(monkeypatch):
    now = datetime.now(timezone.utc)
    ok = health._connector_status("CSV imports", {"last_success": now.isoformat(), "last_attempt": now.isoformat(), "last_error": ""}, now)
    assert ok["status"] == "ok"
    old = (now - timedelta(hours=30)).isoformat()
    stale = health._connector_status("CSV imports", {"last_success": old, "last_attempt": old, "last_error": ""}, now)
    assert stale["status"] == "stale" and "30" in stale["message"] and stale["fix_hint"]
    err = health._connector_status("Banks (Plaid)", {"last_success": old, "last_attempt": now.isoformat(), "last_error": "ITEM_LOGIN_REQUIRED"}, now)
    assert err["status"] == "error" and "Plaid" in err["fix_hint"]
    assert health._connector_status("CSV imports", None, now)["status"] == "stale"


def test_schwab_reauth_countdown(monkeypatch):
    now = datetime.now(timezone.utc)
    rec = {"last_success": now.isoformat(), "last_attempt": now.isoformat(), "last_error": ""}
    monkeypatch.setattr(health, "schwab_days_remaining", lambda n=None: 1.5)
    s = health._connector_status("Schwab", rec, now)
    assert s["status"] == "stale" and s["reauth"]["days_remaining"] == 1.5 and "1.5 days" in s["message"]
    monkeypatch.setattr(health, "schwab_days_remaining", lambda n=None: 5.0)
    assert health._connector_status("Schwab", rec, now)["status"] == "ok"
    monkeypatch.setattr(health, "schwab_days_remaining", lambda n=None: -0.2)
    assert health._connector_status("Schwab", rec, now)["status"] == "error"


def test_schwab_days_from_token_file(tmp_path, monkeypatch):
    from hub.connectors.schwab import SchwabConnector
    p = tmp_path / "tok.json"
    now = datetime.now(timezone.utc)
    p.write_text(json.dumps({"creation_timestamp": (now - timedelta(days=3)).timestamp(), "token": {}}))
    monkeypatch.setattr(SchwabConnector, "_token_path", lambda self: p)
    assert 3.9 < health.schwab_days_remaining(now) < 4.1
    p.unlink()
    assert health.schwab_days_remaining(now) is None


def test_api_overall_and_accounts():
    portfolio.refresh()
    portfolio.summary()  # gather records the demo connector
    with client(router) as c:
        full = c.get("/api/health").json()
        assert full["accounts"] and all(a["status"] == "ok" for a in full["accounts"])
        assert "disclaimer" in full
        o = c.get("/api/health/overall").json()
        assert o["status"] == "ok" and o["counts"]["error"] == 0
        health.record("Demo data", False, "boom")
        o = c.get("/api/health/overall").json()
        assert o["status"] == "error" and o["issues"][0]["connector"] == "Demo data"
