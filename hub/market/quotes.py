"""Quotes, indices and price history. Live via yfinance, demo fallback when offline."""
import hashlib
import logging
import math
import json
import threading
import time
from datetime import date, timedelta

from .. import config, db
from .cache import ttl_cache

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


QUOTE_TTL = 60          # seconds a quote counts as fresh
QUOTE_STALE = 15 * 60   # after that, serve the old quote at once and refresh it in the background
_quote_store: dict[str, tuple[float, dict]] = {}
_fetch_lock = threading.Lock()   # one Yahoo download at a time; its sqlite cache dislikes parallel calls
_refreshing: set[str] = set()
_refresh_guard = threading.Lock()


def _download(symbols: list[str]) -> list[dict]:
    yf = _yf()
    if yf:
        try:
            data = yf.download(symbols, period="5d", interval="1d", progress=False,
                               auto_adjust=False, group_by="ticker", threads=True)
            out = []
            for sym in symbols:
                try:
                    df = data[sym] if len(symbols) > 1 else data
                    closes = df["Close"].dropna()
                except Exception:
                    closes = []
                if len(closes) < 2:
                    out.append(_demo_quote(sym))
                    continue
                last, prev = float(closes.iloc[-1]), float(closes.iloc[-2])
                vol = df["Volume"].dropna()
                out.append({"symbol": sym, "name": sym, "price": round(last, 2),
                            "change": round(last - prev, 2),
                            "change_pct": round((last / prev - 1) * 100, 2),
                            "volume": int(vol.iloc[-1]) if len(vol) else 0, "source": "yfinance"})
            return out
        except Exception as exc:
            log.warning("yfinance quotes failed, using demo: %s", exc)
    return [_demo_quote(s) for s in symbols]


DISK_KEY = "quotes_cache"
DISK_MAX_AGE = 24 * 3600
_loaded = False


def _load_saved() -> None:
    """First call after launch: last session's quotes go up at once, marked stale, so the tape fills
    immediately and the fresh download replaces them a moment later."""
    global _loaded
    _loaded = True
    if _yf() is None:
        return
    try:
        saved = json.loads(db.get_meta(DISK_KEY) or "{}")
    except Exception:
        return
    if time.time() - saved.get("t", 0) > DISK_MAX_AGE:
        return
    shown_as = time.time() - QUOTE_TTL  # just past fresh: served now, refreshed in the background
    for sym, row in saved.get("rows", {}).items():
        _quote_store.setdefault(sym, (shown_as, row))


def _save() -> None:
    rows = {s: r for s, (_, r) in _quote_store.items() if r.get("source") == "yfinance"}
    if rows:
        try:
            db.set_meta(DISK_KEY, json.dumps({"t": time.time(), "rows": rows}))
        except Exception:
            pass


def _fetch(symbols: list[str]) -> None:
    """Download quotes for these symbols in one batch and store them. Callers hold _fetch_lock."""
    now = time.time()
    for row in _download(symbols):
        _quote_store[row["symbol"]] = (now, row)
    _save()


def _refresh_in_background(symbols: list[str]) -> None:
    with _refresh_guard:
        todo = [s for s in symbols if s not in _refreshing]
        _refreshing.update(todo)
    if not todo:
        return

    def run():
        try:
            with _fetch_lock:
                _fetch(todo)
        except Exception:
            log.exception("background quote refresh failed")
        finally:
            with _refresh_guard:
                _refreshing.difference_update(todo)
    threading.Thread(target=run, daemon=True).start()


def quotes(symbols: tuple[str, ...]) -> list[dict]:
    """Latest quote per symbol. Quotes are cached per symbol, so the tape, the watchlist, the screener
    and the heatmap share one download instead of each fetching its own."""
    if not _loaded:
        _load_saved()
    now = time.time()
    age = {s: now - _quote_store[s][0] if s in _quote_store else None for s in symbols}
    missing = [s for s, a in age.items() if a is None or a >= QUOTE_TTL + QUOTE_STALE]
    stale = [s for s, a in age.items() if a is not None and QUOTE_TTL <= a < QUOTE_TTL + QUOTE_STALE]
    if missing:
        with _fetch_lock:  # if another request is already downloading these, wait for it instead
            now = time.time()
            still = [s for s in missing if s not in _quote_store or now - _quote_store[s][0] >= QUOTE_TTL + QUOTE_STALE]
            if still:
                _fetch(still)
    if stale:
        _refresh_in_background(stale)
    return [dict(_quote_store[s][1]) for s in symbols]


def _quotes_clear() -> None:
    _quote_store.clear()


quotes.cache_clear = _quotes_clear


def all_symbols() -> list[str]:
    """Every symbol a screen asks for on open: indices, the watchlist and the screener universe."""
    return list(dict.fromkeys([s for s, _ in INDICES] + list(config.WATCHLIST) + UNIVERSE))


def prefetch() -> None:
    """Warm every quote in one Yahoo download, so the first screens open without waiting on it."""
    quotes(tuple(all_symbols()))


def indices() -> list[dict]:
    q = quotes(tuple(s for s, _ in INDICES))
    names = dict(INDICES)
    for row in q:
        row["name"] = names.get(row["symbol"], row["symbol"])
    return q


@ttl_cache(300, stale=6 * 3600)
def history(symbol: str, period: str = "6mo") -> list[dict]:
    yf = _yf()
    if yf:
        try:
            df = yf.Ticker(symbol).history(period=period, interval="1d")
            if not df.empty:
                out = []
                for i, r in df.iterrows():
                    close, vol = float(r["Close"]), float(r["Volume"])
                    if not math.isfinite(close):
                        continue  # Yahoo leaves gaps as NaN, and NaN cannot be sent as JSON
                    out.append({"date": i.strftime("%Y-%m-%d"), "close": round(close, 2 if close >= 10 else 5),
                                "volume": int(vol) if math.isfinite(vol) else 0})
                if out:
                    return out
        except Exception as exc:
            log.warning("history failed for %s: %s", symbol, exc)
    return _demo_history(symbol, period)


def _demo_history(symbol: str, period: str) -> list[dict]:
    days = {"1mo": 22, "3mo": 64, "6mo": 126, "1y": 252, "5y": 1260, "10y": 2520, "max": 2520}.get(period, 126)
    base, s = _demo_quote(symbol)["price"], _seed(symbol)
    today = date.today()
    return [{"date": (today - timedelta(days=int((days - i) * 1.45))).isoformat(),
             "close": round(base * (0.85 + 0.15 * i / days + 0.05 * math.sin(i / 6 + s * 10)), 2),
             "volume": int(1e6 * (1 + abs(math.sin(i)))) } for i in range(days)]


@ttl_cache(300)
def daily(symbols: tuple[str, ...], start: str) -> dict[str, dict]:
    """{symbol: {date: open, close, div, split}} since start, split-adjusted. Never sample prices: it raises
    when Yahoo can't be reached and leaves out symbols Yahoo has nothing for."""
    yf = _yf()
    if not yf:
        raise RuntimeError("live prices are off")
    with _fetch_lock:
        data = yf.download(list(symbols), start=start, interval="1d", progress=False, auto_adjust=False,
                           actions=True, group_by="ticker", threads=True)
    out = {}
    for sym in symbols:
        try:
            df = data[sym].dropna(subset=["Open", "Close"])
        except KeyError:
            continue
        if len(df):
            out[sym] = {i.strftime("%Y-%m-%d"): {"open": float(r["Open"]), "close": float(r["Close"]),
                                                 "div": float(r.get("Dividends") or 0), "split": float(r.get("Stock Splits") or 0)}
                        for i, r in df.fillna(0).iterrows()}
    if "SPY" in symbols and "SPY" not in out:
        raise RuntimeError("Yahoo Finance didn't answer")
    return out


def screener_rows() -> list[dict]:
    rows = quotes(tuple(UNIVERSE))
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
