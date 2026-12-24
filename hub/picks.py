"""AI vs SPY: every pick the AI makes, against the same dollars put in SPY at the same moment.

The ledger is append-only: trades can be added, never edited or deleted, so losers stay on the board.
  * Real picks are orders already filled at a broker, logged with their price and SPY's at that minute.
  * Paper picks carry no price. They fill at the first regular open after they are logged, for the stock
    and SPY alike, so a pick can't use a price that was already old when the news came out.
Dividends and splits count on both sides. Nothing here places orders.
"""
import re
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from . import db
from .market import quotes

TICKER = re.compile(r"^[A-Z][A-Z0-9.\-]{0,9}$")
NY = ZoneInfo("America/New_York")
PAPER_DOLLARS = 100


def add(trades: list[dict]) -> int:
    """Log trades, all or none. Real ones repeat safely by ref. Raises ValueError on anything malformed."""
    rows, held = [], open_paper()
    for t in trades:
        sym, side, reason = str(t["symbol"]).strip().upper(), t["side"], str(t.get("reason") or "").strip()[:1000]
        if not TICKER.match(sym) or sym == "SPY":
            raise ValueError(f"{sym or 'blank'} isn't a stock that can be scored against SPY")
        if side not in ("buy", "sell"):
            raise ValueError("side must be buy or sell")
        if t.get("paper", True):
            if not reason:
                raise ValueError(f"{sym}: say why")
            if (side == "buy") == (sym in held):
                raise ValueError(f"{sym} is already an open paper pick" if side == "buy" else f"{sym} isn't an open paper pick")
            (held.add if side == "buy" else held.remove)(sym)
            rows.append((None, db.now_iso(), side, sym, reason, 1, None, None, None))  # stamped here: no backdating
        else:
            nums = [float(t.get(k) or 0) for k in ("quantity", "price", "spy_price")]
            at = datetime.fromisoformat(str(t.get("at")))
            if not t.get("ref") or at.tzinfo is None or not all(0 < n < float("inf") for n in nums):
                raise ValueError(f"{sym}: a real trade needs ref, at (with time zone), quantity, price and spy_price")
            rows.append((str(t["ref"]), at.astimezone(timezone.utc).isoformat(), side, sym, reason, 0, *nums))
    return db.add_picks(rows)


def open_paper() -> set[str]:
    held: set[str] = set()
    for t in db.picks():
        if t["paper"]:
            (held.add if t["side"] == "buy" else held.discard)(t["symbol"])
    return held


def _fill(t: dict, bars: dict) -> dict | None:
    """Day, quantity (None = all of it), price and SPY price, in today's split-adjusted shares. None until filled."""
    at = datetime.fromisoformat(t["at"]).astimezone(NY)
    own, spy = bars.get(t["symbol"], {}), bars.get("SPY", {})
    if not t["paper"]:
        day = at.date().isoformat()
        k, ks = _splits(own, day), _splits(spy, day)
        return {"day": day, "qty": t["quantity"] * k, "price": t["price"] / k, "spy": t["spy_price"] / ks}
    first = (at.date() + timedelta(days=at.time() >= time(9, 30))).isoformat()
    day = next((d for d in sorted(own) if d >= first and d in spy), None)
    if not day:
        return None
    price = own[day]["open"]
    return {"day": day, "qty": PAPER_DOLLARS / price if t["side"] == "buy" else None, "price": price, "spy": spy[day]["open"]}


def _splits(series: dict, after: str) -> float:
    k = 1.0
    for d, b in series.items():
        if d > after and b["split"]:
            k *= b["split"]
    return k


def _gains(series: dict, days: list[str], qty: float, entry: float, start: str, sold: tuple[str, float] | None) -> list[float]:
    """Profit on qty shares at each day's close, dividends included; it stops moving after the sale."""
    out, price, divs = [], entry, 0.0
    for d in days:
        b = series.get(d)
        if b and d >= start and not (sold and d > sold[0]):
            price = b["close"]
            divs += b["div"] if d > start else 0
        if sold and d >= sold[0]:
            price = sold[1]
        out.append(qty * (price - entry + divs) if d >= start else 0.0)
    return out


def score() -> dict:
    trades = db.picks()
    bars, error = {}, ""
    if trades:
        start = min(datetime.fromisoformat(t["at"]).astimezone(NY).date() for t in trades).isoformat()
        try:
            bars = quotes.daily(tuple(sorted({"SPY", *(t["symbol"] for t in trades)})), start)
        except Exception as exc:
            error = str(exc)[:200]
    return {"error": error, "real": _board([t for t in trades if not t["paper"]], bars),
            "paper": _board([t for t in trades if t["paper"]], bars)}


def _board(trades: list[dict], bars: dict) -> dict:
    spy, picks = bars.get("SPY", {}), []
    for t in trades:
        f = _fill(t, bars)
        if t["side"] == "buy":
            picks.append({"id": t["id"], "symbol": t["symbol"], "at": t["at"], "reason": t["reason"], "sold_reason": "",
                          "fill": f, "left": f["qty"] if f else 0, "pieces": [],
                          "priced": bool(spy and bars.get(t["symbol"]))})
            continue
        want = f["qty"] if f else 0  # a pending sale changes nothing yet
        for p in picks:  # oldest shares go first
            if p["symbol"] != t["symbol"] or p["left"] <= 0 or want == 0:
                continue
            n = p["left"] if want is None else min(want, p["left"])
            p["pieces"].append((n, (f["day"], f["price"]), (f["day"], f["spy"])))
            p["left"] = 0 if p["left"] - n < 1e-5 else p["left"] - n
            p["sold_reason"] = t["reason"]
            want = None if want is None else want - n

    live = [p for p in picks if p["fill"] and p["priced"]]
    first = min((p["fill"]["day"] for p in live), default="")
    days = sorted(d for d in spy if first and d >= first)
    for p in live:
        f, own = p["fill"], bars[p["symbol"]]
        pieces = [*p["pieces"], *([(p["left"], None, None)] if p["left"] else [])]
        p["cost"] = f["price"] * sum(n for n, _, _ in pieces)
        p["ai"] = [sum(g) for g in zip(*(_gains(own, days, n, f["price"], f["day"], out) for n, out, _ in pieces))]
        p["spy"] = [sum(g) for g in zip(*(_gains(spy, days, n * f["price"] / f["spy"], f["spy"], f["day"], out) for n, _, out in pieces))]
    history = [{"date": d, "ai": round(sum(p["ai"][i] for p in live), 2), "spy": round(sum(p["spy"][i] for p in live), 2)}
               for i, d in enumerate(days)]
    out = []
    for p in picks:
        f, row = p["fill"], {k: p[k] for k in ("id", "symbol", "at", "reason", "sold_reason")}
        row["status"] = "pending" if p["priced"] and not f else "no price" if not p["priced"] else "sold" if not p["left"] else "trimmed" if p["pieces"] else "open"
        if row["status"] in ("open", "trimmed", "sold"):
            cost, ai, idx = p["cost"], p["ai"][-1], p["spy"][-1]
            row |= {"day": f["day"], "price": f["price"], "dollars": cost, "gain": ai, "spy_gain": idx,
                    "gain_pct": ai / cost * 100, "spy_pct": idx / cost * 100}
        out.append(row)
    ahead = sum(r["gain_pct"] - r["spy_pct"] >= 0.1 for r in out if "gain" in r)  # an S&P 500 fund only ties
    return {"picks": out[::-1], "history": history, "ahead": ahead, "scored": len(live)}
