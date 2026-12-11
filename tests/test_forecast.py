import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "fc.db"))
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_MODE"] = "demo"
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_SECRETS_BACKEND"] = "file"

from datetime import date, timedelta  # noqa: E402

import pytest  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import config, db, forecast as fc, portfolio  # noqa: E402
from hub.forecast_api import router  # noqa: E402

POS = [{"symbol": "NVDA", "value": 40000, "asset_class": "equity", "sector": "Technology"},
       {"symbol": "VOO", "value": 30000, "asset_class": "etf"},
       {"symbol": "BTC", "value": 10000, "asset_class": "crypto"},
       {"symbol": "CASH", "value": 20000, "asset_class": "cash"}]


def series(n=252, drift=0.0004, amp=0.01, phase=0.0):
    import math
    return [100 * math.exp(drift * i + amp * math.sin(i / 5 + phase) * 3) for i in range(n)]


@pytest.fixture(autouse=True)
def demo(monkeypatch):
    monkeypatch.setattr(config, "MODE", "demo")
    db.init()
    portfolio.refresh()
    yield
    portfolio.refresh()


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


def monotone(b):
    return b["p5"] <= b["p25"] <= b["p50"] <= b["p75"] <= b["p95"]


def test_quantile():
    assert fc.quantile([1, 2, 3, 4, 5], 0.5) == 3
    assert fc.quantile([], 0.5) == 0.0
    assert fc.quantile([1, 2], 0.25) == 1.25


def test_portfolio_projection_deterministic_and_monotone():
    a = fc.project_portfolio(100000, 0.07, 0.15, years=20, monthly_contribution=500, n_paths=300, seed=7)
    b = fc.project_portfolio(100000, 0.07, 0.15, years=20, monthly_contribution=500, n_paths=300, seed=7)
    c = fc.project_portfolio(100000, 0.07, 0.15, years=20, monthly_contribution=500, n_paths=300, seed=8)
    assert a == b and a != c
    assert len(a["fan"]) == 21 and [h["years"] for h in a["horizons"]] == [1, 5, 10, 20]
    assert all(monotone(p) for p in a["fan"])
    assert a["fan"][-1]["p50"] > a["fan"][1]["p50"]
    assert a["horizons"][-1]["contributed"] == 100000 + 500 * 240


def test_spread_widens_and_contributions_help():
    lo = fc.project_portfolio(50000, 0.07, 0.15, 10, 0, n_paths=400, seed=1)
    hi = fc.project_portfolio(50000, 0.07, 0.15, 10, 1000, n_paths=400, seed=1)
    spread = lambda p: p["p95"] - p["p5"]  # noqa: E731
    assert spread(lo["fan"][10]) > spread(lo["fan"][1])
    assert hi["fan"][10]["p50"] > lo["fan"][10]["p50"]


def test_inflation_reduces_real_value_and_bootstrap():
    nom = fc.project_portfolio(50000, 0.07, 0.15, 10, 0, inflation=0, n_paths=300, seed=3)
    real = fc.project_portfolio(50000, 0.07, 0.15, 10, 0, inflation=0.03, n_paths=300, seed=3)
    assert real["fan"][10]["p50"] < nom["fan"][10]["p50"] and real["real_dollars"]
    rets = fc.simple_returns(series(300))
    bs = fc.project_portfolio(50000, 0.07, 0.15, 5, 0, n_paths=200, seed=3, model_returns=rets, method="bootstrap")
    assert bs["method"] == "bootstrap" and all(monotone(p) for p in bs["fan"])
    short = fc.project_portfolio(50000, 0.07, 0.15, 5, 0, n_paths=100, seed=3, model_returns=rets[:10], method="bootstrap")
    assert short["method"] == "gbm"


def test_zero_start_and_zero_vol():
    z = fc.project_portfolio(0, 0.07, 0.15, 5, 0, n_paths=100)
    assert z["fan"][-1]["p95"] == 0
    flat = fc.project_portfolio(1000, 0.05, 0.0, 1, 0, n_paths=100)
    assert flat["fan"][1]["p5"] == pytest.approx(flat["fan"][1]["p95"])
    assert flat["fan"][1]["p50"] == pytest.approx(1000 * 1.05, rel=0.01)


def test_goal_probability_logic():
    easy = fc.goal_probability(100000, 50000, 10, 0, 0.07, 0.15, n_paths=300, seed=1)
    hard = fc.goal_probability(10000, 2_000_000, 10, 100, 0.07, 0.15, n_paths=300, seed=1)
    assert easy["probability"] > 0.99 and easy["required_monthly_for_desired"] == 0
    assert hard["probability"] < 0.01 and hard["required_monthly_for_desired"] > 1000
    assert hard["verdict"] == "behind"


def test_required_contribution_hits_desired_probability():
    g = fc.goal_probability(50000, 500000, 15, 200, 0.07, 0.15, n_paths=500, seed=5, desired=0.85)
    again = fc.goal_probability(50000, 500000, 15, g["required_monthly_for_desired"], 0.07, 0.15,
                                n_paths=500, seed=5)
    assert again["probability"] >= 0.85 and again["probability"] < 0.88
    probs = [r["probability"] for r in g["probability_by_contribution"]]
    assert probs == sorted(probs)


def test_symbol_forecast_trend_and_cones():
    up = fc.symbol_forecast("up", series(252, drift=0.001, amp=0.002))
    assert up["available"] and up["trend"]["direction"] == "up"
    assert up["outlook"]["label"] in ("Constructive", "Mildly constructive")
    assert 0 < up["outlook"]["confidence"] <= 0.7 and "not a prediction" in up["outlook"]["caveat"].lower()
    for c in up["cones"]:
        assert c["low_2s"] < c["low_1s"] < c["median"] < c["high_1s"] < c["high_2s"]
    assert [c["days"] for c in up["cones"]] == [30, 90, 180]
    assert up["cones"][2]["high_1s"] - up["cones"][2]["low_1s"] > up["cones"][0]["high_1s"] - up["cones"][0]["low_1s"]
    down = fc.symbol_forecast("dn", series(252, drift=-0.002, amp=0.002))
    assert down["trend"]["direction"] == "down" and "caut" in down["outlook"]["label"].lower()
    assert down["max_drawdown_pct"] < -30


def test_symbol_forecast_edge_cases():
    assert fc.symbol_forecast("x", [])["available"] is False
    assert fc.symbol_forecast("x", [1, 2, 3])["available"] is False
    flat = fc.symbol_forecast("x", [10.0] * 60)
    assert flat["available"] and flat["sharpe"] != float("inf")
    rows = fc.symbol_forecast("x", [{"close": c} for c in series(60)])
    assert rows["available"]


def test_max_drawdown():
    assert fc.max_drawdown([100, 120, 60, 90]) == pytest.approx(-0.5)
    assert fc.max_drawdown([1, 2, 3]) == 0


def test_stress_scenarios_apply_to_holdings():
    r = fc.stress_test(POS)
    by = {s["key"]: s for s in r["scenarios"]}
    assert set(by) == set(fc.SCENARIOS)
    assert r["portfolio_value"] == 100000
    # 2008: 40k*-0.5 + 30k*-0.45 + 10k*-0.6 + 0
    assert by["financial_crisis"]["change"] == pytest.approx(-20000 - 13500 - 6000)
    assert by["tech_crash"]["change"] < 0 < by["bull_case"]["change"]
    assert by["tech_crash"]["worst_hit"][0]["symbol"] == "NVDA"
    assert by["tech_crash"]["new_value"] == pytest.approx(100000 + by["tech_crash"]["change"])
    empty = fc.stress_test([])
    assert empty["portfolio_value"] == 0 and empty["scenarios"][0]["change_pct"] == 0


def test_risk_metrics():
    hist = {"NVDA": series(252, 0.001, 0.02), "VOO": series(252, 0.0004, 0.005, 1), "BTC": series(252, 0.002, 0.05, 2)}
    r = fc.risk_metrics(POS, hist, series(252, 0.0004, 0.005, 1))
    assert 0 < r["volatility_pct"] < 100 and r["beta"] is not None
    assert r["top3_weight_pct"] == pytest.approx(90.0)
    assert 1 / 3 <= r["hhi"] <= 1 and 0 <= r["diversification_score"] <= 100
    concentrated = fc.risk_metrics([{"symbol": "A", "value": 1, "asset_class": "equity"}], {})
    assert concentrated["hhi"] == 1 and concentrated["diversification_score"] < r["diversification_score"]
    assert concentrated["beta"] is None
    assert fc.risk_metrics([], {})["empty"] is True


def txns(today):
    out = []
    for k in range(2):
        out.append({"date": (today - timedelta(days=5 + 15 * k)).isoformat(), "description": "Payroll", "amount": 3000, "category": "Income"})
    out.append({"date": (today - timedelta(days=10)).isoformat(), "description": "Rent", "amount": -2000, "category": "Housing"})
    for i in range(30):
        out.append({"date": (today - timedelta(days=i)).isoformat(), "description": "Food", "amount": -30 - (i % 3) * 5, "category": "Groceries"})
    return out


def test_cashflow_forecast():
    today = date(2026, 12, 11)
    f = fc.cashflow_forecast(txns(today), 10000, 90, today)
    assert len(f["daily"]) == 90 and f["upcoming"]
    assert {u["description"] for u in f["upcoming"]} >= {"Payroll", "Rent"}
    assert f["end_of_month"]["date"] == "2026-12-31"
    assert f["monthly_income"] > 5000 and f["monthly_spend"] > 3000
    assert all(p["low"] <= p["balance"] <= p["high"] for p in f["daily"])
    assert fc.cashflow_forecast(txns(today), 10000, 90, today) == f
    burning = fc.cashflow_forecast([{"date": today.isoformat(), "description": "x", "amount": -100, "category": "Dining"}], 3000, 30, today)
    assert burning["runway_months"] == pytest.approx(3000 / (100 * 30), rel=0.01)


def test_cashflow_empty_and_garbage():
    f = fc.cashflow_forecast([], 500, 30, date(2026, 1, 31))
    assert f["empty"] and len(f["daily"]) == 30 and f["runway_months"] is None
    f2 = fc.cashflow_forecast([{"bad": 1}], 500, 10, date(2026, 1, 1))
    assert f2["empty"]


def test_networth_forecast():
    hist = fc.demo_networth_history(100000, date(2026, 12, 11))
    f = fc.networth_forecast(hist, years=5, current=100000)
    assert len(f["projection"]) == 6 and all(monotone(p) for p in f["projection"])
    assert f["projection"][-1]["p50"] > 100000 and f["annual_volatility"] > 0
    assert fc.networth_forecast(hist, 5, 1000)["projection"][-1]["p50"] > f["projection"][-1]["p50"]
    assert fc.networth_forecast(hist, 5, current=100000) == f
    empty = fc.networth_forecast([], 3)
    assert empty["start_value"] == 0 and empty["projection"][-1]["p50"] == 0
    one = fc.networth_forecast([{"taken_at": "2026-12-01", "net_worth": 5000}], 2)
    assert one["basis"] == "prior" and one["projection"][-1]["p50"] > 5000


def test_portfolio_model_handles_empty():
    assert fc.portfolio_model([], {})["empty"]
    m = fc.portfolio_model(POS, {})
    assert 0 < m["sigma"] < m["assets"][0]["sigma"]
    assert m["returns"] == []


# ----- API

def test_api_portfolio(client):
    j = client.get("/api/forecast/portfolio?years=10&monthly_contribution=500&paths=200&inflation=0.025").json()
    assert j["years"] == 10 and len(j["fan"]) == 11 and j["real_dollars"]
    assert all(monotone(p) for p in j["fan"])
    assert j == client.get("/api/forecast/portfolio?years=10&monthly_contribution=500&paths=200&inflation=0.025").json()
    assert client.get("/api/forecast/portfolio?paths=5").status_code == 422
    assert client.get("/api/forecast/portfolio?method=nope").status_code == 422
    assert client.get("/api/forecast/portfolio?method=bootstrap&paths=100").json()["method"] in ("bootstrap", "gbm")


def test_api_goal(client):
    j = client.get("/api/forecast/goal?target=2000000&years=20&monthly=1000&paths=200").json()
    assert 0 <= j["probability"] <= 1 and j["required_monthly_for_desired"] >= 0
    assert client.get("/api/forecast/goal").status_code == 422
    assert client.get("/api/forecast/goal?target=-5&years=3").status_code == 422


def test_api_symbol(client):
    j = client.get("/api/forecast/symbol/nvda").json()
    assert j["symbol"] == "NVDA" and j["available"] and len(j["cones"]) == 3
    assert j["outlook"]["caveat"]
    assert client.get("/api/forecast/symbol/BTC").json()["asset_class"] == "crypto"
    assert client.get("/api/forecast/symbol/ZZZZ").json()["available"]


def test_api_scenarios_risk_cashflow_networth(client):
    s = client.get("/api/forecast/scenarios").json()
    assert s["portfolio_value"] > 0 and len(s["scenarios"]) == 5
    r = client.get("/api/forecast/risk").json()
    assert not r["empty"] and 0 <= r["diversification_score"] <= 100 and r["history_source"] == "demo"
    c = client.get("/api/forecast/cashflow?days=90").json()
    assert len(c["daily"]) == 90 and "end_of_month" in c
    n = client.get("/api/forecast/networth?years=3").json()
    assert len(n["projection"]) == 4 and n["start_value"] > 0
