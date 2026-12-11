"""Regression tests from the 2026-12-11 review pass."""
import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ.setdefault("HUB_SCHEDULER", "0")
os.environ.setdefault("HUB_OFFLINE", "1")
os.environ.setdefault("HUB_MODE", "demo")
os.environ.setdefault("HUB_SECRETS_BACKEND", "file")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import advisor, brief, config, forecast_api, portfolio  # noqa: E402
from hub.app import app  # noqa: E402
from hub.market import news  # noqa: E402

H = {"X-Hub": "1", "Content-Type": "application/json"}


@pytest.fixture(autouse=True)
def demo_mode(monkeypatch):
    monkeypatch.setattr(config, "MODE", "demo")
    portfolio.refresh()
    yield
    portfolio.refresh()


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


# ---- input caps (CPU and NaN/inf) ----
@pytest.mark.parametrize("qs", ["years=51", "years=0", "paths=5001", "paths=1", "inflation=0.9", "monthly_contribution=1e12",
                                "monthly_contribution=inf", "monthly_contribution=nan", "method=evil"])
def test_forecast_portfolio_caps(client, qs):
    assert client.get(f"/api/forecast/portfolio?{qs}").status_code == 422


@pytest.mark.parametrize("qs", ["target=1e20&years=5", "target=inf&years=5", "target=1000&years=61", "target=1000&years=5&monthly=inf",
                                "target=1000&years=5&monthly=1e12", "target=1000&years=5&paths=99999"])
def test_forecast_goal_caps(client, qs):
    assert client.get(f"/api/forecast/goal?{qs}").status_code == 422


def test_forecast_max_allowed_is_fast_enough(client):
    import time
    t = time.time()
    r = client.get("/api/forecast/portfolio?years=50&paths=5000&method=bootstrap&monthly_contribution=1000")
    assert r.status_code == 200 and time.time() - t < 30
    fan = r.json()["fan"][-1]
    assert fan["p5"] <= fan["p25"] <= fan["p50"] <= fan["p75"] <= fan["p95"]


def test_simulations_are_bounded_when_busy(client):
    held = [forecast_api._SIM_SLOTS.acquire() for _ in range(3)]
    try:
        assert client.get("/api/forecast/portfolio?paths=100").status_code == 429
        assert client.get("/api/forecast/goal?target=1000&years=1").status_code == 429
        assert client.get("/api/forecast/risk").status_code == 200  # cheap endpoints are unaffected
    finally:
        for _ in held:
            forecast_api._SIM_SLOTS.release()
    assert client.get("/api/forecast/portfolio?paths=100").status_code == 200


def test_nan_and_inf_bodies_are_rejected(client):
    a = client.post("/api/assets", headers=H, content='{"name": "x", "kind": "home", "value": NaN}')
    assert a.status_code == 422
    a = client.post("/api/assets", headers=H, content='{"name": "x", "kind": "home", "value": Infinity}')
    assert a.status_code == 422
    r = client.put("/api/alerts/rules", headers=H, content='{"concentration": {"threshold": NaN}}')
    assert r.status_code == 422
    w = client.post("/api/rebalance/whatif", headers=H, content='{"type": "invest", "amount": Infinity, "symbol": "VOO"}')
    assert w.status_code == 422
    w = client.post("/api/rebalance/whatif", headers=H, content='{"type": "sell", "symbol": "NVDA", "shares": NaN}')
    assert w.status_code == 422
    p = client.post("/api/advisor/profile", headers=H, content='{"annual_income": NaN}')
    assert p.status_code == 422


def test_asset_as_of_lower_bound(client):
    r = client.post("/api/assets", headers=H, json={"name": "x", "kind": "home", "value": 1, "as_of": "1066-10-14", "growth_pct": 100})
    assert r.status_code == 422


# ---- links from feeds ----
@pytest.mark.parametrize("bad", ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,<b>", "vbscript:x", "//evil.example", ""])
def test_feed_links_must_be_http(bad):
    assert news.safe_link(bad) == ""


def test_feed_links_http_kept():
    assert news.safe_link("https://example.com/a?b=1") == "https://example.com/a?b=1"


# ---- data source labelling ----
def test_demo_stays_demo_with_manual_items():
    accts = [{"source": "demo", "type": "brokerage"}, {"source": "manual", "type": "manual"}]
    assert advisor.data_source_of(accts) == "demo"
    assert advisor.data_source_of([{"source": "robinhood", "type": "brokerage"}, {"source": "demo", "type": "checking"}]) == "live"
    assert advisor.data_source_of([]) == "none"
    assert advisor.data_source_of([{"source": "manual", "type": "manual"}]) == "manual"


def test_brief_labels_demo_data_and_skips_narrative(client, monkeypatch):
    client.post("/api/assets", headers=H, json={"name": "House", "kind": "home", "value": 400000})
    try:
        monkeypatch.setattr(brief.llm, "has_credentials", lambda: True)
        monkeypatch.setattr(brief.llm, "research", lambda *a, **k: pytest.fail("LLM must not see demo data"))
        b = client.post("/api/brief/generate", headers=H).json()
        assert b["data_source"] == "demo"
        assert b["narrative"] is None and "sample data" in b["narrative_status"]
        md = client.get(f"/api/brief/{b['id']}/markdown").text
        assert "Sample data" in md
    finally:
        for it in client.get("/api/assets").json()["items"]:
            client.delete(f"/api/assets/{it['id']}", headers=H)


def test_advisor_reports_demo_with_manual_items(client):
    client.post("/api/assets", headers=H, json={"name": "Car", "kind": "vehicle", "value": 9000})
    try:
        assert client.get("/api/advisor/plays").json()["data_source"] == "demo"
    finally:
        for it in client.get("/api/assets").json()["items"]:
            client.delete(f"/api/assets/{it['id']}", headers=H)


# ---- profile rate units ----
@pytest.mark.parametrize("raw,expect", [(1, 0.01), (24, 0.24), (0.24, 0.24), (7, 0.07)])
def test_rate_units(raw, expect):
    p = advisor.normalize_profile({"tax_bracket": raw if raw < 60 else 0.24, "mortgage_rate": raw if raw <= 30 else 0.07})
    assert p["tax_bracket"] == pytest.approx(expect if raw < 60 else 0.24)
    if raw <= 30:
        assert p["mortgage_rate"] == pytest.approx(expect)


def test_profile_free_text_is_bounded():
    p = advisor.normalize_profile({"goals": ["g" * 5000], "skills": ["S" * 500], "employer_stock_symbol": "x" * 500,
                                   "other_debts": [{"name": "n" * 999, "balance": 1, "apr": 5}]})
    assert len(p["goals"][0]) == 80 and len(p["skills"][0]) == 80 and len(p["employer_stock_symbol"]) == 12
    assert len(p["other_debts"][0]["name"]) == 80
    with pytest.raises(ValueError):
        advisor.normalize_profile({"goals": ["a"] * 51})
    with pytest.raises(ValueError):
        advisor.normalize_profile({"other_debts": [{"name": "d", "balance": 1, "apr": 1}] * 51})


def test_demo_alerts_and_briefs_are_purged_in_live_mode(client):
    from hub import alerts
    r = client.post("/api/alerts/evaluate", headers=H).json()
    assert r["candidates"] > 0
    b = client.post("/api/brief/generate?narrative=false", headers=H).json()
    assert b["data_source"] == "demo"
    alerts.purge_demo()
    brief.purge_demo()
    assert client.get("/api/alerts?include_dismissed=true").json()["alerts"] == []
    assert all(h["id"] != b["id"] for h in client.get("/api/brief/history").json()["briefs"])


def test_health_errors_never_carry_credentials():
    from hub import health
    out = health.scrub("401 for url ?client_secret=abcd1234efgh&x=1 Authorization: Bearer eyJhbGciOi.payload.sig password=hunter2xx")
    assert "abcd1234efgh" not in out and "eyJhbGciOi" not in out and "hunter2xx" not in out
    assert health.scrub("Connection refused") == "Connection refused"


def test_no_guaranteed_return_wording(client):
    import json
    client.post("/api/advisor/profile", headers=H, json={"card_apr": 24, "annual_income": 90000})
    try:
        text = json.dumps([client.get("/api/advisor/plays").json(), client.get("/api/advisor/plan").json(),
                           client.get("/api/advisor/waterfall?amount=5000").json()]).lower()
    finally:
        client.put("/api/advisor/profile", headers=H, json={})
    assert "guaranteed return" not in text and "guaranteed savings" not in text


def test_whatif_sell_of_zero_quantity_position_is_a_clean_error():
    from hub import rebalance
    summary = {"allocation": [{"key": "equity", "value": 100.0}], "accounts": [
        {"id": "a", "institution": "X", "name": "Y", "type": "brokerage", "cash": 0, "balance": 100, "source": "demo",
         "holdings": [{"symbol": "ZZ", "name": "Z", "quantity": 0, "price": 0, "value": 100.0, "cost_basis": 50, "asset_class": "equity"}]}]}
    with pytest.raises(ValueError):
        rebalance.what_if(summary, {"type": "sell", "symbol": "ZZ", "dollars": 10}, {"asset_class": {}, "symbol": {}})
