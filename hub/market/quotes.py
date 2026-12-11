"""Quotes, indices and price history. Live via yfinance (batched, time-boxed, circuit-broken),
last-good then demo fallback when the upstream is slow or unreachable."""
import hashlib
import logging
import math
import threading
from datetime import date, timedelta

from .. import config
from .cache import ttl_cache
from .resilience import OPEN, CircuitBreaker, call_with_timeout, run_parallel

log = logging.getLogger(__name__)

INDICES = [
    ("^GSPC", "S&P 500"), ("^IXIC", "Nasdaq"), ("^DJI", "Dow"), ("^RUT", "Russell 2000"),
    ("^VIX", "VIX"), ("^TNX", "10Y Yield"), ("DX-Y.NYB", "Dollar"), ("CL=F", "Crude"),
    ("GC=F", "Gold"), ("BTC-USD", "Bitcoin"),
]

UNIVERSE = [
    "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "AVGO", "BRK-B", "JPM", "V", "UNH",
    "XOM", "LLY", "JNJ", "WMT", "MA", "PG", "HD", "COST", "ORCL", "NFLX", "AMD", "CRM", "BAC",
    "KO", "PEP", "ADBE", "CSCO", "INTC", "PLTR", "SOFI", "UBER", "SHOP", "COIN", "MSTR", "SMCI",
    "ARM", "DIS", "NKE", "PYPL", "T", "VZ", "CVX", "PFE", "MRK", "ABBV", "QCOM", "TXN", "MU",
]

SECTORS = {
    "AAPL": "Technology", "MSFT": "Technology", "NVDA": "Technology", "AVGO": "Technology",
    "ORCL": "Technology", "AMD": "Technology", "CRM": "Technology", "ADBE": "Technology",
    "CSCO": "Technology", "INTC": "Technology", "PLTR": "Technology", "SMCI": "Technology",
    "ARM": "Technology", "QCOM": "Technology", "TXN": "Technology", "MU": "Technology",
    "SHOP": "Technology", "AMZN": "Consumer Cyclical", "TSLA": "Consumer Cyclical",
    "HD": "Consumer Cyclical", "NKE": "Consumer Cyclical", "UBER": "Technology",
    "GOOGL": "Communication", "META": "Communication", "NFLX": "Communication",
    "DIS": "Communication", "T": "Communication", "VZ": "Communication",
    "BRK-B": "Financials", "JPM": "Financials", "V": "Financials", "MA": "Financials",
    "BAC": "Financials", "SOFI": "Financials", "COIN": "Financials", "PYPL": "Financials",
    "MSTR": "Technology", "UNH": "Healthcare", "LLY": "Healthcare", "JNJ": "Healthcare",
    "PFE": "Healthcare", "MRK": "Healthcare", "ABBV": "Healthcare", "XOM": "Energy",
    "CVX": "Energy", "WMT": "Consumer Defensive", "PG": "Consumer Defensive",
    "COST": "Consumer Defensive", "KO": "Consumer Defensive", "PEP": "Consumer Defensive",
}


def _seed(sym: str) -> float:
    return int(hashlib.md5(sym.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


# Rough levels so demo mode looks plausible when no data feed is reachable
DEMO_PRICES = {
    "^GSPC": 6850, "^IXIC": 23400, "^DJI": 47900, "^RUT": 2510, "^VIX": 15.8, "^TNX": 4.12,
    "DX-Y.NYB": 99.1, "CL=F": 59.4, "GC=F": 4210, "BTC-USD": 96250, "SPY": 683, "QQQ": 622,
    "DIA": 479, "IWM": 249, "AAPL": 241.8, "MSFT": 488.1, "NVDA": 182.4, "AMZN": 228.4,
    "GOOGL": 252.6, "TSLA": 398.2, "META": 672, "PLTR": 171.55, "SOFI": 27.85,
}


def _demo_quote(sym: str, name: str | None = None) -> dict:
    s = _seed(sym)
    price = round(DEMO_PRICES.get(sym, 10 + s * 600), 2)
    chg = round((s - 0.5) * (1.2 if sym.startswith("^") else 6), 2)
    return {"symbol": sym, "name": name or sym, "price": price, "change_pct": chg,
            "change": round(price * chg / 100, 2), "volume": int(1e6 + s * 9e7), "source": "demo"}


def _yf():
    if config.env("HUB_OFFLINE") == "1":
        return None
    try:
        import yfinance as yf
        return yf
    except ImportError:
        return None


yahoo = CircuitBreaker("yahoo", config.YF_FAIL_THRESHOLD, config.YF_COOLDOWN, config.YF_COOLDOWN_MAX)
CHUNK = 25  # symbols per yf.download call; chunks run in parallel under one time budget
_last_good: dict[str, dict] = {}  # symbol -> last live quote row
_lg_lock = threading.Lock()


def live_available() -> bool:
    """True when real Yahoo data can be expected right now (not offline, breaker not open)."""
    return _yf() is not None and yahoo.state != OPEN


def _is_live(row: dict) -> bool:
    return row.get("source") == "yfinance" and not row.get("stale")


def _quotes_good(rows: list[dict]) -> bool:
    return any(_is_live(r) for r in rows)


def _parse_quote(data, sym: str, single: bool) -> dict | None:
    df = data[sym] if getattr(data.columns, "nlevels", 1) > 1 and sym in data.columns.get_level_values(0) \
        else (data if single else None)
    if df is None:
        return None
    closes = df["Close"].dropna()
    if len(closes) < 2:
        return None
    last, prev = float(closes.iloc[-1]), float(closes.iloc[-2])
    vol = df["Volume"].dropna()
    return {"symbol": sym, "name": sym, "price": round(last, 2), "change": round(last - prev, 2),
            "change_pct": round((last / prev - 1) * 100, 2),
            "volume": int(vol.iloc[-1]) if len(vol) else 0, "source": "yfinance"}


def _fallback_quote(sym: str) -> dict:
    with _lg_lock:
        lg = _last_good.get(sym)
    if lg:
        return {**lg, "stale": True}
    return _demo_quote(sym)


def _fetch_quotes(symbols: tuple[str, ...]) -> list[dict]:
    """Batched, time-boxed, breaker-guarded. Symbols that miss the budget fall back to the
    last good row (`stale: true`) or a demo row (`source: "demo"`)."""
    yf = _yf()
    if not yf or not symbols or not yahoo.allow():
        return [_fallback_quote(s) for s in symbols]
    chunks = [symbols[i:i + CHUNK] for i in range(0, len(symbols), CHUNK)]

    def job(chunk):
        def run():
            return yf.download(list(chunk), period="5d", interval="1d", progress=False,
                               auto_adjust=False, group_by="ticker", threads=True,
                               timeout=config.YF_TIMEOUT)
        return run

    results, errors, late = run_parallel({i: job(c) for i, c in enumerate(chunks)}, config.YF_BUDGET)
    live: dict[str, dict] = {}
    for i, data in results.items():
        for sym in chunks[i]:
            try:
                row = _parse_quote(data, sym, single=len(chunks[i]) == 1)
            except Exception:  # noqa: BLE001 - malformed frame for one symbol
                row = None
            if row:
                live[sym] = row
    if live:
        with _lg_lock:
            _last_good.update(live)
        yahoo.record_success()
    elif errors or late or len(symbols) >= 2:
        err = next(iter(errors.values()), None)
        yahoo.record_failure(repr(err) if err else ("timeout" if late else "no data returned"))
    else:
        yahoo.release()  # one empty symbol is more likely a bad ticker than an outage
    if late or errors:
        log.warning("yfinance quotes: %d/%d symbols live, %d chunks timed out, %d errors",
                    len(live), len(symbols), len(late), len(errors))
    return [live.get(s) or _fallback_quote(s) for s in symbols]


quotes = ttl_cache(60, good=_quotes_good)(_fetch_quotes)


def indices() -> list[dict]:
    names = dict(INDICES)
    return [{**r, "name": names.get(r["symbol"], r["symbol"])} for r in quotes(tuple(names))]


def _demo_history(symbol: str, period: str) -> list[dict]:
    days = {"1mo": 22, "3mo": 64, "6mo": 126, "1y": 252, "5y": 1260}.get(period, 126)
    base, s = _demo_quote(symbol)["price"], _seed(symbol)
    today = date.today()
    return [{"date": (today - timedelta(days=int((days - i) * 1.45))).isoformat(),
             "close": round(base * (0.85 + 0.15 * i / days + 0.05 * math.sin(i / 6 + s * 10)), 2),
             "volume": int(1e6 * (1 + abs(math.sin(i)))) } for i in range(days)]


@ttl_cache(300, good=lambda e: e["live"])
def _history_entry(symbol: str, period: str) -> dict:
    yf = _yf()
    if yf and yahoo.allow():
        try:
            df = call_with_timeout(lambda: yf.Ticker(symbol).history(period=period, interval="1d"),
                                   config.YF_TIMEOUT)
            if not df.empty:
                yahoo.record_success()
                return {"live": True, "rows": [
                    {"date": i.strftime("%Y-%m-%d"), "close": round(float(r["Close"]), 2),
                     "volume": int(r["Volume"])} for i, r in df.iterrows()]}
            yahoo.release()  # empty frame: unknown ticker or outage, no verdict
        except Exception as exc:
            yahoo.record_failure(repr(exc))
            log.warning("history failed for %s: %s", symbol, exc)
    return {"live": False, "rows": _demo_history(symbol, period)}


def history(symbol: str, period: str = "6mo") -> list[dict]:
    return _history_entry(symbol, period)["rows"]


history.cache_clear = _history_entry.cache_clear


@ttl_cache(300, good=_quotes_good)
def screener_rows() -> list[dict]:
    rows = [dict(r) for r in _fetch_quotes(tuple(UNIVERSE))]
    for r in rows:
        r["sector"] = SECTORS.get(r["symbol"], "Other")
    return rows


def screen(sector: str = "", min_change: float | None = None, max_change: float | None = None,
           min_price: float | None = None, max_price: float | None = None,
           sort: str = "change_pct", desc: bool = True) -> list[dict]:
    rows = screener_rows()
    if sector:
        rows = [r for r in rows if r["sector"].lower() == sector.lower()]
    if min_change is not None:
        rows = [r for r in rows if r["change_pct"] >= min_change]
    if max_change is not None:
        rows = [r for r in rows if r["change_pct"] <= max_change]
    if min_price is not None:
        rows = [r for r in rows if r["price"] >= min_price]
    if max_price is not None:
        rows = [r for r in rows if r["price"] <= max_price]
    key = sort if rows and sort in rows[0] else "change_pct"
    return sorted(rows, key=lambda r: r[key], reverse=desc)


def heatmap() -> list[dict]:
    """Sector -> tickers with change %, for the Finviz-style map."""
    groups: dict[str, list] = {}
    for r in screener_rows():
        groups.setdefault(r["sector"], []).append(r)
    return [{"sector": s, "tickers": sorted(v, key=lambda r: -r["volume"])} for s, v in sorted(groups.items())]
