import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"

import pytest  # noqa: E402

from hub import rebalance  # noqa: E402
from hub.agents import llm  # noqa: E402

PF = {"cash": 500, "positions": [
    {"ticker": "NVDA", "lots": [{"shares": 30, "cost_basis": 900, "acquired": "2023-01-05"},
                                {"shares": 10, "cost_basis": 2500, "acquired": "2026-11-30"}]},
    {"ticker": "VOO", "shares": 10, "cost_basis": 4000},
    {"ticker": "IVV", "shares": 4, "cost_basis": 3000},
]}


def plan(trades, checks, relax=False):
    return {"proposed_trades": trades, "checks": checks, "execution_sequencing": "",
            "one_paragraph_rationale": "Trim NVDA.",
            "constraint_relaxation_proposal": {"needed": relax, "infeasible_constraints": [], "why": "", "options": []}}


@pytest.fixture
def claude(monkeypatch):
    monkeypatch.setattr(llm, "has_credentials", lambda: True)
    replies = []
    monkeypatch.setattr(rebalance, "_ask", lambda *a, **k: replies.pop(0))
    return replies


def test_numbers_are_recomputed_and_checked(claude):
    claude.append(plan([{"ticker": "NVDA", "action": "SELL", "share_count": 20, "rationale": "too big"},
                        {"ticker": "VXUS", "action": "BUY", "share_count": 5, "rationale": "add intl"}],
                       [{"constraint": "NVDA under 50%", "metric": "weight:NVDA", "op": "<=", "limit": 50}]))
    r = rebalance.propose("keep NVDA under 50%", PF)
    assert r["status"] == "proposal"
    sell = r["proposed_trades"][0]
    px = r["portfolio_state"]["positions"][0]
    assert sell["notional_usd"] > 0 and sell["percent_of_portfolio_delta"] < 0
    c = r["constraint_compliance_check"][0]
    assert c["satisfied"] and c["buffer"] == pytest.approx(50 - c["post"], abs=1e-3)
    assert set(r["pre_post_metrics"]) == set(rebalance.METRICS) and set(r["factor_exposures"]) == set(rebalance.FACTORS)
    # highest-cost lot (the recent one) is sold first, then the old one
    lots = r["tax_impact_estimate"]["lots"]
    assert [l["term"] for l in lots] == ["short", "long"] and lots[0]["shares"] == 10
    assert r["execution_notes"]["order"][0].startswith("SELL")
    assert px["weight_pct"] > 0


def test_wash_sale_flag_for_same_index(claude):
    claude.append(plan([{"ticker": "IVV", "action": "SELL", "share_count": 4, "rationale": "harvest"},
                        {"ticker": "VOO", "action": "BUY", "share_count": 1, "rationale": "keep exposure"}], []))
    r = rebalance.propose("harvest losses", {**PF, "cash": 5000})
    assert r["tax_impact_estimate"]["total_taxable_gain"] < 0
    assert any("VOO" in f for f in r["tax_impact_estimate"]["wash_sale_risks"])


def test_bad_trades_become_a_relaxation_proposal(claude):
    bad = plan([{"ticker": "VOO", "action": "SELL", "share_count": 99, "rationale": "x"}],
               [{"constraint": "beta under 0.1", "metric": "beta", "op": "<=", "limit": 0.1}])
    claude += [bad, bad]  # first try and the retry both fail
    r = rebalance.propose("beta under 0.1 without selling", PF)
    assert r["status"] == "relaxation_needed" and r["proposed_trades"] == []
    assert r["closest_attempt"] and r["constraint_relaxation_proposal"]["needed"]


def test_needs_a_constraint():
    with pytest.raises(ValueError):
        rebalance.propose("  ")
