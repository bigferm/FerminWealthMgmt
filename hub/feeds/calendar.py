"""Earnings dates for what you own and watch, plus this week's US economic releases.

Earnings: Finnhub's calendar when FINNHUB_API_KEY is set, else yfinance per ticker, else demo.
Economic: the free weekly ForexFactory feed (USD events), else a demo schedule.
Demo rows carry "source": "demo" so the screen can label them.
"""
import hashlib
import logging
from datetime import date, datetime, timedelta, timezone

import httpx

from .. import config
from ..market import quotes
from ..market.cache import ttl_cache
from .stream import STREAM, finnhub_key

log = logging.getLogger(__name__)
FF_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
ETF_LIKE = {"SPY", "QQQ", "DIA", "IWM", "VOO", "VTI", "SCHD", "VXUS", "BND", "AGG"}


def _offline() -> bool:
    return config.env("HUB_OFFLINE") == "1"


def _stock_symbols() -> list[str]:
    return [s for s in STREAM.symbols() if not s.startswith("^") and "-" not in s and "=" not in s
            and s not in ETF_LIKE and not (len(s) == 5 and s.endswith("X"))]  # mutual funds have no earnings


# ---------- earnings ----------
@ttl_cache(6 * 3600)
def earnings(days: int = 45) -> list[dict]:
    syms = _stock_symbols()
    rows: list[dict] = []
    if not _offline():
        try:
            rows = _earnings_finnhub(syms, days) if finnhub_key() else _earnings_yf(syms, days)
        except Exception as exc:
            log.warning("earnings calendar failed, using demo: %s", exc)
            rows = []
    if not rows:
        rows = _earnings_demo(syms, days)
    return sorted(rows, key=lambda r: (r["date"], r["symbol"]))


def _earnings_finnhub(syms: list[str], days: int) -> list[dict]:
    today = date.today()
    r = httpx.get("https://finnhub.io/api/v1/calendar/earnings", timeout=20,
                  params={"from": today.isoformat(), "to": (today + timedelta(days=days)).isoformat(),
                          "token": finnhub_key()})
    r.raise_for_status()
    want = set(syms)
    out = []
    for e in r.json().get("earningsCalendar") or []:
        if e.get("symbol") in want:
            out.append({"symbol": e["symbol"], "date": e["date"],
                        "when": {"bmo": "before open", "amc": "after close"}.get(e.get("hour") or "", ""),
                        "eps_estimate": e.get("epsEstimate"), "revenue_estimate": e.get("revenueEstimate"),
                        "source": "finnhub"})
    return out


def _earnings_yf(syms: list[str], days: int) -> list[dict]:
    yf = quotes._yf()
    if yf is None:
        return []
    today, horizon, out = date.today(), date.today() + timedelta(days=days), []
    for sym in syms[:30]:
        try:
            cal = yf.Ticker(sym).calendar or {}
            dates = cal.get("Earnings Date") or []
            d = dates[0] if dates else None
            if isinstance(d, datetime):
                d = d.date()
            if d and today <= d <= horizon:
                out.append({"symbol": sym, "date": d.isoformat(), "when": "",
                            "eps_estimate": cal.get("Earnings Average"),
                            "revenue_estimate": cal.get("Revenue Average"), "source": "yfinance"})
        except Exception as exc:
            log.debug("no calendar for %s: %s", sym, exc)
    return out


def _earnings_demo(syms: list[str], days: int) -> list[dict]:
    today, out = date.today(), []
    for sym in syms:
        h = int(hashlib.md5(sym.encode()).hexdigest()[:6], 16)
        d = today + timedelta(days=1 + h % days)
        while d.weekday() > 4:
            d += timedelta(days=1)
        out.append({"symbol": sym, "date": d.isoformat(), "when": "after close" if h % 2 else "before open",
                    "eps_estimate": round(0.2 + (h % 500) / 100, 2), "revenue_estimate": None, "source": "demo"})
    return out


# ---------- economic ----------
@ttl_cache(3 * 3600)
def economic() -> list[dict]:
    if not _offline():
        try:
            r = httpx.get(FF_URL, timeout=20, headers={"User-Agent": "Mozilla/5.0 (local finance hub)"})
            r.raise_for_status()
            rows = []
            for e in r.json():
                if e.get("country") != "USD" or e.get("impact") in ("Holiday",):
                    continue
                rows.append({"title": e.get("title", ""), "time": e.get("date", ""),
                             "impact": (e.get("impact") or "").lower(), "forecast": e.get("forecast") or "",
                             "previous": e.get("previous") or "", "actual": e.get("actual") or "",
                             "source": "forexfactory"})
            if rows:
                return sorted(rows, key=lambda r: r["time"])
        except Exception as exc:
            log.warning("economic calendar failed, using demo: %s", exc)
    return _economic_demo()


def _economic_demo() -> list[dict]:
    """A plausible US week: claims Thursday, CPI or jobs depending on the week, and so on."""
    today = date.today()
    monday = today - timedelta(days=today.weekday())
    first_week = monday.day <= 7
    plan = [
        (0, "10:00", "ISM Services PMI" if first_week else "Existing Home Sales", "medium"),
        (1, "08:30", "JOLTS Job Openings" if first_week else "CPI m/m", "high"),
        (1, "08:30", "Core CPI m/m", "high") if not first_week else (1, "10:00", "Factory Orders m/m", "low"),
        (2, "10:30", "Crude Oil Inventories", "low"),
        (2, "14:00", "FOMC Meeting Minutes", "high"),
        (3, "08:30", "Unemployment Claims", "medium"),
        (3, "08:30", "PPI m/m", "medium"),
        (4, "08:30", "Non-Farm Employment Change" if first_week else "Retail Sales m/m", "high"),
        (4, "10:00", "Prelim UoM Consumer Sentiment", "medium"),
    ]
    out = []
    for day, hm, title, impact in plan:
        d = monday + timedelta(days=day)
        h, m = map(int, hm.split(":"))
        ts = datetime(d.year, d.month, d.day, h, m, tzinfo=timezone(timedelta(hours=-5)))
        out.append({"title": title, "time": ts.isoformat(), "impact": impact, "forecast": "", "previous": "",
                    "actual": "", "source": "demo"})
    return out
