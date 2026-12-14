"""Rebalancing assistant: a constraint in plain words in, a checked trade proposal out.

Claude picks the trades and turns each stated constraint into a number Ferminal can check.
Ferminal then recomputes every figure itself (notional, weights, risk, sectors, factors, tax lots,
liquidity) and verifies each constraint, so a number in the proposal never rests on the model's
arithmetic. If the constraints can't all be met, the answer is a relaxation proposal, not a trade.
Read-only: it proposes, it never places an order.
"""
from __future__ import annotations

import json
import logging
import math
import random
from concurrent.futures import ThreadPoolExecutor
from datetime import date

from . import advisor, config, forecast, portfolio
from .market import quotes

log = logging.getLogger(__name__)

BENCHMARK = "SPY"
RISK_FREE = 0.035      # T-bill yield assumption, also what idle cash earns
DEFAULT_CORR = 0.6     # forecast.py's assumption, used when two names have no shared 90-day history
THIN_ADV = 10_000_000  # average daily dollar volume below this is flagged thinly traded
CANDIDATES = ["VTI", "VOO", "VXUS", "VEA", "VWO", "AVUV", "VB", "SCHD", "BND", "SGOV"]  # core funds Claude may buy

# Luke's brief, used as the system prompt word for word.
SPEC = """You are a portfolio rebalancing assistant at a wealth management firm with fiduciary responsibility. You will receive (1) the current portfolio state JSON with positions, weights, sector exposures, factor exposures, and risk metrics, (2) a market data JSON with current prices, betas, and 90-day correlations, and (3) the user's natural-language constraint or objective. Output a complete rebalancing proposal as JSON. proposed_trades: array of objects with ticker, action (BUY/SELL), share_count, notional_usd, percent_of_portfolio_delta, and one-sentence rationale per trade. pre_post_metrics: a comparison object with expected_return, volatility, sharpe_ratio, sortino_ratio, max_drawdown_estimate, tracking_error_vs_benchmark, beta, and concentration_risk (top 5 holding %) showing both pre and post values. sector_exposures_pre_post with deltas vs benchmark. factor_exposures: growth, value, momentum, quality, low-vol, size factor tilts before and after. tax_impact_estimate: realized gains/losses by lot if cost basis data is provided, and a flag for any wash-sale risks. constraint_compliance_check: explicit verification that every user-stated constraint is satisfied, with the buffer to each constraint. execution_notes: order sequencing recommendation, liquidity flags for any thinly-traded names, and recommended order type per trade. one_paragraph_rationale: the explanation you would send the client. If any user constraint is mathematically infeasible, return a constraint_relaxation_proposal instead of forcing a bad trade."""

METRICS = ["expected_return", "volatility", "sharpe_ratio", "sortino_ratio", "max_drawdown_estimate",
           "tracking_error_vs_benchmark", "beta", "concentration_risk"]
FACTORS = ["growth", "value", "momentum", "quality", "low_vol", "size"]

HOW = f"""
How Ferminal runs this: you choose the trades and state each constraint as a check; Ferminal recomputes every
number (notional, weights, metrics, sectors, factors, tax lots, liquidity, order types) from the market data and
verifies each check. So return only the fields in the schema.
- share_count: whole shares unless the position or the account is small enough that fractions make sense (up to 4 decimals). Never sell more than is held. Buys must be paid for by sells plus the cash on hand.
- Buy only tickers in the market data. Prefer the cheap broad funds there over new single stocks.
- checks: one or more per user-stated constraint, metric op limit. Units: percent (7.5 means 7.5%) for expected_return,
  volatility, max_drawdown_estimate, tracking_error_vs_benchmark, concentration_risk, weight:TICKER, sector:NAME, cash_pct,
  turnover_pct; plain numbers for sharpe_ratio, sortino_ratio, beta, factor:NAME (-1..1 vs the benchmark), shares_traded:TICKER,
  num_trades; dollars for realized_gain_usd and realized_loss_usd (losses as a positive number). Sector names as in the portfolio JSON.
  A constraint to leave a ticker alone is shares_traded:TICKER <= 0. Express "between" as two checks.
- If the constraints contradict each other or no set of trades can meet them, return no trades and fill
  constraint_relaxation_proposal (needed true): which constraints conflict, why in numbers, and the smallest relaxations that work.
- one_paragraph_rationale: plain words to the client, the finding first, real figures, no stock phrases, no em dashes.
Benchmark: {BENCHMARK}. Today: {{today}}."""

SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["proposed_trades", "checks", "constraint_relaxation_proposal", "execution_sequencing", "one_paragraph_rationale"],
    "properties": {
        "proposed_trades": {"type": "array", "items": {"type": "object", "additionalProperties": False,
                            "required": ["ticker", "action", "share_count", "rationale"],
                            "properties": {"ticker": {"type": "string"}, "action": {"type": "string", "enum": ["BUY", "SELL"]},
                                           "share_count": {"type": "number"}, "rationale": {"type": "string"}}}},
        "checks": {"type": "array", "items": {"type": "object", "additionalProperties": False,
                   "required": ["constraint", "metric", "op", "limit"],
                   "properties": {"constraint": {"type": "string"}, "metric": {"type": "string"},
                                  "op": {"type": "string", "enum": ["<=", ">="]}, "limit": {"type": "number"}}}},
        "constraint_relaxation_proposal": {"type": "object", "additionalProperties": False,
                                           "required": ["needed", "infeasible_constraints", "why", "options"],
                                           "properties": {"needed": {"type": "boolean"},
                                                          "infeasible_constraints": {"type": "array", "items": {"type": "string"}},
                                                          "why": {"type": "string"},
                                                          "options": {"type": "array", "items": {"type": "string"}}}},
        "execution_sequencing": {"type": "string"},
        "one_paragraph_rationale": {"type": "string"},
    },
}


# ---------- inputs ----------
def live_portfolio() -> dict:
    """Linked brokerage and retirement accounts as positions with lots (one average-cost lot per account)."""
    s = portfolio.summary()
    pos, cash = {}, 0.0
    for a in s["accounts"]:
        if a["type"] not in ("brokerage", "retirement", "crypto"):
            continue
        cash += max(0.0, a.get("cash") or 0.0)
        for h in a.get("holdings") or []:
            if h["quantity"] <= 0:
                continue
            p = pos.setdefault(h["symbol"], {"ticker": h["symbol"], "name": h["name"], "asset_class": h["asset_class"], "lots": []})
            p["lots"].append({"lot_id": f"{a['institution']} {a['type']}", "shares": h["quantity"], "cost_basis": h["cost_basis"],
                              "acquired": None, "account_type": a["type"]})
    return {"positions": list(pos.values()), "cash": round(cash, 2)}


def _closes(sym: str) -> list[tuple[str, float, float]]:
    return [(r["date"], float(r["close"]), float(r.get("volume") or 0)) for r in quotes.history(sym, "1y") if r.get("close")]


def market_data(tickers: list[str]) -> dict:
    """Price, beta, volatility, expected return, liquidity and 90-day correlations, from a year of daily closes."""
    tickers = list(dict.fromkeys([BENCHMARK, *tickers]))
    with ThreadPoolExecutor(8) as ex:
        hist = dict(zip(tickers, ex.map(_closes, tickers)))
        stats = dict(zip(tickers, ex.map(forecast.symbol_stats, tickers)))
    rets = {t: {b[0]: math.log(b[1] / a[1]) for a, b in zip(h, h[1:]) if a[1] > 0 and b[1] > 0} for t, h in hist.items()}
    bench = rets[BENCHMARK]
    sec = {}
    for t in tickers:
        h, r = hist[t], rets[t]
        days = sorted(r.keys() & bench.keys())
        vol = _std([r[d] for d in r]) * math.sqrt(252) if len(r) > 20 else stats[t]["volatility"]
        beta = _cov([r[d] for d in days], [bench[d] for d in days]) / (_std([bench[d] for d in days]) ** 2 or 1) if len(days) > 20 else 1.0
        mom = (h[-22][1] / h[0][1] - 1) * 100 if len(h) > 200 else 0.0
        sec[t] = {"price": h[-1][1] if h else quotes.quotes((t,))[0]["price"], "beta": round(beta, 3), "volatility": round(vol, 4),
                  "expected_return": round(stats[t]["expected_return"], 4), "momentum_12_1_pct": round(mom, 2),
                  "avg_daily_dollar_volume": round(sum(c * v for _, c, v in h[-30:]) / max(1, len(h[-30:])))}
    corr = {}
    for i, a in enumerate(tickers):
        for b in tickers[i + 1:]:
            days = sorted(rets[a].keys() & rets[b].keys())[-63:]  # about 90 calendar days of sessions
            if len(days) > 20:
                c = _cov([rets[a][d] for d in days], [rets[b][d] for d in days]) / ((_std([rets[a][d] for d in days]) * _std([rets[b][d] for d in days])) or 1)
                corr.setdefault(a, {})[b] = round(c, 3)
    return {"benchmark": BENCHMARK, "risk_free_rate": RISK_FREE, "securities": sec, "correlations_90d": corr}


def _std(x: list[float]) -> float:
    if len(x) < 2:
        return 0.0
    m = sum(x) / len(x)
    return math.sqrt(sum((v - m) ** 2 for v in x) / (len(x) - 1))


def _cov(x: list[float], y: list[float]) -> float:
    if len(x) < 2:
        return 0.0
    mx, my = sum(x) / len(x), sum(y) / len(y)
    return sum((a - mx) * (b - my) for a, b in zip(x, y)) / (len(x) - 1)


def _corr(mkt: dict, a: str, b: str) -> float:
    if a == b:
        return 1.0
    c = mkt["correlations_90d"]
    v = c.get(a, {}).get(b, c.get(b, {}).get(a))
    return DEFAULT_CORR if v is None else v


def _shares(pf: dict) -> dict[str, float]:
    return {p["ticker"]: sum(l["shares"] for l in p["lots"]) for p in pf["positions"]}


# ---------- what a set of holdings looks like ----------
def describe(shares: dict[str, float], cash: float, mkt: dict, pf: dict) -> dict:
    """Weights, risk metrics, sectors and factor tilts for shares + cash, all from the market data."""
    sec, rf = mkt["securities"], mkt.get("risk_free_rate", RISK_FREE)
    val = {t: n * sec[t]["price"] for t, n in shares.items() if n > 1e-9}
    total = sum(val.values()) + cash
    w = {t: v / total for t, v in val.items()}
    names = list(w)
    er = sum(w[t] * sec[t]["expected_return"] for t in names) + cash / total * rf
    cov = lambda a, b: _corr(mkt, a, b) * sec[a]["volatility"] * sec[b]["volatility"]
    var = sum(w[a] * w[b] * cov(a, b) for a in names for b in names)
    vol = math.sqrt(max(var, 0))
    b = mkt["benchmark"]
    te = math.sqrt(max(0.0, var - 2 * sum(w[t] * cov(t, b) for t in names) + sec[b]["volatility"] ** 2))
    top5 = sum(sorted(w.values(), reverse=True)[:5]) * 100
    metrics = {"expected_return": er * 100, "volatility": vol * 100, "sharpe_ratio": (er - rf) / vol if vol else None,
               "sortino_ratio": _sortino(er - rf, vol), "max_drawdown_estimate": _mdd(er, vol) * 100,
               "tracking_error_vs_benchmark": te * 100, "beta": sum(w[t] * sec[t]["beta"] for t in names), "concentration_risk": top5}
    meta = {p["ticker"]: p for p in pf["positions"]}
    rows = [{"symbol": t, "name": meta.get(t, {}).get("name", t), "value": val[t], "gain": 0,
             "asset_class": meta.get(t, {}).get("asset_class", "etf" if t in advisor.FUNDS else "equity"),
             "accounts": ["x"], "account_types": ["brokerage"]} for t in names]
    look = advisor.analyze({"top_holdings": rows, "cashflow": {"out": 0}, "accounts": [{"type": "brokerage", "cash": cash, "balance": cash}]})
    sectors = {x["name"]: x["pct"] for x in (look["exposure"]["sectors"] if look.get("ready") else [])}
    return {"total": total, "weights": {t: w[t] * 100 for t in names}, "cash_pct": cash / total * 100,
            "metrics": {k: (round(v, 3) if v is not None else None) for k, v in metrics.items()},
            "sectors": sectors, "factors": _factors(w, sec, b, rows)}


def _sortino(excess: float, vol: float) -> float | None:
    """Excess return over downside deviation below the risk-free rate, for normally distributed yearly returns."""
    if vol <= 0:
        return None
    z = excess / vol
    phi, Phi = math.exp(-z * z / 2) / math.sqrt(2 * math.pi), 0.5 * (1 + math.erf(-z / math.sqrt(2)))
    dd = math.sqrt(max(1e-12, (excess ** 2 + vol ** 2) * Phi - excess * vol * phi))
    return excess / dd


def _mdd(er: float, vol: float, paths: int = 400) -> float:
    """Median worst peak-to-trough fall over the next year, simulated with a fixed seed so pre and post compare fairly."""
    if vol <= 0:
        return 0.0
    rng, mu, sd, worst = random.Random(7), (er - vol * vol / 2) / 252, vol / math.sqrt(252), []
    for _ in range(paths):
        x = peak = dd = 0.0
        for _ in range(252):
            x += mu + sd * rng.gauss(0, 1)
            peak = max(peak, x)
            dd = max(dd, peak - x)
        worst.append(1 - math.exp(-dd))
    return sorted(worst)[paths // 2]


# fund family -> (growth-minus-value, quality) tilt against the S&P 500; approximate, from fund style
STYLE = {"us_growth": (1, .2), "nasdaq100": (1, .3), "tech": (1, .3), "semis": (1, .1), "innovation": (1, -.6), "us_value": (-1, .1),
         "dividend": (-.8, .5), "high_div": (-.5, .6), "financials": (-.6, 0), "energy": (-.8, -.1), "health": (0, .3)}
GROWTH_SECTORS = {"Technology": .6, "Communication": .6, "Consumer cyclical": .6, "Financials": -.6, "Energy": -.6,
                  "Utilities": -.6, "Consumer staples": -.6, "Real estate": -.6}


def _factors(w: dict, sec: dict, bench: str, rows: list) -> dict:
    inv = sum(w.values()) or 1
    out = dict.fromkeys(FACTORS, 0.0)
    bvol, bmom = sec[bench]["volatility"] or 1, sec[bench]["momentum_12_1_pct"]
    for r in rows:
        t, x = r["symbol"], w[r["symbol"]] / inv
        fam = advisor._family(r)
        gv, q = STYLE.get(fam, (0, 0)) if fam else (GROWTH_SECTORS.get(advisor.SECTOR.get(t), 0), 0)
        size = (advisor.FAMILIES[fam].get("size", {}).get("small", 0) / 100) if fam else 0
        mom = max(-1, min(1, (sec[t].get("momentum_12_1_pct", 0) - bmom) / 20))
        lv = 1.0 if fam in ("bonds", "tbills") else max(-1, min(1, (bvol - sec[t]["volatility"]) / bvol))
        for k, v in zip(FACTORS, (gv, -gv, mom, q, lv, size)):
            out[k] += x * v
    return {k: round(v, 3) for k, v in out.items()}


# ---------- tax lots ----------
def _tax(trades: list, pf: dict, mkt: dict) -> dict:
    """Sells draw from tax-free lots first, then the highest cost (smallest gain). Lots without a date are 'unknown' term."""
    lots = {p["ticker"]: p["lots"] for p in pf["positions"]}
    buys = {t["ticker"] for t in trades if t["action"] == "BUY"}
    fam = lambda s: advisor.FUNDS.get(s, (s,))[0]
    out, flags = [], []
    st = lt = unknown = 0.0
    today = date.today()
    for t in trades:
        if t["action"] != "SELL":
            continue
        price, left = mkt["securities"][t["ticker"]]["price"], t["share_count"]
        order = sorted(lots.get(t["ticker"], []), key=lambda l: (l.get("account_type") != "retirement", -(l["cost_basis"] / l["shares"] if l["shares"] else 0)))
        for l in order:
            if left <= 1e-9:
                break
            n = min(left, l["shares"])
            left -= n
            per = l["cost_basis"] / l["shares"] if l["shares"] else 0
            gain = n * (price - per)
            taxable = l.get("account_type") != "retirement"
            age = (today - date.fromisoformat(l["acquired"][:10])).days if l.get("acquired") else None
            term = "unknown" if age is None else "long" if age > 365 else "short"
            if taxable:
                if term == "short":
                    st += gain
                elif term == "long":
                    lt += gain
                else:
                    unknown += gain
            out.append({"ticker": t["ticker"], "lot_id": l.get("lot_id"), "shares": round(n, 4), "cost_per_share": round(per, 2),
                        "proceeds": round(n * price, 2), "realized_gain": round(gain, 2), "term": term, "taxable": taxable})
            if gain < 0 and taxable:
                twin = next((b for b in buys if b == t["ticker"] or (fam(b) == fam(t["ticker"]) and b in advisor.FUNDS)), None)
                recent = age is not None and age <= 30
                if twin or recent:
                    flags.append(f"Selling {t['ticker']} ({l.get('lot_id')}) at a {abs(gain):,.0f} dollar loss "
                                 + (f"while buying {twin}, which tracks the same index" if twin and twin != t["ticker"] else
                                    f"while buying {t['ticker']} back" if twin else "within 30 days of buying it")
                                 + ": the wash-sale rule would disallow the loss.")
    taxable_sells = [x for x in out if x["taxable"] and x["realized_gain"] < 0]
    notes = ["Lots are one average-cost lot per account; Ferminal doesn't get purchase dates or per-lot costs from the brokers yet."] if any(x["term"] == "unknown" for x in out) else []
    if taxable_sells:
        notes.append("Don't buy the sold-at-a-loss funds, or one tracking the same index, for 31 days, in any account including an IRA.")
    return {"lots": out, "short_term_gain": round(st, 2), "long_term_gain": round(lt, 2), "unknown_term_gain": round(unknown, 2),
            "total_taxable_gain": round(st + lt + unknown, 2), "wash_sale_risks": flags, "notes": notes}


# ---------- the proposal ----------
def _apply(trades: list, pf: dict, mkt: dict) -> tuple[dict, float, list[str]]:
    shares, cash, errors = _shares(pf), pf["cash"], []
    for t in trades:
        sym, n = t["ticker"], t["share_count"]
        if sym not in mkt["securities"]:
            errors.append(f"No market data for {sym}.")
            continue
        if n <= 0:
            errors.append(f"{sym}: share count must be positive.")
            continue
        px = mkt["securities"][sym]["price"]
        if t["action"] == "SELL":
            if n > shares.get(sym, 0) + 1e-6:
                errors.append(f"Sells {n:g} {sym} but only {shares.get(sym, 0):g} are held.")
            shares[sym] = shares.get(sym, 0) - n
            cash += n * px
        else:
            shares[sym] = shares.get(sym, 0) + n
            cash -= n * px
    if cash < -0.5:
        errors.append(f"The buys cost {-cash:,.2f} dollars more than the sells and cash on hand provide.")
    return shares, cash, errors


def _value(metric: str, d: dict, trades: list, tax: dict, total: float) -> float | None:
    kind, _, arg = metric.partition(":")
    if metric in d["metrics"]:
        return d["metrics"][metric]
    if kind == "weight":
        return d["weights"].get(arg.upper(), 0.0)
    if kind == "sector":
        return next((v for k, v in d["sectors"].items() if k.lower() == arg.lower()), 0.0)
    if kind == "factor":
        return d["factors"].get(arg.lower().replace("-", "_"))
    return {"cash_pct": d["cash_pct"],
            "turnover_pct": sum(t["share_count"] * t.get("_px", 0) for t in trades) / 2 / total * 100,
            "realized_gain_usd": max(0.0, tax["total_taxable_gain"]), "realized_loss_usd": max(0.0, -tax["total_taxable_gain"]),
            "num_trades": len(trades), "shares_traded": sum(t["share_count"] for t in trades if t["ticker"] == arg.upper())}.get(kind)


def _ask(constraint: str, pf_json: dict, mkt: dict, feedback: list | None = None) -> dict:
    import anthropic
    client = anthropic.Anthropic(api_key=config.ANTHROPIC_API_KEY or None, timeout=300.0)
    msgs = [{"role": "user", "content": f"Portfolio state:\n{json.dumps(pf_json)}\n\nMarket data:\n{json.dumps(mkt)}\n\nConstraint or objective:\n{constraint}"}]
    for prev, result in feedback or []:
        msgs += [{"role": "assistant", "content": json.dumps(prev)},
                 {"role": "user", "content": f"Ferminal recomputed that proposal:\n{json.dumps(result)}\nFix every failed check and error, or return a constraint_relaxation_proposal if they can't all be met."}]
    resp = client.messages.create(model=config.AGENT_MODEL, max_tokens=16000, system=SPEC + HOW.replace("{today}", date.today().isoformat()),
                                  messages=msgs, output_config={"effort": config.AGENT_EFFORT, "format": {"type": "json_schema", "schema": SCHEMA}})
    if resp.stop_reason == "refusal":
        raise RuntimeError("Claude declined this rebalancing request.")
    return json.loads(next(b.text for b in resp.content if b.type == "text"))


def evaluate(plan: dict, pf: dict, mkt: dict) -> dict:
    """Recompute everything about Claude's plan from the inputs and check each constraint."""
    sec = mkt["securities"]
    trades = [{**t, "ticker": t["ticker"].upper(), "share_count": round(abs(t["share_count"]), 4)} for t in plan["proposed_trades"]]
    shares, cash, errors = _apply(trades, pf, mkt)
    pre = describe(_shares(pf), pf["cash"], mkt, pf)
    post = describe({k: max(0.0, v) for k, v in shares.items()}, max(0.0, cash), mkt, pf)
    out_trades = []
    for t in (t for t in trades if t["ticker"] in sec):
        t["_px"] = sec[t["ticker"]]["price"]
        notional = t["share_count"] * t["_px"]
        adv = sec[t["ticker"]]["avg_daily_dollar_volume"]
        thin = adv < THIN_ADV or notional > 0.01 * adv
        mf = len(t["ticker"]) == 5 and t["ticker"].endswith("X")
        out_trades.append({"ticker": t["ticker"], "action": t["action"], "share_count": t["share_count"], "notional_usd": round(notional, 2),
                           "percent_of_portfolio_delta": round((notional if t["action"] == "BUY" else -notional) / pre["total"] * 100, 2),
                           "rationale": t["rationale"],
                           "order_type": "Mutual fund order, fills at the closing price" if mf else
                                         "Limit order, split across days if it doesn't fill" if thin else
                                         "Limit at the current bid (sell) or ask (buy), during regular hours",
                           "_thin": thin, "_adv": adv})
    tax = _tax(out_trades, pf, mkt)
    checks = []
    for c in plan["checks"]:
        b = _value(c["metric"], pre, [], {"total_taxable_gain": 0}, pre["total"])
        a = _value(c["metric"], post, trades, tax, pre["total"])
        ok = a is not None and (a <= c["limit"] + 1e-9 if c["op"] == "<=" else a >= c["limit"] - 1e-9)
        checks.append({**c, "pre": _r(b), "post": _r(a), "satisfied": ok,
                       "buffer": _r(None if a is None else (c["limit"] - a if c["op"] == "<=" else a - c["limit"]))})
    bench = advisor.SP500_SECTORS
    sectors = [{"sector": k, "pre": round(pre["sectors"].get(k, 0), 1), "post": round(post["sectors"].get(k, 0), 1), "benchmark": bench.get(k, 0),
                "pre_vs_benchmark": round(pre["sectors"].get(k, 0) - bench.get(k, 0), 1), "post_vs_benchmark": round(post["sectors"].get(k, 0) - bench.get(k, 0), 1)}
               for k in sorted(set(pre["sectors"]) | set(post["sectors"]) | set(bench), key=lambda k: -post["sectors"].get(k, 0))]
    sells_first = sorted(out_trades, key=lambda t: (t["action"] != "SELL", -t["notional_usd"]))
    return {
        "proposed_trades": [{k: v for k, v in t.items() if not k.startswith("_")} for t in out_trades],
        "pre_post_metrics": {k: {"pre": pre["metrics"][k], "post": post["metrics"][k]} for k in METRICS},
        "sector_exposures_pre_post": sectors,
        "factor_exposures": {k: {"pre": pre["factors"][k], "post": post["factors"][k]} for k in FACTORS},
        "tax_impact_estimate": tax,
        "constraint_compliance_check": checks,
        "execution_notes": {
            "sequencing": plan.get("execution_sequencing") or "Sell first so the cash is there, then buy.",
            "order": [f"{t['action']} {t['share_count']:g} {t['ticker']}" for t in sells_first],
            "liquidity_flags": [f"{t['ticker']}: average {t['_adv']:,.0f} dollars traded a day; this order is {t['notional_usd'] / (t['_adv'] or 1) * 100:.2f}% of that"
                                for t in out_trades if t["_thin"]],
            "order_types": [{"ticker": t["ticker"], "order_type": t["order_type"]} for t in out_trades],
        },
        "errors": errors,
        "cash": {"pre": round(pf["cash"], 2), "post": round(cash, 2)},
    }


def _r(v):
    return None if v is None else round(v, 3)


def _portfolio_json(pf: dict, mkt: dict) -> dict:
    d = describe(_shares(pf), pf["cash"], mkt, pf)
    return {"total_value": round(d["total"], 2), "cash": pf["cash"],
            "positions": [{**p, "shares": round(sum(l["shares"] for l in p["lots"]), 4),
                           "weight_pct": round(d["weights"].get(p["ticker"], 0), 2)} for p in pf["positions"]],
            "sector_exposures": d["sectors"], "factor_exposures": d["factors"], "risk_metrics": d["metrics"]}


def normalize(pf: dict) -> dict:
    """Accept a supplied portfolio: positions with ticker and shares (or lots), optional cost_basis, acquired, account_type."""
    out = []
    for p in pf.get("positions", []):
        t = str(p.get("ticker") or p.get("symbol") or "").upper().strip()
        if not t:
            continue
        lots = p.get("lots") or [{"shares": p.get("shares", 0), "cost_basis": p.get("cost_basis", 0), "acquired": p.get("acquired")}]
        out.append({"ticker": t, "name": p.get("name", t), "asset_class": p.get("asset_class", "etf" if t in advisor.FUNDS else "equity"),
                    "lots": [{"lot_id": l.get("lot_id") or f"{t} lot {i + 1}", "shares": float(l.get("shares") or 0), "cost_basis": float(l.get("cost_basis") or 0),
                              "acquired": l.get("acquired"), "account_type": l.get("account_type") or p.get("account_type") or "brokerage"}
                             for i, l in enumerate(lots)]})
    return {"positions": out, "cash": float(pf.get("cash") or 0)}


def propose(constraint: str, pf: dict | None = None, market: dict | None = None) -> dict:
    from .agents import llm
    constraint = (constraint or "").strip()[:2000]
    if not constraint:
        raise ValueError("Say what you want, for example: keep every holding under 10% and get beta to 0.9 or lower.")
    if not llm.has_credentials():
        raise ValueError("Rebalancing needs Claude. Sign in with  ant auth login  or add ANTHROPIC_API_KEY to .env, then restart Ferminal.")
    pf = normalize(pf) if pf else live_portfolio()
    if not pf["positions"]:
        raise ValueError("No holdings to rebalance. Link a brokerage account in Accounts first.")
    held = [p["ticker"] for p in pf["positions"]]
    mkt = market_data(held + CANDIDATES)
    if market:  # supplied prices, betas and correlations win over what Ferminal fetched
        for t, v in (market.get("securities") or {}).items():
            mkt["securities"].setdefault(t.upper(), {}).update(v)
        for a, row in (market.get("correlations_90d") or {}).items():
            mkt["correlations_90d"].setdefault(a.upper(), {}).update({b.upper(): c for b, c in row.items()})
        mkt["risk_free_rate"] = market.get("risk_free_rate", mkt["risk_free_rate"])
    pf_json = _portfolio_json(pf, mkt)

    plan = _ask(constraint, pf_json, mkt)
    result = evaluate(plan, pf, mkt)
    failed = lambda r: r["errors"] or not all(c["satisfied"] for c in r["constraint_compliance_check"])
    if not plan["constraint_relaxation_proposal"]["needed"] and failed(result):
        plan = _ask(constraint, pf_json, mkt, [(plan, {k: result[k] for k in ("proposed_trades", "constraint_compliance_check", "errors", "cash")})])
        result = evaluate(plan, pf, mkt)
    relax = plan["constraint_relaxation_proposal"]
    if not relax["needed"] and failed(result):  # Claude couldn't meet them twice: don't pass off a bad trade
        bad = [c for c in result["constraint_compliance_check"] if not c["satisfied"]]
        relax = {"needed": True, "infeasible_constraints": [c["constraint"] for c in bad] + result["errors"],
                 "why": "The closest proposal Ferminal could verify still misses these: "
                        + "; ".join(f"{c['metric']} {c['post']} against {c['op']} {c['limit']}" for c in bad) + ".",
                 "options": [f"Loosen {c['metric']} to {c['post']} or accept the closest proposal below." for c in bad]}
    status = "relaxation_needed" if relax["needed"] else "proposal"
    return {"status": status, "as_of": date.today().isoformat(), "constraint": constraint, **result,
            "proposed_trades": result["proposed_trades"] if status == "proposal" else [],
            "closest_attempt": result["proposed_trades"] if status != "proposal" else None,
            "one_paragraph_rationale": plan["one_paragraph_rationale"],
            "constraint_relaxation_proposal": relax if relax["needed"] else None,
            "assumptions": [f"Benchmark {BENCHMARK}. Risk-free rate {mkt['risk_free_rate'] * 100:.1f}%.",
                            "Volatility and beta from a year of daily closes, correlations from the last 90 days; expected returns are Ferminal's long-run estimates, not forecasts of next year.",
                            "Max drawdown is the median worst fall over a simulated year. Factor tilts are approximate, from fund style, sector, 12-month momentum and volatility, against the S&P 500 (0 = same).",
                            "Sector weights look through funds to their holdings."],
            "portfolio_state": pf_json}
