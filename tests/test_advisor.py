import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"

from hub import advisor  # noqa: E402


def h(sym, value, gain=0.0, cls="etf", types=("brokerage",)):
    return {"symbol": sym, "name": sym, "value": value, "gain": gain, "gain_pct": gain / value * 100, "asset_class": cls,
            "accounts": ["Robinhood"], "account_types": list(types), "weight": 0, "quantity": 1, "cost_basis": value - gain}


def summary(*holdings, cash=0.0, accounts=None):
    return {"top_holdings": list(holdings), "cashflow": {"out": -2000.0},
            "accounts": accounts or [{"type": "brokerage", "cash": cash, "balance": 1, "institution": "Robinhood"},
                                     {"type": "retirement", "cash": 0, "balance": 1, "institution": "Robinhood"},
                                     {"type": "savings", "cash": 0, "balance": 12000, "institution": "Ally"}]}


def test_same_index_funds_let_one_go():
    a = advisor.analyze(summary(h("VOO", 9000), h("SPY", 3000)))
    verdict = {r["symbol"]: r["verdict"] for r in a["holdings"]}
    assert verdict == {"VOO": "keep", "SPY": "let_go"}
    assert a["overlaps"][0]["pct"] == 100
    assert a["moves"][0]["symbol"] == "SPY"


def test_hidden_concentration_counts_funds():
    a = advisor.analyze(summary(h("AAPL", 900, cls="equity"), h("QQQ", 9100)))
    aapl = next(r for r in a["exposure"]["lookthrough"] if r["symbol"] == "AAPL")
    assert 15 < aapl["pct"] < 17  # 9% direct + 8% of the QQQ slice
    assert any(m["kind"] == "trim" and m["symbol"] == "AAPL" for m in a["moves"])


def test_missing_international_is_a_gap():
    a = advisor.analyze(summary(h("VTI", 10000)))
    assert any(m["kind"] == "add" and m["symbol"] == "VXUS" for m in a["moves"])
    assert not any(m["kind"] == "add" and m["symbol"] == "VXUS" for m in advisor.analyze(summary(h("VT", 10000)))["moves"])


def test_high_fee_fund_and_harvest():
    a = advisor.analyze(summary(h("ARKK", 5000, gain=-900), h("VOO", 5000)))
    assert any(m["title"].startswith("Swap ARKK") for m in a["moves"])
    assert "loss" in next(m for m in a["moves"] if m["symbol"] == "ARKK")["tax"]


def test_roth_suggested_when_no_retirement_account():
    s = summary(h("VOO", 1000), accounts=[{"type": "brokerage", "cash": 0, "balance": 1000, "institution": "Robinhood"}])
    assert any(m["kind"] == "open" for m in advisor.analyze(s)["moves"])


def test_agent_context_has_no_dollars():
    import hub.advisor as adv
    s = summary(h("VOO", 9000), h("SPY", 3000))
    orig = adv.portfolio.summary
    adv.portfolio.summary = lambda: s
    try:
        assert "$" not in adv.context_for_agents()
    finally:
        adv.portfolio.summary = orig


def test_funds_are_never_single_stocks():
    # VOOG is in the table; an unknown ETF is recognised by its asset class or name, not run through the 10% stock rule
    a = advisor.analyze(summary(h("VOOG", 6000, cls="equity"), h("ZZZQ", 4000, cls="equity") | {"name": "Example Growth ETF"}))
    assert not any(m["kind"] == "trim" and m["symbol"] in ("VOOG", "ZZZQ") for m in a["moves"])
    assert not any(r["symbol"] in ("VOOG", "ZZZQ") for r in a["exposure"]["lookthrough"])
