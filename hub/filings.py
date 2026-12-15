"""10-K analysis: pull a company's annual statements from SEC EDGAR, compute the classic ratios and say
whether it looks like a buy-and-hold company.

Source: SEC XBRL "company facts" (free, no key). Every figure is what the company filed in its 10-Ks.
Ratios and the scorecard are rules, not a model, so each number can be checked against the filing.
"""
import json
import logging
import time
from datetime import date

import httpx

from . import config
from .market import quotes

log = logging.getLogger(__name__)

CACHE = config.DATA_DIR / "sec"
TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
FACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json"
# SEC asks every client to say who it is; set SEC_USER_AGENT to "Your Name you@example.com" if it refuses.
USER_AGENT = config.env("SEC_USER_AGENT", "Ferminal personal research app (local, non-commercial)")
YEARS = 5

# each line item: the us-gaap concepts companies use for it, first match wins per year
CONCEPTS = {
    "revenue": ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax",
                "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet", "SalesRevenueGoodsNet"],
    "cogs": ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"],
    "gross_profit": ["GrossProfit"],
    "operating_income": ["OperatingIncomeLoss"],
    "pretax_income": ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
                      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"],
    "income_tax": ["IncomeTaxExpenseBenefit"],
    "interest_expense": ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt"],
    "net_income": ["NetIncomeLoss", "ProfitLoss"],
    "eps": ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"],
    "shares": ["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"],
    "assets": ["Assets"],
    "current_assets": ["AssetsCurrent"],
    "current_liabilities": ["LiabilitiesCurrent"],
    "liabilities": ["Liabilities"],
    "equity": ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
    "cash": ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
    "short_investments": ["ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent"],
    "receivables": ["AccountsReceivableNetCurrent"],
    "inventory": ["InventoryNet"],
    "retained_earnings": ["RetainedEarningsAccumulatedDeficit"],
    "lt_debt": ["LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"],
    "lt_debt_noncurrent": ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligationsNoncurrent"],
    "lt_debt_current": ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent"],
    "short_debt": ["ShortTermBorrowings", "CommercialPaper"],
    "cfo": ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
    "dna": ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "Depreciation"],
    "dividends": ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"],
    "buybacks": ["PaymentsForRepurchaseOfCommonStock"],
}
FLOWS = {"revenue", "cogs", "gross_profit", "operating_income", "pretax_income", "income_tax", "interest_expense",
         "net_income", "eps", "shares", "cfo", "capex", "dna", "dividends", "buybacks"}
ANNUAL_FORMS = {"10-K", "10-K/A", "10-KT", "20-F", "40-F"}


class FilingError(Exception):
    pass


# ---------- fetching, cached on disk ----------
def _get_json(url: str, path, max_age: float):
    if path.exists() and time.time() - path.stat().st_mtime < max_age:
        return json.loads(path.read_text())
    if config.env("HUB_OFFLINE") == "1":
        raise FilingError("Ferminal is offline, so it can't reach SEC EDGAR")
    try:
        r = httpx.get(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"}, timeout=30, follow_redirects=True)
    except httpx.HTTPError as exc:
        if path.exists():
            return json.loads(path.read_text())  # an old copy beats nothing
        raise FilingError(f"SEC EDGAR didn't answer ({exc.__class__.__name__})") from exc
    if r.status_code == 404:
        return None
    if r.status_code != 200:
        if path.exists():
            return json.loads(path.read_text())
        hint = " Set SEC_USER_AGENT in .env to your name and email." if r.status_code == 403 else ""
        raise FilingError(f"SEC EDGAR answered {r.status_code}.{hint}")
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_text(r.text)
    return r.json()


def lookup(ticker: str) -> dict | None:
    """Ticker to {cik, ticker, title}; None when SEC has no filer by that ticker (funds, crypto, foreign)."""
    rows = _get_json(TICKERS_URL, CACHE / "company_tickers.json", 7 * 86400) or {}
    want = ticker.upper().replace(".", "-")
    for row in rows.values():
        if row["ticker"].upper() == want:
            return {"cik": int(row["cik_str"]), "ticker": row["ticker"].upper(), "title": row["title"]}
    return None


def company_facts(cik: int) -> dict:
    facts = _get_json(FACTS_URL.format(cik=cik), CACHE / f"CIK{cik:010d}.json", 86400)
    if not facts:
        raise FilingError("SEC has no XBRL financial data for this company")
    return facts


# ---------- annual statements ----------
def _days(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def _annual(entries: list, flow: bool) -> dict:
    """{period end: value} from a concept's 10-K facts; the latest filing wins when years are restated."""
    out = {}
    for e in entries:
        if e.get("form") not in ANNUAL_FORMS or e.get("val") is None:
            continue
        if flow and not (e.get("start") and 340 <= _days(e["start"], e["end"]) <= 390):
            continue  # quarters and odd stubs
        if not flow and e.get("start"):
            continue
        prev = out.get(e["end"])
        if prev is None or e.get("filed", "") >= prev[1]:
            out[e["end"]] = (e["val"], e.get("filed", ""), e.get("accn"))
    return out


def statements(facts: dict, years: int = YEARS) -> list[dict]:
    """One dict per fiscal year, newest first, with every line item that was found (None otherwise)."""
    gaap = facts.get("facts", {}).get("us-gaap", {})
    series = {}
    for item, names in CONCEPTS.items():
        found = []
        for n in names:
            units = gaap.get(n, {}).get("units", {})
            entries = units.get("USD/shares" if item == "eps" else "shares" if item == "shares" else "USD")
            if entries:
                found.append(_annual(entries, item in FLOWS))
        series[item] = found
    # fiscal years are the period ends that carry an annual revenue or net income figure
    ends = sorted({end for item in ("net_income", "revenue") for s in series[item] for end in s}, reverse=True)
    ends = [e for i, e in enumerate(ends) if not any(0 < _days(e, x) < 300 for x in ends[:i])][:years]
    rows = []
    for end in ends:
        row = {"end": end, "fy": int(end[:4]), "accn": None}
        for item, found in series.items():
            hit = next((s[end] for s in found if end in s), None)
            if hit is None and item not in FLOWS:  # balance sheets sometimes land a day or two off
                hit = next((v for s in found for k, v in s.items() if abs(_days(k, end)) <= 7), None)
            row[item] = hit[0] if hit else None
            if hit and item in ("net_income", "revenue") and not row["accn"]:
                row["accn"] = hit[2]
        _fill(row)
        rows.append(row)
    return rows


def _fill(r: dict) -> None:
    """Line items that can be derived when the company didn't tag them."""
    if r["gross_profit"] is None and r["revenue"] is not None and r["cogs"] is not None:
        r["gross_profit"] = r["revenue"] - r["cogs"]
    if r["liabilities"] is None and r["assets"] is not None and r["equity"] is not None:
        r["liabilities"] = r["assets"] - r["equity"]
    lt = r["lt_debt"]
    if lt is None and (r["lt_debt_noncurrent"] is not None or r["lt_debt_current"] is not None):
        lt = (r["lt_debt_noncurrent"] or 0) + (r["lt_debt_current"] or 0)
    r["debt"] = None if lt is None and r["short_debt"] is None else (lt or 0) + (r["short_debt"] or 0)
    r["fcf"] = r["cfo"] - (r["capex"] or 0) if r["cfo"] is not None else None
    r["ebitda"] = r["operating_income"] + r["dna"] if r["operating_income"] is not None and r["dna"] is not None else None


# ---------- ratios ----------
def _div(a, b):
    return a / b if a is not None and b not in (None, 0) else None


def _pct(a, b):
    v = _div(a, b)
    return round(v * 100, 1) if v is not None else None


def _r(v, n=2):
    return round(v, n) if v is not None else None


def _cagr(new, old, years):
    if new is None or old is None or old <= 0 or new <= 0 or years <= 0:
        return None
    return round(((new / old) ** (1 / years) - 1) * 100, 1)


def ratios(r: dict, prev: dict | None) -> dict:
    avg = lambda k: (r[k] + prev[k]) / 2 if prev and prev.get(k) is not None and r[k] is not None else r[k]  # noqa: E731
    tax_rate = _div(r["income_tax"], r["pretax_income"])
    tax_rate = min(max(tax_rate, 0), 0.35) if tax_rate is not None else 0.21
    invested = None
    if r["equity"] is not None:
        invested = r["equity"] + (r["debt"] or 0) - (r["cash"] or 0)
    quick = None
    if r["current_liabilities"]:
        quick = _r(((r["cash"] or 0) + (r["short_investments"] or 0) + (r["receivables"] or 0)) / r["current_liabilities"])
    return {
        "gross_margin": _pct(r["gross_profit"], r["revenue"]),
        "operating_margin": _pct(r["operating_income"], r["revenue"]),
        "net_margin": _pct(r["net_income"], r["revenue"]),
        "roe": _pct(r["net_income"], avg("equity")) if (avg("equity") or 0) > 0 else None,
        "roa": _pct(r["net_income"], avg("assets")),
        "roic": _pct(r["operating_income"] * (1 - tax_rate), invested) if r["operating_income"] is not None and (invested or 0) > 0 else None,
        "current_ratio": _r(_div(r["current_assets"], r["current_liabilities"])),
        "quick_ratio": quick,
        "debt_to_equity": _r(_div(r["debt"], r["equity"])) if (r["equity"] or 0) > 0 else None,
        "net_debt_to_ebitda": _r(_div((r["debt"] or 0) - (r["cash"] or 0) - (r["short_investments"] or 0), r["ebitda"])) if (r["ebitda"] or 0) > 0 else None,
        "interest_coverage": _r(_div(r["operating_income"], r["interest_expense"]), 1) if (r["interest_expense"] or 0) > 0 else None,
        "asset_turnover": _r(_div(r["revenue"], avg("assets"))),
        "fcf_margin": _pct(r["fcf"], r["revenue"]),
        "fcf_conversion": _pct(r["fcf"], r["net_income"]) if (r["net_income"] or 0) > 0 else None,
        "capex_to_revenue": _pct(r["capex"], r["revenue"]),
        "payout": _pct((r["dividends"] or 0) + (r["buybacks"] or 0), r["fcf"]) if (r["fcf"] or 0) > 0 else None,
    }


def piotroski(cur: dict, prev: dict | None) -> dict | None:
    """Piotroski F-score: nine pass/fail tests of profitability, balance sheet and efficiency, latest year vs the one before."""
    if not prev:
        return None
    roa = lambda r: _div(r["net_income"], r["assets"])  # noqa: E731
    lev = lambda r: _div(r["debt"] or 0, r["assets"])  # noqa: E731
    cr = lambda r: _div(r["current_assets"], r["current_liabilities"])  # noqa: E731
    gm = lambda r: _div(r["gross_profit"], r["revenue"])  # noqa: E731
    at = lambda r: _div(r["revenue"], r["assets"])  # noqa: E731
    gt = lambda a, b: None if a is None or b is None else a > b  # noqa: E731
    lt = lambda a, b: None if a is None or b is None else a < b  # noqa: E731
    tests = [
        ("Profitable", gt(cur["net_income"], 0)),
        ("Cash from operations positive", gt(cur["cfo"], 0)),
        ("Return on assets rising", gt(roa(cur), roa(prev))),
        ("Cash beats reported profit", gt(cur["cfo"], cur["net_income"])),
        ("Debt load falling", lt(lev(cur), lev(prev)) if lev(cur) != lev(prev) else True),
        ("Current ratio rising", gt(cr(cur), cr(prev))),
        ("No new shares issued", None if cur["shares"] is None or prev["shares"] is None else cur["shares"] <= prev["shares"] * 1.005),
        ("Gross margin rising", gt(gm(cur), gm(prev))),
        ("Asset turnover rising", gt(at(cur), at(prev))),
    ]
    known = [t for t in tests if t[1] is not None]
    return {"score": sum(1 for _, ok in known if ok), "out_of": len(known), "tests": [{"test": n, "pass": ok} for n, ok in tests]}


def altman(r: dict, market_cap: float | None) -> dict | None:
    """Altman Z-score (the original, for non-financial companies): odds of financial distress."""
    need = ("assets", "current_assets", "current_liabilities", "retained_earnings", "operating_income", "revenue", "liabilities")
    if market_cap is None or any(r[k] is None for k in need) or not r["assets"] or not r["liabilities"]:
        return None
    ta = r["assets"]
    z = (1.2 * (r["current_assets"] - r["current_liabilities"]) / ta + 1.4 * r["retained_earnings"] / ta
         + 3.3 * r["operating_income"] / ta + 0.6 * market_cap / r["liabilities"] + r["revenue"] / ta)
    return {"z": round(z, 2), "zone": "safe" if z > 2.99 else "grey" if z >= 1.81 else "distress"}


# ---------- the verdict ----------
def _grade(v, good, ok, higher=True):
    if v is None:
        return None
    if higher:
        return "good" if v >= good else "ok" if v >= ok else "bad"
    return "good" if v <= good else "ok" if v <= ok else "bad"


def _fmt(v, unit):
    if v is None:
        return "n/a"
    return f"{v:.1f}%" if unit == "%" else f"{v:.1f}x" if unit == "x" else f"{v:g}"


def scorecard(rows: list[dict], rat: list[dict], val: dict, f: dict | None, bank: bool = False) -> list[dict]:
    """Banks and insurers: cash flow swings with loans and deposits, so they are judged on book value and earnings instead."""
    cur, n = rat[0], len(rows) - 1
    first, last = rows[-1], rows[0]
    rev_cagr = _cagr(last["revenue"], first["revenue"], n)
    eps_cagr = _cagr(last["eps"], first["eps"], n)
    dil = _cagr(last["shares"], first["shares"], n)
    roic = cur["roic"] if cur["roic"] is not None else cur["roe"]
    margins = [x["operating_margin"] for x in rat if x["operating_margin"] is not None]
    avg_margin = sum(margins) / len(margins) if margins else None
    losses = sum(1 for r in rows if (r["net_income"] or 0) < 0)
    neg_fcf = sum(1 for r in rows if r["fcf"] is not None and r["fcf"] < 0)
    span = f"{n + 1} years" if n else "1 year"
    nd = cur["net_debt_to_ebitda"]
    checks = [
        ("Returns on capital", f"{'ROIC' if cur['roic'] is not None else 'ROE'} {_fmt(roic, '%')}", _grade(roic, 15, 8),
         "Earns well over its cost of capital, the mark of a moat." if (roic or 0) >= 15 else "Returns are about its cost of capital." if (roic or 0) >= 8 else "Returns sit below what the capital costs."),
        ("Steady profits", f"{losses} losing {'year' if losses == 1 else 'years'} of {n + 1}", "good" if losses == 0 else "ok" if losses == 1 else "bad",
         f"Profitable in every one of the last {span}." if losses == 0 else "Lost money in at least one recent year."),
        ("Margin trend", f"{_fmt(cur['operating_margin'], '%')} vs {_fmt(avg_margin, '%')} average",
         None if avg_margin is None or cur["operating_margin"] is None else "good" if cur["operating_margin"] >= avg_margin - 1 else "ok" if cur["operating_margin"] >= avg_margin * 0.8 else "bad",
         "Operating margin is holding up or widening." if cur["operating_margin"] is not None and avg_margin is not None and cur["operating_margin"] >= avg_margin - 1 else "Operating margin is shrinking against its own average."),
        ("Revenue growth", f"{_fmt(rev_cagr, '%')} a year", _grade(rev_cagr, 7, 2), f"Sales grew {_fmt(rev_cagr, '%')} a year over {span}."),
        ("Earnings growth", f"{_fmt(eps_cagr, '%')} a year", _grade(eps_cagr, 7, 2), f"Diluted EPS grew {_fmt(eps_cagr, '%')} a year over {span}."),
        ("Free cash flow", f"{_fmt(cur['fcf_conversion'], '%')} of profit", "bad" if neg_fcf > 1 else _grade(cur["fcf_conversion"], 80, 50),
         "Profit turns into real cash." if (cur["fcf_conversion"] or 0) >= 80 and neg_fcf <= 1 else "Less of the profit shows up as cash." if neg_fcf <= 1 else f"Burned cash in {neg_fcf} of the last {span}."),
        ("Debt", "more cash than debt" if nd is not None and nd < 0 else f"net debt {_fmt(nd, 'x')} EBITDA", _grade(cur["net_debt_to_ebitda"], 1, 3, higher=False),
         "Could pay off its debt from about a year of earnings or less." if nd is not None and nd <= 1 else "Debt is manageable." if nd is not None and nd <= 3 else "Debt is heavy for its earnings."),
        ("Interest cover", f"{_fmt(cur['interest_coverage'], 'x')}", _grade(cur["interest_coverage"], 10, 4),
         "Operating profit covers interest many times over." if (cur["interest_coverage"] or 0) >= 10 else "Interest takes a real bite out of profit."),
        ("Short-term cash", f"current ratio {_fmt(cur['current_ratio'], 'x')}", _grade(cur["current_ratio"], 1.2, 0.9),
         "Bills due this year are covered." if (cur["current_ratio"] or 0) >= 1.2 else "Bills due this year run close to what it has on hand."),
        ("Share count", f"{_fmt(dil, '%')} a year", _grade(dil, 0, 2, higher=False),
         "Buying back stock, so each share owns more." if dil is not None and dil < 0 else "Issuing shares, which dilutes owners." if (dil or 0) > 2 else "Share count is about flat."),
    ]
    if bank:
        bvps = [_div(r["equity"], r["shares"]) for r in (last, first)]
        bv = _cagr(bvps[0], bvps[1], n)
        checks = [c for c in checks if c[0] != "Free cash flow"]
        checks.append(("Book value growth", f"{_fmt(bv, '%')} a share a year", _grade(bv, 7, 3),
                       f"Book value per share grew {_fmt(bv, '%')} a year over {span}, how a lender compounds."))
    if f and not bank:
        checks.append(("Piotroski F-score", f"{f['score']} of {f['out_of']}", _grade(f["score"] / max(f["out_of"], 1) * 9, 7, 4),
                       "Fundamentals improved on most of the nine tests last year." if f["score"] / max(f["out_of"], 1) * 9 >= 7 else "Fundamentals were mixed last year." if f["score"] / max(f["out_of"], 1) * 9 >= 4 else "Fundamentals weakened last year."))
    if bank and val.get("earnings_yield") is not None:
        y = val["earnings_yield"]
        checks.append(("Price", f"earnings yield {_fmt(y, '%')}, {_fmt(val.get('pb'), 'x')} book", _grade(y, 8, 5),
                       "Cheap for what it earns." if y >= 8 else "Fairly priced for what it earns." if y >= 5 else "You pay a lot for each dollar it earns."))
    elif val.get("fcf_yield") is not None:
        y = val["fcf_yield"]
        checks.append(("Price", f"free cash flow yield {_fmt(y, '%')}", _grade(y, 5, 3),
                       "Cheap for the cash it makes." if y >= 5 else "Fairly priced for the cash it makes." if y >= 3 else "You pay a lot for each dollar of cash it makes."))
    return [{"check": c, "value": v, "grade": g, "why": w} for c, v, g, w in checks if g is not None]


def verdict(checks: list[dict]) -> dict:
    quality = [c for c in checks if c["check"] != "Price"]
    pts = sum({"good": 2, "ok": 1}.get(c["grade"], 0) for c in quality)
    q = round(pts / (2 * len(quality)) * 100) if quality else 0
    price = next((c for c in checks if c["check"] == "Price"), None)
    if q >= 75:
        call, label = "fits", "Fits buy and hold"
    elif q >= 50:
        call, label = "mixed", "Mixed"
    else:
        call, label = "avoid", "Doesn't fit buy and hold"
    strong = [c["check"].lower() for c in quality if c["grade"] == "good"][:3]
    weak = [c["check"].lower() for c in quality if c["grade"] == "bad"][:3]
    line = f"Quality {q} of 100."
    if strong:
        line += f" Strong on {', '.join(strong)}."
    if weak:
        line += f" Weak on {', '.join(weak)}."
    if price:
        if call == "fits" and price["grade"] == "bad":
            label, line = "Great company, rich price", line + " The business qualifies, but the price leaves little room; consider waiting or buying in slowly."
        elif price["grade"] == "good":
            line += " The price is reasonable for the cash it makes."
    return {"call": call, "label": label, "quality": q, "summary": line}


# ---------- the whole analysis ----------
def analyze(ticker: str) -> dict:
    ticker = ticker.strip().upper()[:12]
    co = lookup(ticker)
    if not co:
        raise FilingError(f"No SEC filer trades as {ticker}. Funds, ETFs and crypto don't file 10-Ks")
    facts = company_facts(co["cik"])
    rows = statements(facts)
    if not rows:
        raise FilingError(f"{co['title']} has no annual figures in its XBRL data")
    rat = [ratios(r, rows[i + 1] if i + 1 < len(rows) else None) for i, r in enumerate(rows)]
    val = valuation(ticker, facts, rows[0])
    bank = rows[0]["current_assets"] is None and rows[0]["current_liabilities"] is None
    f = None if bank else piotroski(rows[0], rows[1] if len(rows) > 1 else None)
    checks = scorecard(rows, rat, val, f, bank)
    latest = rows[0]
    return {
        "ticker": co["ticker"], "name": facts.get("entityName") or co["title"], "cik": co["cik"],
        "fiscal_year_end": latest["end"],
        "filing_url": f"https://www.sec.gov/Archives/edgar/data/{co['cik']}/{latest['accn'].replace('-', '')}/" if latest["accn"] else None,
        "filings_url": f"https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={co['cik']}&type=10-K",
        "years": [{**{k: r[k] for k in ("fy", "end", "revenue", "gross_profit", "operating_income", "net_income", "eps", "shares",
                                       "assets", "liabilities", "equity", "cash", "debt", "current_assets", "current_liabilities",
                                       "cfo", "capex", "fcf", "dividends", "buybacks")}, "ratios": x} for r, x in zip(rows, rat)],
        "growth": {"revenue_cagr": _cagr(rows[0]["revenue"], rows[-1]["revenue"], len(rows) - 1),
                   "eps_cagr": _cagr(rows[0]["eps"], rows[-1]["eps"], len(rows) - 1),
                   "years": len(rows) - 1},
        "valuation": val,
        "piotroski": f,
        "altman": altman(latest, val.get("market_cap")),
        "scorecard": checks,
        "verdict": verdict(checks),
        "financial_company": bank,
        "source": "SEC EDGAR XBRL company facts",
    }


def _shares_out(facts: dict) -> float | None:
    """Shares outstanding from the latest cover page, summing share classes (GOOGL, BRK)."""
    e = facts.get("facts", {}).get("dei", {}).get("EntityCommonStockSharesOutstanding", {}).get("units", {}).get("shares", [])
    if not e:
        return None
    filed = max(x.get("filed", "") for x in e)
    latest = [x for x in e if x.get("filed", "") == filed]
    end = max(x["end"] for x in latest)
    return sum(x["val"] for x in latest if x["end"] == end) or None


def valuation(ticker: str, facts: dict, r: dict) -> dict:
    """Price-based ratios from today's quote. Skipped when only the sample feed is available: a made-up price would mislead."""
    try:
        q = quotes.quotes((ticker,))[0]
    except Exception:
        log.exception("quote for %s failed", ticker)
        return {}
    if not q.get("price") or q.get("source") == "demo":
        return {}
    shares = _shares_out(facts) or r["shares"]
    cap = q["price"] * shares if shares else None
    ev = cap + (r["debt"] or 0) - (r["cash"] or 0) if cap else None
    return {
        "price": q["price"], "market_cap": cap,
        "pe": _r(_div(q["price"], r["eps"]), 1) if (r["eps"] or 0) > 0 else None,
        "pb": _r(_div(cap, r["equity"]), 1) if (r["equity"] or 0) > 0 else None,
        "ps": _r(_div(cap, r["revenue"]), 1),
        "ev_ebitda": _r(_div(ev, r["ebitda"]), 1) if (r["ebitda"] or 0) > 0 else None,
        "fcf_yield": _pct(r["fcf"], cap) if cap else None,
        "earnings_yield": _pct(r["net_income"], cap) if cap else None,
    }
