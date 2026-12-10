import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_SECRETS_BACKEND"] = "file"
os.environ["ANTHROPIC_API_KEY"] = ""

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import config, forecast, portfolio  # noqa: E402
from hub.app import app  # noqa: E402

H = {"X-Hub": "1"}


@pytest.fixture(autouse=True)
def demo_mode(monkeypatch):
    monkeypatch.setattr(config, "MODE", "demo")
    monkeypatch.setattr(forecast, "parse_with_claude", lambda q: None)  # never call Claude from tests
    portfolio.refresh()
    yield
    portfolio.refresh()


@pytest.mark.parametrize("q, want", [
    ("what if I invested $1,000 in NVDA in 2018 and held it", {"symbols": ["NVDA"], "amount": 1000, "start": "2018-01-01"}),
    ("$500 a month in VOO for 30 years", {"symbols": ["VOO"], "monthly": 500, "years": 30, "amount": None}),
    ("$10k in apple vs microsoft for 10 years", {"symbols": ["AAPL", "MSFT"], "amount": 10000, "years": 10}),
    ("what if i bought bitcoin 5 years ago with 2k", {"symbols": ["BTC-USD"], "amount": 2000}),
    ("$200/mo into the s&p 500 until I retire", {"symbols": ["VOO"], "monthly": 200, "years": 40}),
    ("what if I put money in tesla", {"symbols": ["TSLA"]}),
])
def test_parse(q, want):
    got = forecast.parse(q)
    for k, v in want.items():
        assert got[k] == v, (k, got)


def test_simulation_is_ordered_and_stable():
    a = forecast.simulate(10_000, 100, 0.07, 0.16, years=30)
    b = forecast.simulate(10_000, 100, 0.07, 0.16, years=30)
    assert a == b  # fixed seed: numbers don't jump between refreshes
    for row in a["path"]:
        assert row["low"] <= row["mid"] <= row["high"]
    assert [h["year"] for h in a["horizons"]] == [1, 5, 10, 20, 30]
    assert a["path"][30]["contributed"] == 10_000 + 100 * 12 * 30
    # no volatility, no contributions: exactly compound growth
    flat = forecast.simulate(1000, 0, 0.05, 0.0, years=10)
    assert flat["path"][10]["mid"] == pytest.approx(1000 * 1.05 ** 10, abs=0.01)
    real = forecast.simulate(1000, 0, 0.05, 0.0, years=10, real=True)
    assert real["path"][10]["mid"] < flat["path"][10]["mid"]


def test_single_stock_hype_is_not_extrapolated():
    s = forecast.symbol_stats("NVDA")
    assert forecast.RETURN_BOUNDS[0] <= s["expected_return"] <= forecast.RETURN_BOUNDS[1]


def test_portfolio_forecast_endpoint():
    c = TestClient(app)
    r = c.get("/api/forecast?monthly=250")
    assert r.status_code == 200
    d = r.json()
    assert d["start"] == pytest.approx(portfolio.summary()["net_worth"], rel=1e-6)
    assert [h["year"] for h in d["horizons"]] == forecast.HORIZONS
    assert len(d["path"]) == 51
    assert 0 < d["expected_return"] < 0.15
    assert c.get("/api/forecast?monthly=-5").status_code == 400


def test_whatif_endpoint():
    c = TestClient(app)
    assert c.post("/api/forecast/whatif", json={"question": "hi"}).status_code == 403  # CSRF header required
    r = c.post("/api/forecast/whatif", json={"question": "$1,000 in AAPL in 2020 for 10 years"}, headers=H).json()
    assert r["ok"] and r["years"] == 10
    res = r["results"][0]
    assert res["symbol"] == "AAPL" and res["backtest"]["put_in"] == 1000
    assert len(res["path"]) == 11 and "AAPL" in r["answer"]
    miss = c.post("/api/forecast/whatif", json={"question": "hello there"}, headers=H).json()
    assert miss["ok"] is False
    assert c.post("/api/forecast/whatif", json={"question": "  "}, headers=H).status_code == 400
