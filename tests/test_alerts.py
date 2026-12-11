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
from datetime import datetime, timezone

from hub import alerts, health, rebalance, scheduler  # noqa: E402
from hub.alerts_api import router  # noqa: E402

NOW = datetime(2026, 12, 11, 12, 0, tzinfo=timezone.utc)
OK_HEALTH = {"connectors": [], "accounts": []}


def ev(summary=None, **kw):
    kw.setdefault("health_report", OK_HEALTH)
    kw.setdefault("history", [])
    return alerts.evaluate(summary or portfolio.summary(), now=NOW, **kw)


def rules_of(res):
    return {a["rule"] for a in res["fired"]}


def test_default_rules_and_validation():
    with client(router) as c:
        rules = {r["key"]: r for r in c.get("/api/alerts/rules").json()["rules"]}
        assert rules["concentration"]["threshold"] == 25.0 and rules["sync_health"]["threshold"] is None
        r = c.put("/api/alerts/rules", json={"concentration": {"threshold": 5, "enabled": False}}).json()["rules"]
        assert next(x for x in r if x["key"] == "concentration") ["threshold"] == 5.0
        assert c.put("/api/alerts/rules", json={"nope": {}}).status_code == 422
        assert c.put("/api/alerts/rules", json={"price_move": {"threshold": "x"}}).status_code == 422
        assert c.put("/api/alerts/rules", json={"price_move": {"enabled": "yes"}}).status_code == 422


def test_evaluate_dedupes():
    first = ev()
    assert first["fired"]
    again = ev()
    assert again["fired"] == [] and again["touched"] >= len(first["fired"])
    assert len(alerts.list_alerts()) == len(first["fired"])


def test_price_move_and_concentration_thresholds():
    alerts.set_rules({"price_move": {"threshold": 2.5}, "concentration": {"threshold": 8}})
    res = ev()
    titles = {a["title"] for a in res["fired"]}
    assert any("PLTR" in t and "+3.0%" in t for t in titles)  # 3.02% day move
    assert not any("TSLA -2.1" in t for t in titles)
    assert any(a["rule"] == "concentration" and a["data"]["symbol"] == "PLTR" for a in res["fired"])


def test_concentration_resolves_then_refires_and_dismiss_sticks():
    alerts.set_rules({"concentration": {"threshold": 8}})
    first = ev()
    conc = next(a for a in first["fired"] if a["rule"] == "concentration")
    assert alerts.dismiss(conc["id"])
    assert conc["id"] not in [a["id"] for a in alerts.list_alerts()]
    assert not any(a["rule"] == "concentration" for a in ev()["fired"])  # dismissed + still true: quiet
    alerts.set_rules({"concentration": {"threshold": 90}})
    assert ev()["resolved"] >= 1
    alerts.set_rules({"concentration": {"threshold": 8}})
    assert any(a["rule"] == "concentration" for a in ev()["fired"])  # condition came back


def test_disabled_rule_does_not_fire():
    alerts.set_rules({"price_move": {"threshold": 0.5, "enabled": False}})
    assert "price_move" not in rules_of(ev())


def test_drift_cash_drag_sync_and_net_worth_rules():
    rebalance.set_targets({"equity": 10, "etf": 80, "crypto": 5, "cash": 5})
    alerts.set_rules({"cash_drag": {"threshold": 3}})
    bad_health = {"connectors": [{"connector": "Schwab", "status": "error", "message": "Last sync failed: x", "fix_hint": "Re-login."}]}
    nw = portfolio.summary()["net_worth"]
    res = ev(health_report=bad_health, history=[nw * 1.5, nw * 1.4, nw * 1.3, nw * 1.2, nw * 1.1])
    got = rules_of(res)
    assert {"allocation_drift", "sync_health", "drawdown", "milestone"} <= got
    sync = next(a for a in res["fired"] if a["rule"] == "sync_health")
    assert sync["severity"] == "critical" and "Re-login" in sync["message"]
    res2 = ev(history=[nw * 0.5] * 6)
    assert "new_high" in rules_of(res2)
    s = {**portfolio.summary()}
    s["accounts"] = [dict(a) for a in s["accounts"]]
    for a in s["accounts"]:
        if a["type"] == "brokerage":
            a["cash"] = 90000.0
            a["balance"] = a["balance"] + 90000.0
    ev(s)  # already firing from the demo cash level: touched with the new, larger figure
    drag = next(a for a in alerts.list_alerts() if a["rule"] == "cash_drag")
    assert "$18" in drag["message"]


def test_large_transaction():
    s = {**portfolio.summary()}
    today = NOW.date().isoformat()
    s["transactions"] = [{"date": today, "description": "Jewelry", "amount": -9000.0, "category": "Shopping", "account_id": "x"},
                         {"date": today, "description": "Payroll", "amount": 9000.0, "category": "Income", "account_id": "x"}] + \
                        [{"date": today, "description": "Coffee", "amount": -5.0, "category": "Dining", "account_id": "x"}] * 20
    res = ev(s)
    big = [a for a in res["fired"] if a["rule"] == "large_transaction"]
    assert len(big) == 1 and "Jewelry" in big[0]["title"]


def test_api_endpoints_and_dismiss():
    with client(router) as c:
        out = c.post("/api/alerts/evaluate").json()
        assert "fired" in out and "disclaimer" in out
        listing = c.get("/api/alerts").json()
        assert listing["alerts"] and set(listing["counts"]) == {"info", "warn", "critical"}
        sev = [a["severity"] for a in listing["alerts"]]
        assert sev == sorted(sev, key=("critical", "warn", "info").index)
        aid = listing["alerts"][0]["id"]
        assert c.post(f"/api/alerts/{aid}/dismiss").status_code == 200
        assert aid not in [a["id"] for a in c.get("/api/alerts").json()["alerts"]]
        assert aid in [a["id"] for a in c.get("/api/alerts?include_dismissed=true").json()["alerts"]]
        assert c.post("/api/alerts/9999/dismiss").status_code == 404
        assert c.get("/api/alerts?severity=bogus").status_code == 422


def test_scheduler_registers_alert_job(monkeypatch):
    monkeypatch.setattr(config, "SCHEDULER_ENABLED", True)
    monkeypatch.setattr(scheduler, "_sched", None)
    scheduler.start()
    try:
        assert "alerts" in {j.id for j in scheduler._sched.get_jobs()}
    finally:
        scheduler.stop()
    monkeypatch.setattr(config, "SCHEDULER_ENABLED", False)
    scheduler.start()
    assert scheduler._sched is None
