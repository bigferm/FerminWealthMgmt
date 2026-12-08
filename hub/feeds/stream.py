"""Streaming prices for the watchlist, your holdings and the main indices.

Three sources, best first:
  1. Finnhub websocket (real trade-by-trade prices) when FINNHUB_API_KEY is set
  2. yfinance polling of 1-minute bars every FEED_POLL_SECONDS (free, about 15 s fresh)
  3. a demo random walk when offline, so the screen always moves
Every price change bumps a sequence number; the browser's event stream sends what changed.
"""
import asyncio
import json
import logging
import random
import threading
import time
from collections import deque

from .. import config
from ..market import quotes

log = logging.getLogger(__name__)

STREAM_INDICES = ["SPY", "QQQ", "DIA", "IWM", "^VIX", "BTC-USD"]
SPARK_POINTS = 120          # recent ticks kept per symbol for sparklines
CRYPTO = {"BTC", "ETH", "SOL", "DOGE", "LTC", "ADA", "XRP", "AVAX", "SHIB"}
_FINNHUB_SYMBOL = {"SOL-USD": "BINANCE:SOLUSDT", "DOGE-USD": "BINANCE:DOGEUSDT", "BTC-USD": "BINANCE:BTCUSDT", "ETH-USD": "BINANCE:ETHUSDT"}


def finnhub_key() -> str:
    return config.env("FINNHUB_API_KEY")


def poll_seconds() -> int:
    return max(5, config.env_int("FEED_POLL_SECONDS", 15))


class PriceStream:
    def __init__(self):
        self._lock = threading.Lock()
        self.rows: dict[str, dict] = {}
        self.seq = 0
        self.source = "starting"
        self.started_at = 0.0
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self.listeners: list = []   # callables(sym, row), e.g. the alert engine

    # ---- symbols ----
    def symbols(self) -> list[str]:
        syms = list(dict.fromkeys(config.WATCHLIST + STREAM_INDICES))
        try:
            from .. import portfolio
            for h in portfolio.summary().get("top_holdings", []):
                sym = h.get("symbol")
                if sym in CRYPTO:
                    sym = f"{sym}-USD"   # brokers list coins bare; quote feeds want BTC-USD
                if sym and sym not in syms:
                    syms.append(sym)
        except Exception as exc:  # holdings are a bonus, never block the feed
            log.debug("no holdings for stream: %s", exc)
        return syms[:60]

    # ---- state ----
    def seed(self) -> None:
        """Start every symbol from the last known quote so % change is relative to prior close."""
        syms = self.symbols()
        for q in quotes.quotes(tuple(syms)):
            prev = q["price"] - q.get("change", 0) or q["price"]
            with self._lock:
                self.rows.setdefault(q["symbol"], {
                    "symbol": q["symbol"], "price": q["price"], "prev_close": round(prev, 4),
                    "change_pct": q["change_pct"], "volume": q.get("volume", 0), "ts": time.time(),
                    "seq": 0, "spark": deque([q["price"]], maxlen=SPARK_POINTS), "src": q.get("source", "demo"),
                })

    def update(self, sym: str, price: float, ts: float | None = None, volume: int = 0, src: str = "") -> None:
        if not price or price <= 0:
            return
        with self._lock:
            row = self.rows.get(sym)
            if row is None:
                row = self.rows[sym] = {"symbol": sym, "price": price, "prev_close": price, "change_pct": 0.0,
                                        "volume": 0, "ts": 0, "seq": 0, "spark": deque(maxlen=SPARK_POINTS), "src": src}
            if row["price"] == price and row["spark"]:
                row["ts"] = ts or time.time()
                return
            self.seq += 1
            row.update(price=round(price, 4), ts=ts or time.time(), seq=self.seq, src=src or row["src"],
                       change_pct=round((price / row["prev_close"] - 1) * 100, 2) if row["prev_close"] else 0.0)
            row["volume"] += volume
            row["spark"].append(round(price, 4))
            snap = self._public(row)
        for fn in list(self.listeners):
            try:
                fn(sym, snap)
            except Exception as exc:
                log.warning("feed listener failed: %s", exc)

    @staticmethod
    def _public(row: dict) -> dict:
        out = {k: v for k, v in row.items() if k != "spark"}
        out["spark"] = list(row["spark"])
        return out

    def snapshot(self) -> dict:
        with self._lock:
            return {"seq": self.seq, "source": self.source,
                    "rows": [self._public(r) for r in self.rows.values()]}

    def changes_since(self, seq: int) -> tuple[int, list[dict]]:
        with self._lock:
            rows = [{k: r[k] for k in ("symbol", "price", "change_pct", "ts", "seq", "src")}
                    for r in self.rows.values() if r["seq"] > seq]
            return self.seq, rows

    # ---- lifecycle ----
    def ensure_started(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        with self._lock:
            if self._thread and self._thread.is_alive():
                return
            self._stop.clear()
            self.started_at = time.time()
            self._thread = threading.Thread(target=self._run, name="price-stream", daemon=True)
            self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        try:
            self.seed()
        except Exception as exc:
            log.warning("feed seed failed: %s", exc)
        if config.env("HUB_OFFLINE") != "1" and finnhub_key():
            self.source = "finnhub"
            try:
                asyncio.run(self._finnhub())
                return
            except Exception as exc:
                log.warning("Finnhub stream failed, falling back to polling: %s", exc)
        if quotes._yf() is not None:
            self.source = "yfinance"
            if self._poll_yfinance():
                return
        self.source = "demo"
        self._demo()

    # ---- sources ----
    async def _finnhub(self) -> None:
        import websockets
        reverse = {}
        url = f"wss://ws.finnhub.io?token={finnhub_key()}"
        backoff = 2
        while not self._stop.is_set():
            try:
                async with websockets.connect(url, ping_interval=20) as ws:
                    backoff = 2
                    for sym in self.symbols():
                        if sym.startswith("^"):
                            continue  # indices aren't on the free trade stream
                        fsym = _FINNHUB_SYMBOL.get(sym, sym.replace("-", "."))
                        reverse[fsym] = sym
                        await ws.send(json.dumps({"type": "subscribe", "symbol": fsym}))
                    while not self._stop.is_set():
                        try:
                            msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=30))
                        except asyncio.TimeoutError:
                            continue
                        if msg.get("type") != "trade":
                            continue
                        last: dict[str, dict] = {}
                        for t in msg.get("data") or []:
                            last[t["s"]] = t   # keep only the latest trade per symbol in a burst
                        for fsym, t in last.items():
                            self.update(reverse.get(fsym, fsym), float(t["p"]), t.get("t", 0) / 1000 or None,
                                        int(t.get("v") or 0), "finnhub")
            except Exception as exc:
                if backoff > 60:
                    raise
                log.warning("Finnhub socket dropped (%s); retrying in %ss", exc, backoff)
                await asyncio.sleep(backoff)
                backoff *= 2

    def _poll_yfinance(self) -> bool:
        """Poll 1-minute bars. Returns False if it never got any data (so we fall back to demo)."""
        yf = quotes._yf()
        got_any = False
        failures = 0
        while not self._stop.is_set():
            syms = self.symbols()
            try:
                data = yf.download(syms, period="1d", interval="1m", progress=False, auto_adjust=False,
                                   group_by="ticker", threads=True, prepost=True)
                for sym in syms:
                    df = data[sym] if len(syms) > 1 else data
                    closes = df["Close"].dropna()
                    if len(closes):
                        self.update(sym, float(closes.iloc[-1]), src="yfinance")
                        got_any = True
                failures = 0
            except Exception as exc:
                failures += 1
                log.warning("yfinance poll failed: %s", exc)
                if not got_any and failures >= 3:
                    return False
            self._stop.wait(poll_seconds())
        return True

    def _demo(self) -> None:
        rnd = random.Random(7)
        while not self._stop.is_set():
            with self._lock:
                syms = list(self.rows)
            for sym in rnd.sample(syms, k=max(1, len(syms) // 3)):
                row = self.rows[sym]
                vol = 0.0006 if sym.startswith("^") or sym in ("SPY", "DIA") else 0.0015
                drift = (row["prev_close"] - row["price"]) / row["prev_close"] * 0.002 if row["prev_close"] else 0
                price = row["price"] * (1 + rnd.gauss(drift, vol))
                self.update(sym, round(price, 2), volume=rnd.randint(100, 5000), src="demo")
            self._stop.wait(1.0)


STREAM = PriceStream()
