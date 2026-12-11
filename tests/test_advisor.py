import json
import os
import tempfile

os.environ["HUB_DB_PATH"] = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_MODE"] = "demo"
os.environ["HUB_SECRETS_BACKEND"] = "file"
os.environ["ANTHROPIC_API_KEY"] = ""

import pytest  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import advisor, advisor_api, advisor_store, config, portfolio  # noqa: E402
from hub.advisor import advise  # noqa: E402

REQUIRED = {"id", "category", "title", "why", "est_annual_gain", "est_low", "est_high", "assumptions", "effort_minutes",
            "risk", "time_to_cash", "steps", "caveat", "confidence", "priority", "rank"}


# ---------------------------------------------------------------- builders
def hold(sym, qty, price, cost, cls="equity", name=None):
    v = qty * price
    return {"symbol": sym, "name": name or sym, "quantity": qty, "price": price, "cost_basis": cost, "asset_class": cls,
            "value": v, "gain": v - cost}


def acct(aid, typ, balance=None, cash=0.0, holdings=(), name=None, inst="Test"):
    hs = list(holdings)
    bal = balance if balance is not None else cash + sum(h["value"] for h in hs)
    return {"id": aid, "institution": inst, "name": name or aid, "type": typ, "cash": cash, "balance": bal,
            "source": "demo", "holdings": hs}


def summ(accounts, inflow=0.0, outflow=0.0, cats=None, txns=()):
    assets = sum(a["balance"] for a in accounts if a["balance"] > 0)
    return {"accounts": accounts, "assets": assets, "liabilities": sum(a["balance"] for a in accounts if a["balance"] < 0),
            "net_worth": sum(a["balance"] for a in accounts),
            "cashflow": {"in": inflow, "out": -abs(outflow), "net": inflow - abs(outflow),
                         "categories": [{"name": k, "amount": v} for k, v in (cats or {}).items()]},
            "transactions": list(txns)}


def ids(res):
    return {p["id"] for p in res["plays"]}


def play(res, pid):
    return next(p for p in res["plays"] if p["id"] == pid)


def run(accounts, profile=None, **kw):
    return advise(summ(accounts, **kw), profile)


# ---------------------------------------------------------------- idle cash
def test_idle_checking_fires_and_math():
    r = run([acct("c", "checking", 20000)], {"monthly_expenses": 3000})
    p = play(r, "idle-cash-checking")
    assert p["est_annual_gain"] == pytest.approx(17000 * (0.04 - 0.001), abs=0.01)
    assert "$20,000" in p["why"]
    assert p["est_low"] <= p["est_annual_gain"] <= p["est_high"]


def test_idle_checking_not_when_small():
    assert "idle-cash-checking" not in ids(run([acct("c", "checking", 2500)], {"monthly_expenses": 3000}))


def test_idle_brokerage_cash_fires_and_not():
    big = acct("b", "brokerage", cash=15000, holdings=[hold("VOO", 10, 500, 4000, "etf")])
    assert "idle-cash-brokerage" in ids(run([big]))
    small = acct("b", "brokerage", cash=200, holdings=[hold("VOO", 10, 500, 4000, "etf")])
    assert "idle-cash-brokerage" not in ids(run([small]))


def test_low_apy_savings_needs_profile_apy():
    a = [acct("s", "savings", 10000)]
    assert "idle-cash-savings" not in ids(run(a))
    assert "idle-cash-savings" in ids(run(a, {"savings_apy": 1.5}))  # percent accepted


# ---------------------------------------------------------------- emergency fund
def test_emergency_gap_fires_and_clears():
    p = {"monthly_expenses": 3000}
    r = run([acct("c", "checking", 3000), acct("s", "savings", 3000)], p)
    e = play(r, "emergency-fund")
    assert "2.0 months" in e["why"] and "$12,000" in e["why"]
    assert "emergency-fund" not in ids(run([acct("s", "savings", 30000)], p))


def test_emergency_needs_expenses():
    assert "emergency-fund" not in ids(run([acct("s", "savings", 100)]))


# ---------------------------------------------------------------- debt / credit
def test_debt_payoff_credit_card():
    r = run([acct("cc", "credit", -5000, name="Visa")])
    d = play(r, "debt-payoff")
    assert d["est_annual_gain"] == pytest.approx(1100)
    assert d["risk"] == "low"
    assert "statement balance" in d["caveat"]


def test_no_debt_play_without_debt_or_with_cheap_debt():
    assert not any(i.startswith("debt-") for i in ids(run([acct("c", "checking", 1000)])))
    cheap = {"other_debts": [{"name": "Mortgage", "balance": 200000, "apr": 3.0}]}
    assert not any(i.startswith("debt-") for i in ids(run([acct("c", "checking", 1000)], cheap)))


def test_midrate_debt_is_hedged():
    r = run([acct("c", "checking", 1000)], {"other_debts": [{"name": "Student loan", "balance": 10000, "apr": 6.5}]})
    p = play(r, "debt-payoff")
    assert p["confidence"] < 0.7 and "close" in p["title"]


def test_utilization():
    cc = acct("cc", "credit", -5000)
    assert "credit-utilization" not in ids(run([cc]))  # no limit known
    r = run([cc], {"credit_limit": 10000})
    assert "50%" in play(r, "credit-utilization")["why"]
    assert "credit-utilization" not in ids(run([acct("cc", "credit", -500)], {"credit_limit": 10000}))


# ---------------------------------------------------------------- retirement / tax
def test_401k_match_gap():
    r = run([acct("c", "checking", 1000)], {"annual_income": 100000, "employer_match_pct": 4, "k401_contrib_pct": 2})
    assert play(r, "k401-match")["est_annual_gain"] == pytest.approx(2000)
    full = run([acct("c", "checking", 1000)], {"annual_income": 100000, "employer_match_pct": 4, "k401_contrib_pct": 4})
    assert "k401-match" not in ids(full)


def test_401k_match_unknown_generic_prompt():
    k = acct("k", "retirement", holdings=[hold("SWTSX", 100, 20, 1500, "etf")], name="401(k)")
    r = run([k], {"annual_income": 100000})
    assert play(r, "k401-match-check")["confidence"] <= 0.3
    assert "k401-match-check" not in ids(run([acct("c", "checking", 100)], {"annual_income": 100000}))


def test_ira_room_and_hsa():
    r = run([acct("c", "checking", 100)])
    assert "ira-room" in ids(r) and "hsa-room" not in ids(r)
    assert "ira-room" not in ids(run([acct("c", "checking", 100)], {"ira_contributed_ytd": 7500}))
    h = run([acct("c", "checking", 100)], {"hsa_eligible": True})
    assert play(h, "hsa-room")["est_annual_gain"] == pytest.approx(4400 * (0.24 + 0.0765))
    assert "hsa-room" not in ids(run([acct("c", "checking", 100)], {"hsa_eligible": True, "hsa_contributed_ytd": 4400}))


def test_ira_backdoor_hint_for_high_income():
    r = run([acct("c", "checking", 100)], {"annual_income": 250000})
    assert "backdoor" in play(r, "ira-room")["title"].lower()


def test_tax_loss_harvest_taxable_only():
    loser = hold("XYZ", 100, 50, 8000)
    r = run([acct("b", "brokerage", holdings=[loser])])
    t = play(r, "tax-loss-harvest")
    assert t["est_annual_gain"] == pytest.approx(3000 * 0.24)  # $3k ordinary deduction cap
    assert "wash" in " ".join(t["steps"]).lower()
    assert t["positions"][0]["symbol"] == "XYZ"
    ira = run([acct("i", "retirement", holdings=[loser], name="IRA")])
    assert "tax-loss-harvest" not in ids(ira)


def test_tax_loss_offsets_gains_and_ignores_dates():
    loser = hold("XYZ", 100, 50, 8000)  # $3,000 loss
    r = run([acct("b", "brokerage", holdings=[loser])], {"realized_gains_ytd": 5000})
    assert play(r, "tax-loss-harvest")["est_annual_gain"] == pytest.approx(3000 * 0.15)
    assert "not in the data" in play(r, "tax-loss-harvest")["caveat"]


def test_no_tlh_for_small_loss_or_gain():
    small = hold("A", 10, 99, 1000)  # -10
    gain = hold("B", 10, 200, 1000)
    assert "tax-loss-harvest" not in ids(run([acct("b", "brokerage", holdings=[small, gain])]))


def test_holding_period_awareness_only_with_gains():
    win = hold("W", 100, 200, 5000)
    r = run([acct("b", "brokerage", holdings=[win])])
    p = play(r, "gain-holding-period")
    assert "none are assumed" in p["why"]
    assert "gain-holding-period" not in ids(run([acct("b", "brokerage", holdings=[hold("W", 1, 101, 100)])]))


def test_asset_location():
    bonds = hold("BND", 200, 70, 14000, "bond")
    ira = acct("i", "retirement", holdings=[hold("VOO", 10, 500, 4000, "etf")], name="Roth IRA")
    r = run([acct("b", "brokerage", holdings=[bonds]), ira])
    assert "asset-location" in ids(r)
    assert "asset-location" not in ids(run([acct("b", "brokerage", holdings=[bonds])]))  # no shelter available
    in_ira = run([acct("b", "brokerage", holdings=[hold("VOO", 10, 500, 4000, "etf")]),
                  acct("i", "retirement", holdings=[hold("BND", 200, 70, 14000, "bond")], name="IRA")])
    assert "asset-location" not in ids(in_ira)


# ---------------------------------------------------------------- portfolio
def test_rebalance_drift():
    stocks_only = acct("b", "brokerage", holdings=[hold("VOO", 100, 500, 40000, "etf")])
    r = run([stocks_only], {"risk_tolerance": "moderate"})
    rb = play(r, "rebalance")
    assert {d["bucket"] for d in rb["drift"]} == {"stocks", "bonds", "crypto"}
    ok = acct("b", "brokerage", holdings=[hold("VOO", 75, 100, 5000, "etf"), hold("BND", 22, 100, 2000, "bond"), hold("BTC", 0.003, 100000, 200, "crypto")])
    assert "rebalance" not in ids(run([ok]))
    custom = run([stocks_only], {"target_mix": {"stocks": 100, "bonds": 0, "crypto": 0}})
    assert "rebalance" not in ids(custom)


def test_concentration():
    big = acct("b", "brokerage", holdings=[hold("NVDA", 100, 500, 10000), hold("VOO", 100, 100, 9000, "etf")])
    r = run([big])
    c = play(r, "concentration-NVDA")
    assert c["weight_pct"] == pytest.approx(83.3, abs=0.1)
    assert "concentration-VOO" not in ids(r)  # funds are not single-stock risk
    spread = acct("b", "brokerage", holdings=[hold(s, 10, 100, 900) for s in "ABCDEFGHIJK"])
    assert not any(i.startswith("concentration") for i in ids(run([spread])))
    assert "concentration-A" in ids(run([spread], {"concentration_pct": 5}))


def test_dividends_and_covered_calls():
    r = run([acct("b", "brokerage", holdings=[hold("PLTR", 150, 100, 5000)])])
    assert "covered-calls" in ids(r) and "dividend-income" in ids(r)
    assert play(r, "covered-calls")["risk"] == "med"
    few = run([acct("b", "brokerage", holdings=[hold("PLTR", 50, 100, 5000)])])
    assert "covered-calls" not in ids(few)
    assert "dividend-income" not in ids(run([acct("c", "checking", 5)]))


def test_fund_overlap_and_fees():
    dup = acct("b", "brokerage", holdings=[hold("VOO", 10, 500, 4000, "etf"), hold("SWPPX", 100, 16, 1000, "etf"), hold("SWTSX", 100, 18, 1000, "etf")])
    r = run([dup])
    assert "fund-overlap-s&p-500".replace("&", "and") in ids(r) or "fund-overlap-sandp-500" in ids(r)
    assert "fund-overlap-index-vs-total" in ids(r)
    single = run([acct("b", "brokerage", holdings=[hold("VOO", 10, 500, 4000, "etf")])])
    assert not any(i.startswith("fund-overlap") for i in ids(single))
    pricey = run([acct("b", "brokerage", holdings=[hold("ARKK", 100, 50, 5000, "etf")])])
    assert "fund-fees-ARKK" in ids(pricey)


# ---------------------------------------------------------------- spending
def _txn(d, desc, amt, cat="Subscriptions"):
    return {"date": d, "description": desc, "amount": amt, "category": cat, "account_id": "x"}


def test_subscription_audit():
    t = [_txn("2026-12-01", "Netflix", -15.49), _txn("2026-11-01", "Netflix", -15.49), _txn("2026-12-03", "Gym", -60, "Health"),
         _txn("2026-11-03", "Gym", -60, "Health"), _txn("2026-12-05", "Coffee", -4, "Dining")]
    r = run([acct("c", "checking", 5000)], txns=t, inflow=4000, outflow=2000)
    s = play(r, "subscription-audit")
    merchants = {x["merchant"] for x in s["subscriptions"]}
    assert merchants == {"Netflix", "Gym"}
    assert s["est_annual_gain"] == pytest.approx((15.49 + 60) * 12 * 0.3, abs=0.05)
    assert "subscription-audit" not in ids(run([acct("c", "checking", 5000)], txns=[_txn("2026-12-05", "Coffee", -4, "Dining")]))


def test_savings_rate_and_outliers():
    r = run([acct("c", "checking", 5000)], inflow=4000, outflow=3800, cats={"Dining": 1500, "Groceries": 500, "Housing": 1800})
    sr = play(r, "savings-rate")
    assert "5%" in sr["title"] and sr["est_annual_gain"] > 0
    assert "spending-outlier-dining" in ids(r)
    assert "spending-outlier-housing" not in ids(r)  # fixed costs never flagged
    good = run([acct("c", "checking", 5000)], inflow=4000, outflow=2000, cats={"Groceries": 800, "Dining": 200})
    assert "savings-rate" not in ids(good) and "spending-outlier-dining" not in ids(good)


def test_cash_back():
    r = run([acct("c", "checking", 5000)], inflow=5000, outflow=4000, cats={"Groceries": 1500, "Dining": 500, "Shopping": 2000})
    assert play(r, "cash-back")["est_annual_gain"] > 100
    assert "cash-back" not in ids(run([acct("c", "checking", 5000)]))
    assert "cash-back" not in ids(run([acct("c", "checking", 5000)], {"cashback_rate": 0.05}, inflow=5000, outflow=4000, cats={"Groceries": 1500}))


# ---------------------------------------------------------------- bonuses, side income, rates, employer
def test_bonus_flagged_for_verification_and_skippable():
    r = run([acct("c", "checking", 5000)])
    b = play(r, "signup-bonuses")
    assert b["needs_live_verification"] is True and "NEEDS LIVE VERIFICATION" in b["caveat"]
    assert "signup-bonuses" not in ids(run([acct("c", "checking", 5000)], {"skip_bonuses": True}))


def test_side_income_ranks_by_skills_and_hours():
    r = run([acct("c", "checking", 100)], {"skills": ["coding"], "side_hours_per_week": 10})
    sides = [p for p in r["plays"] if p["id"].startswith("side-")]
    assert len(sides) == 3
    assert sides[0]["id"] == "side-freelance-dev" or "side-freelance-dev" in {p["id"] for p in sides}
    dev = play(r, "side-freelance-dev")
    assert dev["est_annual_gain"] == pytest.approx(10 * 46 * 82.5 * 0.7)
    assert dev["est_low"] < dev["est_annual_gain"] < dev["est_high"]
    zero = run([acct("c", "checking", 100)], {"side_hours_per_week": 0})
    assert not any(i.startswith("side-") for i in ids(zero))
    more = run([acct("c", "checking", 100)], {"skills": ["coding"], "side_hours_per_week": 20})
    assert play(more, "side-freelance-dev")["est_annual_gain"] == pytest.approx(2 * dev["est_annual_gain"])


def test_rate_shopping():
    r = run([acct("c", "checking", 100)])
    ins = play(r, "rate-shop-insurance")
    assert ins["confidence"] < 0.5  # premium assumed
    assert "rate-shop-mortgage" not in ids(r)
    m = run([acct("c", "checking", 100)], {"mortgage_balance": 300000, "mortgage_rate": 7.5})
    assert play(m, "rate-shop-mortgage")["est_annual_gain"] == pytest.approx(300000 * (0.075 - 0.0625))
    low = run([acct("c", "checking", 100)], {"mortgage_balance": 300000, "mortgage_rate": 6.3})
    assert "rate-shop-mortgage" not in ids(low)
    cards = run([acct("cc", "credit", -4000)])
    assert "rate-shop-cards" in ids(cards)


def test_espp_and_rsu():
    p = {"has_espp": True, "annual_income": 100000, "espp_contrib_pct": 0, "has_rsu": True, "employer_stock_symbol": "acme"}
    r = run([acct("b", "brokerage", holdings=[hold("VOO", 10, 500, 4000, "etf")])], p)
    assert play(r, "espp")["est_annual_gain"] == pytest.approx(15000 * 0.15 / 0.85)
    assert "ACME" in play(r, "rsu-diversify")["why"]
    off = run([acct("c", "checking", 100)])
    assert "espp" not in ids(off) and "rsu-diversify" not in ids(off)


# ---------------------------------------------------------------- ranking
def test_ranking_order_and_priority_formula():
    r = run([acct("cc", "credit", -5000), acct("c", "checking", 30000), acct("s", "savings", 5000)], {"monthly_expenses": 3000})
    pr = [p["priority"] for p in r["plays"]]
    assert pr == sorted(pr, reverse=True)
    assert [p["rank"] for p in r["plays"]] == list(range(1, len(r["plays"]) + 1))
    d = play(r, "debt-payoff")
    expected = d["est_annual_gain"] * d["confidence"] * 1.0 / ((d["effort_minutes"] + 30) / 60)
    assert d["priority"] == pytest.approx(expected, abs=0.01)


def test_risk_lowers_priority_and_effort_lowers_priority():
    a = advisor._play("a", "x", "t", "w", 1000, 30, "low", "n", [], "c", 0.8, [])
    b = advisor._play("b", "x", "t", "w", 1000, 30, "high", "n", [], "c", 0.8, [])
    c = advisor._play("c", "x", "t", "w", 1000, 300, "low", "n", [], "c", 0.8, [])
    assert a["priority"] > b["priority"] and a["priority"] > c["priority"]


def test_every_play_has_complete_fields_and_is_json_safe():
    r = advise(summ([acct("cc", "credit", -5000), acct("c", "checking", 30000),
                     acct("b", "brokerage", cash=9000, holdings=[hold("NVDA", 100, 500, 90000), hold("VOO", 10, 500, 4000, "etf"), hold("SWPPX", 100, 16, 1000, "etf")])],
                    inflow=5000, outflow=4900, cats={"Dining": 1500}), {"skills": ["writing"], "hsa_eligible": True})
    json.dumps(r)
    for p in r["plays"]:
        assert REQUIRED <= set(p), p["id"]
        assert p["risk"] in ("low", "med", "high") and 0 <= p["confidence"] <= 1
        assert p["est_low"] <= p["est_annual_gain"] <= p["est_high"] and p["steps"] and p["assumptions"]
    assert len({p["id"] for p in r["plays"]}) == len(r["plays"])


# ---------------------------------------------------------------- empty portfolio
def test_empty_portfolio():
    for s in ({}, None, summ([])):
        r = advise(s, None)
        assert r["data_source"] == "none"
        assert r["wealth_score"]["score"] == 0 and r["wealth_score"]["no_data"] is True
        assert r["disclaimer"]
        # only data-independent plays can fire
        assert ids(r) <= {"signup-bonuses", "ira-room", "rate-shop-insurance"} | {i for i in ids(r) if i.startswith("side-")}
        assert r["plan"]["month"]
        assert r["waterfalls"]["1000"]["allocations"]


# ---------------------------------------------------------------- waterfall
def test_waterfall_order_and_caps():
    accts = [acct("c", "checking", 500), acct("cc", "credit", -3000)]
    p = {"monthly_expenses": 3000, "annual_income": 100000, "employer_match_pct": 4, "k401_contrib_pct": 2}
    w = advisor.waterfall_for(summ(accts), p, 10000)
    labels = [a["step"] for a in w["allocations"]]
    assert labels[:3] == ["starter-emergency-fund", "k401-match", "debt-test-cc"]
    assert w["allocations"][0]["amount"] == pytest.approx(2500)
    assert w["allocations"][1]["amount"] == pytest.approx(2000)
    assert sum(a["amount"] for a in w["allocations"]) + w["unallocated"] == pytest.approx(10000)
    assert w["disclaimer"] and w["expected_annual_value"] > 0


def test_waterfall_small_amount_stops_early():
    w = advisor.waterfall_for(summ([acct("cc", "credit", -3000)]), {}, 1000)
    assert len(w["allocations"]) == 1 and w["allocations"][0]["amount"] == 1000 and w["unallocated"] == 0


def test_waterfall_overflows_into_taxable():
    w = advisor.waterfall_for(summ([acct("c", "checking", 50000)]), {"monthly_expenses": 1000}, 100000)
    assert w["allocations"][-1]["step"] == "taxable" and w["unallocated"] == 0


# ---------------------------------------------------------------- score & plan
def test_score_ranges_and_levers():
    good = summ([acct("s", "savings", 60000), acct("b", "brokerage", holdings=[hold("VOO", 100, 500, 40000, "etf"), hold("BND", 100, 70, 7000, "bond"), hold("VXUS", 100, 60, 6000, "etf")])],
                inflow=6000, outflow=3000)
    bad = summ([acct("c", "checking", 200), acct("cc", "credit", -20000), acct("b", "brokerage", holdings=[hold("GME", 10, 20, 1000)])], inflow=3000, outflow=3500)
    g, b = advise(good, {"annual_income": 90000})["wealth_score"], advise(bad, {"annual_income": 40000})["wealth_score"]
    assert g["score"] > b["score"]
    for s in (g, b):
        assert 0 <= s["score"] <= 100 and set(s["sub_scores"]) == set(advisor.SCORE_WEIGHTS)
        assert all(0 <= v["score"] <= 100 for v in s["sub_scores"].values())
        assert len(s["levers"]) <= 3
        pts = [l["points_available"] for l in s["levers"]]
        assert pts == sorted(pts, reverse=True)
    assert abs(sum(advisor.SCORE_WEIGHTS.values()) - 1) < 1e-9
    assert b["levers"][0]["sub_score"] in {"debt", "safety", "savings"}


def test_monthly_plan_top5_and_diversity():
    r = run([acct("cc", "credit", -5000), acct("c", "checking", 30000)], {"monthly_expenses": 3000, "skills": ["coding", "writing", "design"], "side_hours_per_week": 10})
    plan = r["plan"]
    assert 1 <= len(plan["actions"]) <= 5
    cats = [play(r, a["play_id"])["category"] for a in plan["actions"]]
    assert all(cats.count(c) <= 2 for c in cats)
    assert plan["total_annual_impact"] == pytest.approx(sum(a["annual_impact"] for a in plan["actions"]), abs=0.05)
    assert all(a["monthly_impact"] == pytest.approx(a["annual_impact"] / 12, abs=0.01) for a in plan["actions"])
    assert advisor.monthly_plan(r["plays"], __import__("datetime").date(2026, 12, 11))["month"] == "2026-12"


# ---------------------------------------------------------------- profile
def test_normalize_profile_defaults_and_coercion():
    p = advisor.normalize_profile({"tax_bracket": 32, "card_apr": 24, "skills": "Coding, Writing", "risk_tolerance": "AGGRESSIVE", "bogus": 1})
    assert p["tax_bracket"] == 0.32 and p["card_apr"] == 0.24 and p["skills"] == ["coding", "writing"]
    assert p["risk_tolerance"] == "aggressive" and "bogus" not in p
    assert advisor.normalize_profile(None) == advisor.normalize_profile({})
    assert advisor.normalize_profile({"age": None})["age"] == 35


@pytest.mark.parametrize("bad", [{"risk_tolerance": "yolo"}, {"age": "abc"}, {"age": 500}, {"skills": 5}, {"target_mix": {"stocks": "x"}},
                                 {"target_mix": {"gold": 10}}, {"other_debts": "no"}, {"side_hours_per_week": -1}])
def test_normalize_profile_rejects_bad_values(bad):
    with pytest.raises(ValueError):
        advisor.normalize_profile(bad)


def test_assumptions_block_is_dated():
    assert advisor.RATES_AS_OF == "2026-12-11" and "hysa_apy" in advisor.ASSUMPTIONS
    r = advise(summ([acct("c", "checking", 100)]), None)
    assert r["rates_as_of"] == advisor.RATES_AS_OF and r["assumptions"]["hysa_apy"] == advisor.ASSUMPTIONS["hysa_apy"]
    assert "not financial" in r["disclaimer"].lower()


@pytest.fixture
def tmpdb(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", str(tmp_path / "adv.db"))
    return tmp_path


def test_store_roundtrip(tmpdb):
    assert advisor_store.load_profile() == {}
    advisor_store.save_profile({"age": 40})
    assert advisor_store.update_profile({"skills": ["coding"]}) == {"age": 40, "skills": ["coding"]}
    assert advisor_store.load_profile()["age"] == 40
    advisor_store.save_profile({"age": 41})
    assert advisor_store.load_profile() == {"age": 41}
    advisor_store.clear_profile()
    assert advisor_store.load_profile() == {}


# ---------------------------------------------------------------- demo end to end
@pytest.fixture
def demo(monkeypatch):
    monkeypatch.setattr(config, "MODE", "demo")
    portfolio.refresh()
    yield portfolio.summary()
    portfolio.refresh()


def test_demo_end_to_end(demo):
    r = advise(demo, None)
    assert r["data_source"] == "demo" and r["plays"]
    for p in r["plays"]:
        assert REQUIRED <= set(p)
    got = ids(r)
    assert {"idle-cash-brokerage", "fund-overlap-sandp-500", "covered-calls", "debt-payoff", "ira-room"} <= got
    assert 0 < r["wealth_score"]["score"] <= 100 and len(r["wealth_score"]["levers"]) == 3
    assert 1 <= len(r["plan"]["actions"]) <= 5
    w = r["waterfalls"]["10000"]
    assert sum(a["amount"] for a in w["allocations"]) + w["unallocated"] == pytest.approx(10000)
    assert r["inferred"]["monthly_expenses"] > 0
    json.dumps(r)


def test_demo_is_deterministic(demo):
    a, b = advise(demo, None), advise(demo, None)
    assert [p["id"] for p in a["plays"]] == [p["id"] for p in b["plays"]]


# ---------------------------------------------------------------- router
@pytest.fixture
def api(tmpdb, demo):
    app = FastAPI()
    app.include_router(advisor_api.router)
    return TestClient(app)


def test_api_plays(api):
    j = api.get("/api/advisor/plays").json()
    assert j["disclaimer"] and j["rates_as_of"] == "2026-12-11" and j["count"] == len(j["plays"]) > 5
    assert j["plays"][0]["priority"] >= j["plays"][-1]["priority"]
    cat = j["plays"][0]["category"]
    only = api.get(f"/api/advisor/plays?category={cat}").json()
    assert only["plays"] and all(p["category"] == cat for p in only["plays"])
    assert len(api.get("/api/advisor/plays?limit=3").json()["plays"]) == 3
    big = api.get("/api/advisor/plays?min_gain=1000000").json()
    assert big["plays"] == []
    assert api.get("/api/advisor/plays?limit=-1").status_code == 422


def test_api_score_plan_waterfall(api):
    s = api.get("/api/advisor/score").json()
    assert 0 <= s["score"] <= 100 and len(s["levers"]) <= 3 and s["disclaimer"]
    p = api.get("/api/advisor/plan").json()
    assert len(p["actions"]) <= 5 and p["month"] and p["disclaimer"]
    w = api.get("/api/advisor/waterfall?amount=10000").json()
    assert w["amount"] == 10000 and w["allocations"] and w["disclaimer"]
    assert api.get("/api/advisor/waterfall").json()["amount"] == 1000
    for bad in ("0", "-5", "abc"):
        assert api.get(f"/api/advisor/waterfall?amount={bad}").status_code == 422


def test_api_profile_roundtrip_changes_advice(api):
    j = api.get("/api/advisor/profile").json()
    assert j["profile"]["risk_tolerance"] == "moderate" and j["stored_keys"] == [] and "defaults" in j
    r = api.post("/api/advisor/profile", json={"skills": ["coding"], "side_hours_per_week": 12, "annual_income": 100000,
                                               "employer_match_pct": 5, "k401_contrib_pct": 1})
    assert r.status_code == 200 and r.json()["profile"]["skills"] == ["coding"]
    api.post("/api/advisor/profile", json={"age": 50})  # merge keeps earlier keys
    got = api.get("/api/advisor/profile").json()["profile"]
    assert got["age"] == 50 and got["skills"] == ["coding"]
    plays = {p["id"]: p for p in api.get("/api/advisor/plays").json()["plays"]}
    assert plays["k401-match"]["est_annual_gain"] == pytest.approx(4000)
    assert "side-freelance-dev" in plays
    put = api.put("/api/advisor/profile", json={"age": 29}).json()
    assert put["profile"]["age"] == 29 and put["profile"]["skills"] == [] and put["stored_keys"] == ["age"]


def test_api_profile_validation(api):
    assert api.post("/api/advisor/profile", json={"risk_tolerance": "yolo"}).status_code == 422
    assert api.put("/api/advisor/profile", json={"age": "x"}).status_code == 422
    assert api.post("/api/advisor/profile", json=[1, 2]).status_code == 422
    assert api.get("/api/advisor/profile").json()["stored_keys"] == []  # nothing persisted from bad requests


def test_api_empty_portfolio(tmpdb, monkeypatch):
    monkeypatch.setattr(advisor_api.portfolio, "summary", lambda: summ([]))
    app = FastAPI()
    app.include_router(advisor_api.router)
    c = TestClient(app)
    assert c.get("/api/advisor/score").json()["no_data"] is True
    assert c.get("/api/advisor/plays").status_code == 200
    assert c.get("/api/advisor/plan").status_code == 200


def test_router_importable_for_app_registration():
    from hub.advisor_api import router
    paths = {(m, r.path) for r in router.routes for m in r.methods}
    assert {("GET", "/api/advisor/plays"), ("GET", "/api/advisor/score"), ("GET", "/api/advisor/plan"),
            ("GET", "/api/advisor/waterfall"), ("GET", "/api/advisor/profile"), ("PUT", "/api/advisor/profile"),
            ("POST", "/api/advisor/profile")} <= paths
