import os
import tempfile
from datetime import date, timedelta

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"

import pytest  # noqa: E402

from hub import filings  # noqa: E402

ENDS = ["2021-09-25", "2022-09-24", "2023-09-30", "2024-09-28", "2025-09-27"]


def flow(vals, unit="USD"):
    out = []
    for i, (end, v) in enumerate(zip(ENDS, vals)):
        start = str(date.fromisoformat(end) - timedelta(days=364))
        out.append({"start": start, "end": end, "val": v, "form": "10-K", "fp": "FY", "filed": f"{end[:4]}-11-01", "accn": f"0000-{i}"})
        out.append({"start": end[:8] + "01", "end": end, "val": v / 4, "form": "10-Q", "filed": f"{end[:4]}-11-01"})  # a quarter: ignored
    # a later 10-K restates the oldest year: the restatement wins
    out.append({**out[0], "val": vals[0] * 1.01, "filed": "2022-11-01"})
    return {"units": {unit: out}}


def inst(vals):
    return {"units": {"USD": [{"end": e, "val": v, "form": "10-K", "filed": f"{e[:4]}-11-01"} for e, v in zip(ENDS, vals)]}}


def facts(**over):
    g = {
        "RevenueFromContractWithCustomerExcludingAssessedTax": flow([100, 110, 121, 133, 146]),
        "CostOfRevenue": flow([60, 64, 69, 75, 81]),
        "OperatingIncomeLoss": flow([25, 28, 31, 35, 40]),
        "NetIncomeLoss": flow([20, 22, 25, 28, 32]),
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest": flow([25, 28, 31, 35, 40]),
        "IncomeTaxExpenseBenefit": flow([5, 6, 6, 7, 8]),
        "InterestExpense": flow([1, 1, 1, 1, 1]),
        "EarningsPerShareDiluted": flow([2.0, 2.25, 2.6, 2.95, 3.4], "USD/shares"),
        "WeightedAverageNumberOfDilutedSharesOutstanding": flow([10, 9.8, 9.6, 9.5, 9.4], "shares"),
        "Assets": inst([200, 210, 220, 230, 240]),
        "AssetsCurrent": inst([80, 85, 90, 95, 100]),
        "LiabilitiesCurrent": inst([50, 52, 54, 55, 56]),
        "Liabilities": inst([100, 105, 108, 110, 112]),
        "StockholdersEquity": inst([100, 105, 112, 120, 128]),
        "CashAndCashEquivalentsAtCarryingValue": inst([30, 32, 34, 36, 40]),
        "RetainedEarningsAccumulatedDeficit": inst([50, 60, 70, 80, 90]),
        "LongTermDebt": inst([40, 38, 36, 34, 30]),
        "NetCashProvidedByUsedInOperatingActivities": flow([28, 30, 33, 37, 42]),
        "PaymentsToAcquirePropertyPlantAndEquipment": flow([4, 4, 5, 5, 6]),
        "DepreciationDepletionAndAmortization": flow([5, 5, 6, 6, 7]),
        "PaymentsOfDividends": flow([5, 5, 6, 6, 7]),
        "PaymentsForRepurchaseOfCommonStock": flow([8, 9, 10, 11, 12]),
    }
    g.update(over)
    return {"entityName": "Example Corp", "facts": {"us-gaap": g, "dei": {"EntityCommonStockSharesOutstanding": {"units": {"shares": [
        {"end": "2025-10-15", "val": 9.3, "form": "10-K", "filed": "2025-11-01"}]}}}}}


def test_statements_pick_annual_values_newest_first():
    rows = filings.statements(facts())
    assert [r["fy"] for r in rows] == [2025, 2024, 2023, 2022, 2021]
    assert rows[0]["revenue"] == 146 and rows[0]["gross_profit"] == 65  # derived from revenue - cost
    assert rows[-1]["revenue"] == pytest.approx(101)  # restated figure wins
    assert rows[0]["fcf"] == 36 and rows[0]["debt"] == 30 and rows[0]["ebitda"] == 47


def test_ratios_and_scores():
    rows = filings.statements(facts())
    r = filings.ratios(rows[0], rows[1])
    assert r["gross_margin"] == pytest.approx(44.5, abs=0.1)
    assert r["operating_margin"] == pytest.approx(27.4, abs=0.1)
    assert r["current_ratio"] == pytest.approx(1.79, abs=0.01)
    assert r["roe"] == pytest.approx(32 / 124 * 100, abs=0.1)
    assert r["net_debt_to_ebitda"] < 0  # more cash than debt
    f = filings.piotroski(rows[0], rows[1])
    assert f["out_of"] == 9 and f["score"] >= 7
    z = filings.altman(rows[0], 500)
    assert z["zone"] == "safe"


def test_quality_company_fits_and_price_can_spoil_it(monkeypatch):
    monkeypatch.setattr(filings, "lookup", lambda t: {"cik": 1, "ticker": t, "title": "Example Corp"})
    monkeypatch.setattr(filings, "company_facts", lambda cik: facts())
    monkeypatch.setattr(filings.quotes, "quotes", lambda s: [{"symbol": s[0], "price": 50.0, "source": "yahoo"}])
    a = filings.analyze("exm")
    assert a["verdict"]["call"] == "fits"
    assert a["valuation"]["fcf_yield"] == pytest.approx(36 / 465 * 100, abs=0.1)
    assert a["verdict"]["label"] == "Fits buy and hold"
    monkeypatch.setattr(filings.quotes, "quotes", lambda s: [{"symbol": s[0], "price": 500.0, "source": "yahoo"}])
    assert filings.analyze("EXM")["verdict"]["label"] == "Great company, rich price"


def test_shrinking_debt_laden_company_does_not_fit(monkeypatch):
    bad = facts(
        RevenueFromContractWithCustomerExcludingAssessedTax=flow([146, 133, 121, 110, 100]),
        OperatingIncomeLoss=flow([20, 12, 6, 3, 2]),
        NetIncomeLoss=flow([10, 4, -2, -5, -8]),
        EarningsPerShareDiluted=flow([1.0, 0.4, -0.2, -0.5, -0.8], "USD/shares"),
        WeightedAverageNumberOfDilutedSharesOutstanding=flow([10, 11, 12, 13, 14], "shares"),
        LongTermDebt=inst([60, 80, 100, 120, 140]),
        NetCashProvidedByUsedInOperatingActivities=flow([12, 6, 1, -3, -6]),
        InterestExpense=flow([3, 4, 5, 6, 7]),
    )
    monkeypatch.setattr(filings, "lookup", lambda t: {"cik": 1, "ticker": t, "title": "Example Corp"})
    monkeypatch.setattr(filings, "company_facts", lambda cik: bad)
    monkeypatch.setattr(filings.quotes, "quotes", lambda s: [{"symbol": s[0], "price": 9.0, "source": "demo"}])
    a = filings.analyze("BAD")
    assert a["verdict"]["call"] == "avoid"
    assert a["valuation"] == {}  # never price off the sample feed
    assert not any(c["check"] == "Price" for c in a["scorecard"])


def test_funds_get_a_plain_answer(monkeypatch):
    monkeypatch.setattr(filings, "lookup", lambda t: None)
    with pytest.raises(filings.FilingError, match="don't file 10-Ks"):
        filings.analyze("VOO")


def test_banks_skip_cash_flow_and_piotroski(monkeypatch):
    g = facts()["facts"]["us-gaap"]
    for k in ("AssetsCurrent", "LiabilitiesCurrent"):
        g.pop(k)
    g["NetCashProvidedByUsedInOperatingActivities"] = flow([30, -40, 10, -90, -150])  # deposit swings
    bank = {"entityName": "Bank", "facts": {"us-gaap": g, "dei": facts()["facts"]["dei"]}}
    monkeypatch.setattr(filings, "lookup", lambda t: {"cik": 1, "ticker": t, "title": "Bank"})
    monkeypatch.setattr(filings, "company_facts", lambda cik: bank)
    monkeypatch.setattr(filings.quotes, "quotes", lambda s: [{"symbol": s[0], "price": 40.0, "source": "yahoo"}])
    a = filings.analyze("BNK")
    names = {c["check"] for c in a["scorecard"]}
    assert a["financial_company"] and a["piotroski"] is None
    assert "Free cash flow" not in names and "Book value growth" in names
    assert next(c for c in a["scorecard"] if c["check"] == "Price")["value"].startswith("earnings yield")
    assert a["verdict"]["call"] == "fits"
