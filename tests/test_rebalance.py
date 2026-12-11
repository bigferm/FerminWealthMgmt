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
from hub import rebalance  # noqa: E402
from hub.rebalance_api import router  # noqa: E402

TARGETS = {"equity": 40, "etf": 40, "crypto": 5, "cash": 15}


def test_targets_validation_and_roundtrip():
    with client(router) as c:
        assert c.get("/api/rebalance/targets").json()["targets"] == {"asset_class": {}, "symbol": {}}
        assert c.put("/api/rebalance/targets", json={"asset_class": {"equity": 50, "etf": 20}}).status_code == 422
        assert c.put("/api/rebalance/targets", json={"symbol": {"VOO": 80, "NVDA": 40}}).status_code == 422
        assert c.put("/api/rebalance/targets", json={"asset_class": {"equity": -1, "etf": 101}}).status_code == 422
        r = c.put("/api/rebalance/targets", json={"asset_class": TARGETS, "symbol": {"voo": 20}}).json()
        assert r["targets"]["symbol"] == {"VOO": 20.0} and r["educational_only"]
        assert c.put("/api/rebalance/targets", json={"symbol": {}}).json()["targets"]["symbol"] == {}


def test_drift_table():
    rebalance.set_targets(TARGETS, {"VOO": 5})
    d = rebalance.drift(band=5)
    assert d["has_targets"] and d["total_value"] > 0
    assert abs(sum(r["pct"] for r in d["classes"]) - 100) < 0.1
    for r in d["classes"]:
        assert abs(r["drift_pts"] - (r["pct"] - r["target_pct"])) < 0.02
        assert r["status"] == ("ok" if abs(r["drift_pts"]) <= 5 else ("over" if r["drift_pts"] > 0 else "under"))
    assert d["symbols"][0]["key"] == "VOO"
    assert "never executes trades" in d["disclaimer"]


def test_whatif_sell_with_tax_range():
    s = portfolio.summary()
    with client(router) as c:
        r = c.post("/api/rebalance/whatif", json={"type": "sell", "symbol": "NVDA", "dollars": 2000}).json()
    t = r["tax"]
    assert t["holding_period_known"] is False and t["est_tax_low"] <= t["est_tax_high"]
    assert t["taxable_gain"] > 0 and any("holding period unknown" in f for f in r["flags"])
    assert r["after"]["total"] == r["before"]["total"]  # proceeds stay as cash
    cash = lambda x: next(c["value"] for c in x["classes"] if c["key"] == "cash")
    assert abs(cash(r["after"]) - cash(r["before"]) - 2000) < 0.05
    assert r["educational_only"] and "never executes trades" in r["disclaimer"]
    assert r["assumptions"]["long_term_rate"] < r["assumptions"]["short_term_rate"]
    # shares form equals dollars form
    shares = 2000 / next(h["price"] for a in s["accounts"] for h in a["holdings"] if h["symbol"] == "NVDA")
    r2 = rebalance.what_if(None, {"type": "sell", "symbol": "NVDA", "shares": shares})
    assert abs(r2["tax"]["taxable_gain"] - t["taxable_gain"]) < 0.5


def test_whatif_sheltered_has_no_tax_and_errors():
    r = rebalance.what_if(None, {"type": "sell", "symbol": "SWTSX", "dollars": 1000})  # 401(k)
    assert r["tax"]["est_tax_high"] == 0 and "tax-sheltered" in r["tax"]["flags"][0]
    for bad in ({"type": "sell", "symbol": "ZZZZ", "dollars": 1}, {"type": "sell", "symbol": "NVDA"},
                {"type": "sell", "symbol": "NVDA", "dollars": 1, "shares": 1}, {"type": "sell", "symbol": "NVDA", "dollars": 1e9},
                {"type": "buy"}, {"type": "invest", "amount": 100}, {"type": "invest", "amount": -5, "symbol": "VOO"}):
        try:
            rebalance.what_if(None, bad)
        except ValueError:
            continue
        raise AssertionError(bad)


def test_whatif_invest_into_underweight_classes():
    rebalance.set_targets(TARGETS)
    r = rebalance.what_if(None, {"type": "invest", "amount": 10000})
    assert r["action"]["type"] in ("buy_underweight_classes", "hold_cash")
    assert abs(r["after"]["total"] - r["before"]["total"] - 10000) < 0.05
    assert r["drift"] and r["tax"] is None
    r2 = rebalance.what_if(None, {"type": "invest", "amount": 5000, "symbol": "VOO"})
    assert r2["action"]["type"] == "buy" and r2["action"]["shares"] > 0


def test_plan_returns_to_target():
    rebalance.set_targets(TARGETS)
    with client(router) as c:
        p = c.get("/api/rebalance/plan").json()
    assert p["class_trades"] and p["educational_only"]
    sells = sum(t["dollars"] for t in p["class_trades"] if t["action"] in ("sell", "reduce"))
    buys = sum(t["dollars"] for t in p["class_trades"] if t["action"] == "buy")
    assert abs(sells - buys) < 100  # self-funded, minus sub-$50 dust
    p2 = rebalance.plan(contribution=5000)
    assert p2["totals"]["buy_dollars"] > p2["totals"]["sell_dollars"]
    assert "message" in rebalance.plan(targets={"asset_class": {}, "symbol": {}})


def test_lots_and_harvest_candidates():
    with client(router) as c:
        l = c.get("/api/rebalance/lots").json()
    assert l["positions"] and all(p["holding_period"] == "unknown" for p in l["positions"])
    assert "harvest_candidates" in l and l["totals"]["taxable_positions"] > 0
    s = portfolio.summary()
    s = {**s, "accounts": [dict(a) for a in s["accounts"]]}
    brk = next(a for a in s["accounts"] if a["type"] == "brokerage")
    h = dict(brk["holdings"][0])
    h["cost_basis"] = h["value"] * 2
    brk["holdings"] = [h]
    res = rebalance.lots(s)
    assert [c["symbol"] for c in res["harvest_candidates"]] == [h["symbol"]]
    assert res["harvest"]["est_tax_saving"] > 0
