"""Forecasts: where the portfolio (or one stock) could be in 1, 5, 10 ... 50 years.

Method, kept deliberately simple and explainable:
- Each holding gets an expected yearly return and a volatility. Volatility comes from its own price
  history. The return is mostly a long-run prior for its kind of asset (stocks ~8%/yr nominal), nudged
  a little by its own history, because a hot stock's last five years are a poor guide to the next fifty.
- The portfolio's return is the value-weighted average; its volatility assumes holdings move together
  with a correlation of 0.6 (diversification lowers it, but not to zero).
- Paths are simulated year by year (lognormal returns, a fixed seed so numbers don't jump around) with
  any monthly contribution added along the way. We report the 10th, 50th and 90th percentile outcomes:
  "rough years", "likely" and "great years".
"""
from __future__ import annotations

import json
import logging
import math
import random
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime

from . import config, portfolio
from .market import quotes
from .market.cache import ttl_cache

log = logging.getLogger(__name__)

HORIZONS = [1, 5, 10, 20, 30, 50]
MAX_YEARS = 50
INFLATION = 0.025
PATHS = 2000
CORRELATION = 0.6

# long-run priors by asset class: (expected nominal return per year, volatility)
PRIORS = {
    "equity": (0.08, 0.30), "etf": (0.075, 0.16), "bond": (0.04, 0.06), "cash": (0.035, 0.01),
    "crypto": (0.10, 0.65), "option": (0.0, 0.90),
}
BROAD_FUNDS = {"SPY", "VOO", "VTI", "IVV", "SWTSX", "SWPPX", "FXAIX", "FSKAX", "VTSAX", "VFIAX", "ITOT", "SCHB",
               "SCHX", "DIA", "QQQ", "QQQM", "IWM", "VT", "VXUS", "SWISX", "VEA", "VWO", "SCHD", "VIG", "VUG"}
HISTORY_WEIGHT = 0.25   # how much a symbol's own past return counts against the prior
RETURN_BOUNDS = (-0.02, 0.14)


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


# ---------- per-symbol statistics ----------
def _closes(symbol: str, period: str) -> tuple[list[tuple[str, float]], str]:
    rows = quotes.history(symbol, period)
    pts = [(r["date"], float(r["close"])) for r in rows if r.get("close")]
    source = "sample" if quotes._yf() is None or _looks_synthetic(symbol, period, pts) else "yahoo"
    return pts, source


def _looks_synthetic(symbol: str, period: str, pts) -> bool:
    """quotes.history silently falls back to a made-up curve when Yahoo is unreachable."""
    try:
        return pts == [(r["date"], float(r["close"])) for r in quotes._demo_history(symbol, period)]
    except Exception:
        return False


def kind_of(symbol: str, asset_class: str | None = None) -> str:
    s = symbol.upper()
    if asset_class in PRIORS:
        return asset_class
    if s.endswith("-USD"):
        return "crypto"
    if s in BROAD_FUNDS:
        return "etf"
    return "equity"


@ttl_cache(6 * 3600)
def symbol_stats(symbol: str, asset_class: str = "") -> dict:
    """Expected yearly return and volatility for one symbol, with what they were built from."""
    kind = kind_of(symbol, asset_class or None)
    prior_mu, prior_vol = PRIORS[kind]
    out = {"symbol": symbol, "kind": kind, "prior_return": prior_mu, "hist_return": None, "hist_vol": None,
           "years_of_history": 0.0, "source": "prior"}
    if kind in ("cash", "bond", "option"):
        out.update(expected_return=prior_mu, volatility=prior_vol)
        return out
    pts, source = _closes(symbol, "5y")
    if len(pts) >= 60 and source != "sample":
        d0, d1 = date.fromisoformat(pts[0][0][:10]), date.fromisoformat(pts[-1][0][:10])
        years = max((d1 - d0).days / 365.25, 0.25)
        cagr = (pts[-1][1] / pts[0][1]) ** (1 / years) - 1 if pts[0][1] > 0 else 0.0
        logs = [math.log(b[1] / a[1]) for a, b in zip(pts, pts[1:]) if a[1] > 0 and b[1] > 0]
        mean = sum(logs) / len(logs)
        vol = math.sqrt(sum((x - mean) ** 2 for x in logs) / max(1, len(logs) - 1)) * math.sqrt(len(logs) / years)
        w = HISTORY_WEIGHT * min(1.0, years / 5)
        mu = _clamp((1 - w) * prior_mu + w * cagr, *RETURN_BOUNDS) if kind != "crypto" else _clamp((1 - w) * prior_mu + w * cagr, -0.05, 0.18)
        out.update(expected_return=mu, volatility=_clamp(vol, 0.08, 1.2), hist_return=cagr, hist_vol=vol,
                   years_of_history=round(years, 1), source=source)
    else:
        out.update(expected_return=prior_mu, volatility=prior_vol)
    return out


# ---------- simulation ----------
def simulate(start: float, monthly: float, mu: float, vol: float, years: int = MAX_YEARS,
             real: bool = False, seed: int = 7) -> dict:
    """Yearly percentile paths. mu is the expected (arithmetic) yearly return."""
    years = max(1, min(MAX_YEARS, int(years)))
    rng = random.Random(seed)
    drift = math.log(1 + mu) - vol * vol / 2   # median log growth that gives the expected return
    yearly_add = monthly * 12
    values = [[0.0] * PATHS for _ in range(years + 1)]
    for p in range(PATHS):
        v = start
        values[0][p] = v
        for t in range(1, years + 1):
            g = math.exp(drift + vol * rng.gauss(0, 1))
            v = max(0.0, v * g + yearly_add * math.sqrt(g))  # contributions arrive through the year
            values[t][p] = v
    infl = [(1 + INFLATION) ** t if real else 1.0 for t in range(years + 1)]
    pct = lambda arr, q: arr[min(len(arr) - 1, int(q * len(arr)))]
    rows = []
    for t in range(years + 1):
        arr = sorted(values[t])
        rows.append({"year": t, "low": round(pct(arr, 0.10) / infl[t], 2), "mid": round(pct(arr, 0.50) / infl[t], 2),
                     "high": round(pct(arr, 0.90) / infl[t], 2), "contributed": round((start + yearly_add * t) / infl[t], 2)})
    return {"path": rows, "horizons": [rows[h] for h in HORIZONS if h <= years]}


def blend(stats: list[tuple[float, dict]]) -> tuple[float, float]:
    """Weighted return and volatility for a mix of holdings (weights need not sum to 1)."""
    total = sum(w for w, _ in stats) or 1
    ws = [(w / total, s) for w, s in stats]
    mu = sum(w * s["expected_return"] for w, s in ws)
    sq = sum((w * s["volatility"]) ** 2 for w, s in ws)
    lin = sum(w * s["volatility"] for w, s in ws if s["kind"] != "cash")
    var = (1 - CORRELATION) * sq + CORRELATION * lin * lin
    return mu, math.sqrt(max(var, 0.0))


# ---------- the portfolio ----------
def portfolio_forecast(monthly: float = 0.0, real: bool = False, start: float | None = None) -> dict:
    s = portfolio.summary()
    holdings = s["top_holdings"]
    cash = sum(a["value"] for a in s["allocation"] if a["key"] == "cash")
    invested_other = sum(a["value"] for a in s["allocation"] if a["key"] not in ("cash",)) - sum(h["value"] for h in holdings)
    parts: list[tuple[float, dict]] = []
    used = []
    top = [h for h in holdings[:20] if h["value"] > 0]
    with ThreadPoolExecutor(max_workers=6) as pool:  # first load fetches each holding's history once
        stats = list(pool.map(lambda h: symbol_stats(h["symbol"], _class_of(s, h["symbol"])), top))
    for h, st in zip(top, stats):
        parts.append((h["value"], st))
        used.append({"symbol": h["symbol"], "weight": h["weight"], "expected_return": round(st["expected_return"], 4),
                     "volatility": round(st["volatility"], 4), "hist_return": st["hist_return"], "source": st["source"]})
    rest = sum(h["value"] for h in holdings[20:]) + max(0.0, invested_other)
    if rest > 0:
        parts.append((rest, {**_prior("equity")}))
    if cash > 0:
        parts.append((cash, _prior("cash")))
    connected = bool(s["accounts"])
    base = s["net_worth"] if start is None else float(start)
    if not parts:  # nothing linked: assume a plain stock index fund so the page still works
        parts = [(1.0, {**symbol_stats("VOO", "etf")})]
    mu, vol = blend(parts)
    sim = simulate(base, monthly, mu, vol, real=real)
    return {"start": round(base, 2), "monthly": monthly, "real": real, "connected": connected,
            "sample": any(a.get("source") == "demo" for a in s["accounts"]),
            "expected_return": round(mu, 4), "volatility": round(vol, 4), "inflation": INFLATION,
            "holdings": used, "cash": round(cash, 2), **sim}


def _class_of(s: dict, symbol: str) -> str:
    for a in s["accounts"]:
        for h in a.get("holdings", []):
            if h["symbol"] == symbol:
                return h.get("asset_class", "")
    return ""


def _prior(kind: str) -> dict:
    mu, vol = PRIORS[kind]
    return {"symbol": kind, "kind": kind, "expected_return": mu, "volatility": vol}


# ---------- the what-if bot ----------
NAMES = {
    "apple": "AAPL", "microsoft": "MSFT", "nvidia": "NVDA", "amazon": "AMZN", "google": "GOOGL", "alphabet": "GOOGL",
    "meta": "META", "facebook": "META", "tesla": "TSLA", "netflix": "NFLX", "palantir": "PLTR", "sofi": "SOFI",
    "amd": "AMD", "intel": "INTC", "costco": "COST", "walmart": "WMT", "disney": "DIS", "coca-cola": "KO", "coke": "KO",
    "pepsi": "PEP", "nike": "NKE", "berkshire": "BRK-B", "jpmorgan": "JPM", "visa": "V", "mastercard": "MA",
    "broadcom": "AVGO", "oracle": "ORCL", "salesforce": "CRM", "uber": "UBER", "shopify": "SHOP", "coinbase": "COIN",
    "paypal": "PYPL", "starbucks": "SBUX", "mcdonalds": "MCD", "boeing": "BA", "exxon": "XOM", "chevron": "CVX",
    "bitcoin": "BTC-USD", "btc": "BTC-USD", "ethereum": "ETH-USD", "eth": "ETH-USD", "solana": "SOL-USD",
    "s&p": "VOO", "s&p 500": "VOO", "sp500": "VOO", "s&p500": "VOO", "the market": "VTI", "total market": "VTI",
    "index fund": "VOO", "nasdaq": "QQQ", "dow": "DIA",
}
STOP = {"I", "A", "IF", "IN", "AND", "OR", "THE", "OF", "TO", "FOR", "ON", "AT", "MY", "ME", "IT", "WHAT", "HOW",
        "MUCH", "MANY", "YEARS", "YEAR", "HELD", "HOLD", "BUY", "BOUGHT", "PUT", "INTO", "ETF", "USD", "NOW", "TODAY",
        "MONTH", "WOULD", "WILL", "BE", "IS", "WAS", "VS", "WITH", "EACH", "EVERY", "PER", "DCA", "K", "M", "AGO",
        "SINCE", "BACK", "THEN", "THIS", "THAT", "STOCK", "SHARES", "WORTH", "AN", "AS", "IRA", "ROTH", "JUST"}


def _num(txt: str, unit: str | None) -> float:
    v = float(txt.replace(",", ""))
    unit = (unit or "").lower()
    return v * (1000 if unit in ("k", "thousand", "grand") else 1_000_000 if unit in ("m", "mm", "million") else 1)


AMOUNT = r"\$\s?([\d][\d,]*(?:\.\d+)?)\s*(k|m|mm|thousand|million|grand)?\b|\b([\d][\d,]*(?:\.\d+)?)\s*(k|m|thousand|million|grand)?\s*(?:dollars|bucks|usd)\b"


def parse(question: str) -> dict:
    """Pull symbol(s), amount, monthly contribution, start date and horizon out of plain English."""
    q = question.strip()
    low = q.lower()
    out: dict = {"symbols": [], "amount": None, "monthly": 0.0, "start": None, "years": None}
    # monthly contribution: "$500 a month", "200/mo", "$100 every month", "monthly $300"
    m = re.search(r"\$?\s?([\d][\d,]*(?:\.\d+)?)\s*(k)?\s*(?:/\s*mo(?:nth)?\b|(?:a|per|each|every)\s+month|monthly)", low) \
        or re.search(r"monthly\s+\$?\s?([\d][\d,]*(?:\.\d+)?)\s*(k)?", low)
    if m:
        out["monthly"] = _num(m.group(1), m.group(2))
        low_wo = low[:m.start()] + " " + low[m.end():]
    else:
        low_wo = low
    a = re.search(AMOUNT, low_wo)
    if a:
        out["amount"] = _num(a.group(1) or a.group(3), a.group(2) or a.group(4))
    else:  # "invest 5000 in", "with 2k", "10k in"
        b = re.search(r"\b(?:with|invest(?:ed|ing)?|put(?:ting)?|bought|buy(?:ing)?|spen[dt])\s+([\d][\d,]*(?:\.\d+)?)\s*(k|m|thousand|million|grand)?\b(?!\s*(?:years?|yrs?|%))", low_wo) \
            or re.search(r"\b([\d][\d,]*(?:\.\d+)?)\s*(k|thousand|million|grand)\b", low_wo)
        if b:
            out["amount"] = _num(b.group(1), b.group(2))
    # start: "in 2015", "back in 2010", "since 2019", "5 years ago"
    y = re.search(r"\b(?:in|since|back in|from|during|start of|end of)\s+((?:19|20)\d\d)\b", low)
    if y and int(y.group(1)) < date.today().year:
        out["start"] = f"{y.group(1)}-01-01"
    ago = re.search(r"\b(\d{1,2})\s+years?\s+ago\b", low)
    if ago:
        out["start"] = date(date.today().year - int(ago.group(1)), date.today().month, 1).isoformat()
    # horizon: "for 30 years", "in 10 years", "hold for 20 yrs", "by 2050", "until I retire" (40)
    h = re.search(r"\b(?:for|in|over|next|hold(?:ing)?(?: it)?(?: for)?)\s+(\d{1,2})\s*(?:years?|yrs?)\b(?!\s+ago)", low)
    if h:
        out["years"] = int(h.group(1))
    by = re.search(r"\b(?:by|until|in)\s+(20[3-9]\d)\b", low)
    if by and not h:
        out["years"] = int(by.group(1)) - date.today().year
    if "retire" in low and not out["years"]:
        out["years"] = 40
    # symbols: $TSLA, upper-case tickers, known names, known lower-case tickers
    found: list[tuple[int, str]] = []   # (position in the question, symbol), so answers keep the asker's order
    for name, sym in sorted(NAMES.items(), key=lambda kv: -len(kv[0])):
        hit = re.search(rf"(?<![a-z]){re.escape(name)}(?![a-z])", low)
        if hit and sym not in [x for _, x in found]:
            found.append((hit.start(), sym))
            low = low[:hit.start()] + " " * len(name) + low[hit.end():]
    known = set(quotes.UNIVERSE) | set(config.WATCHLIST) | BROAD_FUNDS
    for mt in re.finditer(r"\$?\b[A-Za-z]{1,5}(?:[.-][A-Za-z]{1,3})?\b", q):
        tok = mt.group(0)
        raw = tok.lstrip("$")
        t = raw.upper().replace(".", "-")
        if t in STOP or t in [x for _, x in found] or low[mt.start():mt.end()].strip() == "":
            continue
        if tok.startswith("$") or (raw.isupper() and len(raw) >= 2) or t in known:
            if raw.islower() and t not in known:
                continue
            found.append((mt.start(), t))
    out["symbols"] = [x for _, x in sorted(found)][:3]
    return out


PARSE_SCHEMA = {
    "type": "object",
    "properties": {
        "symbols": {"type": "array", "items": {"type": "string"},
                    "description": "Yahoo Finance tickers, e.g. AAPL, VOO, BTC-USD. At most 3."},
        "amount": {"type": ["number", "null"], "description": "One-time amount in US dollars"},
        "monthly": {"type": "number", "description": "Amount added every month in US dollars, 0 if none"},
        "start": {"type": ["string", "null"], "description": "YYYY-MM-DD when the money went in, if in the past; else null"},
        "years": {"type": ["integer", "null"], "description": "How many years ahead to look, if stated"},
    },
    "required": ["symbols", "amount", "monthly", "start", "years"],
    "additionalProperties": False,
}


def parse_with_claude(question: str) -> dict | None:
    """Optional: let Claude read questions the pattern parser can't (company names, odd phrasing)."""
    from .agents import llm
    if not llm.has_credentials():
        return None
    try:
        import anthropic
        client = anthropic.Anthropic(api_key=config.ANTHROPIC_API_KEY or None, timeout=30.0)
        resp = client.messages.create(
            model=config.AGENT_MODEL, max_tokens=2048,
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": PARSE_SCHEMA}},
            system=f"Extract the investment scenario from the user's question. Today is {date.today().isoformat()}.",
            messages=[{"role": "user", "content": question[:600]}],
        )
        if resp.stop_reason == "refusal":
            return None
        text = next((b.text for b in resp.content if b.type == "text"), "")
        data = json.loads(text)
        data["symbols"] = [s.upper().strip()[:12] for s in data.get("symbols", []) if s][:3]
        return data
    except Exception as exc:
        log.warning("what-if parse via Claude failed: %s", exc)
        return None


def backtest(symbol: str, start: str, amount: float, monthly: float) -> dict | None:
    """What a past investment would be worth today, from real closing prices."""
    pts, source = _closes(symbol, "max")
    pts = [p for p in pts if p[0][:10] >= start[:10]]
    if len(pts) < 2:
        return None
    first_d, first_p = pts[0]
    shares, put_in, month = amount / first_p if amount else 0.0, amount, first_d[:7]
    if monthly:
        for d, p in pts[1:]:
            if d[:7] != month:
                month = d[:7]
                shares += monthly / p
                put_in += monthly
    last_d, last_p = pts[-1]
    value = shares * last_p
    years = max((date.fromisoformat(last_d[:10]) - date.fromisoformat(first_d[:10])).days / 365.25, 0.01)
    step = max(1, len(pts) // 120)
    series = [{"date": d[:10], "price": round(p, 4)} for d, p in pts[::step]]
    return {"symbol": symbol, "from": first_d[:10], "to": last_d[:10], "start_price": round(first_p, 4),
            "end_price": round(last_p, 4), "put_in": round(put_in, 2), "value": round(value, 2),
            "gain_pct": round((value / put_in - 1) * 100, 1) if put_in else 0.0,
            "cagr": round(((last_p / first_p) ** (1 / years) - 1) * 100, 1), "years": round(years, 1),
            "source": source, "prices": series}


def whatif(question: str, real: bool = False) -> dict:
    q = (question or "").strip()[:600]
    if not q:
        raise ValueError("Ask something like: what if I put $1,000 in NVDA in 2018?")
    p = parse(q)
    if not p["symbols"]:
        p = parse_with_claude(q) or p
    if not p["symbols"]:
        return {"question": q, "ok": False,
                "answer": "I couldn't tell which stock you mean. Try a ticker, like \"$2,000 in VOO for 30 years\" or \"what if I bought AAPL in 2015 with $1,000\"."}
    amount = p["amount"] if p["amount"] is not None else (0.0 if p["monthly"] else 1000.0)
    years = int(_clamp(p["years"] or MAX_YEARS, 1, MAX_YEARS))
    results = []
    for sym in p["symbols"]:
        st = symbol_stats(sym)
        bt = backtest(sym, p["start"], amount, p["monthly"]) if p["start"] else None
        start_value = bt["value"] if bt else amount
        sim = simulate(start_value, p["monthly"], st["expected_return"], st["volatility"], years=years, real=real)
        results.append({"symbol": sym, "stats": {k: st[k] for k in ("kind", "expected_return", "volatility", "hist_return",
                                                                     "hist_vol", "years_of_history", "source")},
                        "backtest": bt, "start_value": round(start_value, 2), **sim})
    return {"question": q, "ok": True, "amount": amount, "monthly": p["monthly"], "start": p["start"], "years": years,
            "real": real, "results": results, "answer": _narrate(amount, p, years, results, real)}


def _m(v: float) -> str:
    if abs(v) >= 1e9:
        return f"${v / 1e9:,.2f}B"
    if abs(v) >= 1e6:
        return f"${v / 1e6:,.2f}M"
    return f"${v:,.0f}"


def _narrate(amount: float, p: dict, years: int, results: list[dict], real: bool) -> str:
    lines = []
    for r in results:
        sym, bt, st = r["symbol"], r["backtest"], r["stats"]
        add = f" plus {_m(p['monthly'])} a month" if p["monthly"] else ""
        if bt:
            lines.append(f"{_m(bt['put_in'])} put into {sym} from {bt['from'][:4]}{add} would be worth about "
                         f"{_m(bt['value'])} today ({bt['gain_pct']:+.0f}%, {bt['cagr']:+.1f}% a year).")
            head = "Held from here"
        else:
            head = f"{_m(amount)} in {sym} today{add}, held" if amount else f"{_m(p['monthly'])} a month into {sym}, held"
        far = r["horizons"][-1] if r["horizons"] and r["horizons"][-1]["year"] == years else r["path"][-1]
        lines.append(f"{head} for {years} {'year' if years == 1 else 'years'}: likely about {_m(far['mid'])}"
                     f"{' in today’s dollars' if real else ''}, with a range of {_m(far['low'])} in rough years to "
                     f"{_m(far['high'])} in great ones. That assumes an average {st['expected_return'] * 100:.1f}% a year "
                     f"with {st['volatility'] * 100:.0f}% yearly swings, and big swings pull the typical result below the average.")
        if st["kind"] == "equity" and st["hist_return"] is not None and st["hist_return"] > 0.2:
            lines.append(f"{sym} returned {st['hist_return'] * 100:.0f}% a year lately. The forecast doesn't assume "
                         "that lasts: very few companies keep it up for decades.")
    if any((r["backtest"] or {}).get("source") == "sample" or r["stats"]["source"] == "sample" for r in results):
        lines.append("Note: live prices aren't reachable right now, so past figures use sample prices.")
    if len(results) > 1:
        best = max(results, key=lambda r: r["path"][-1]["mid"])
        if best["path"][-1]["mid"] > 1.01 * min(r["path"][-1]["mid"] for r in results):
            lines.append(f"Of these, {best['symbol']} comes out ahead in the likely case.")
    return " ".join(lines)
