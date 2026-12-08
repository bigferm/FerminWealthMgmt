"""Insider buying and selling (SEC Form 4 filings).

Two sources, best first:
  1. Finviz Elite: your account's export link (Finviz > API and Exports > Insider trades) with your auth
     token. The token lives in the local secret store and is never sent to the browser or logged.
  2. OpenInsider (free, no account): the latest Form 4 purchases and sales, plus a lookup for each stock you hold.

Every trade is normalised to one shape and tagged `held` when the ticker is in your connected accounts."""
import csv
import io
import logging
import re
import time
from html.parser import HTMLParser
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import httpx

from . import config, secrets

log = logging.getLogger(__name__)
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FerminTerminal/1.0"}
CACHE_SECONDS = 15 * 60
FINVIZ_HOSTS = ("finviz.com", "elite.finviz.com")
# Tried in order when only a token is saved. Finviz moved Elite exports from *.ashx to /export/... in late 2026,
# so the export link copied from your Finviz account page always wins over these guesses.
FINVIZ_GUESSES = (
    "https://elite.finviz.com/export/insidertrading",
    "https://elite.finviz.com/export/insider",
    "https://elite.finviz.com/insidertrading.ashx?export=1",
)
OPENINSIDER = "https://openinsider.com/screener"
_cache: dict = {}


class InsiderError(RuntimeError):
    pass


def _redact(text: str) -> str:
    tok = secrets.get("FINVIZ_AUTH")
    text = re.sub(r"(auth=)[^&\s]+", r"\1•••", str(text))
    return text.replace(tok, "•••") if tok else text


# ---------------- Finviz Elite ----------------
def parse_export_input(raw: str) -> tuple[str, str]:
    """Accept either a bare token or the full export link from Finviz. Returns (token, link_without_token)."""
    raw = raw.strip()
    if not raw:
        raise ValueError("Paste your Finviz export link or auth token")
    if "://" not in raw:
        if not re.fullmatch(r"[A-Za-z0-9_\-]{8,200}", raw):
            raise ValueError("That doesn't look like a Finviz token. Paste the whole export link instead.")
        return raw, ""
    u = urlsplit(raw)
    if u.scheme != "https" or u.hostname not in FINVIZ_HOSTS:
        raise ValueError("The link must be an https://finviz.com or elite.finviz.com address")
    q = parse_qsl(u.query, keep_blank_values=True)
    token = next((v for k, v in q if k.lower() == "auth"), "")
    link = urlunsplit((u.scheme, u.netloc, u.path, urlencode([(k, v) for k, v in q if k.lower() != "auth"]), ""))
    return token, link


def _with_auth(link: str, token: str) -> str:
    u = urlsplit(link)
    q = [(k, v) for k, v in parse_qsl(u.query, keep_blank_values=True) if k.lower() != "auth"] + [("auth", token)]
    return urlunsplit((u.scheme, u.netloc, u.path, urlencode(q), ""))


def _num(s) -> float:
    s = str(s or "").replace("$", "").replace(",", "").replace("+", "").strip()
    try:
        return float(s)
    except ValueError:
        return 0.0


def _kind(text: str) -> str:
    t = (text or "").lower()
    if t.startswith("p") or "buy" in t or "purchase" in t:
        return "buy"
    if t.startswith("s") and "option" not in t or "sale" in t or "sell" in t:
        return "sell"
    if "option" in t or t.startswith("m") or "exercise" in t:
        return "option"
    return "other"


def _pick(row: dict, *names: str) -> str:
    low = {re.sub(r"[^a-z0-9]", "", k.lower()): v for k, v in row.items() if k}
    for n in names:
        v = low.get(re.sub(r"[^a-z0-9]", "", n.lower()))
        if v not in (None, ""):
            return str(v).strip()
    return ""


def parse_finviz_csv(text: str) -> list[dict]:
    if text.lstrip()[:1] == "<":
        raise InsiderError("Finviz answered with a web page instead of a CSV (the token or link isn't accepted)")
    rows = list(csv.DictReader(io.StringIO(text.lstrip("﻿"))))
    if not rows or not _pick(rows[0], "Ticker"):
        raise InsiderError("Finviz's file has no Ticker column. Copy the Insider trades export link again.")
    out = []
    for r in rows:
        tx = _pick(r, "Transaction", "Trade Type", "Type")
        out.append(_trade(
            ticker=_pick(r, "Ticker"), owner=_pick(r, "Owner", "Insider", "Insider Trading", "Name"),
            relationship=_pick(r, "Relationship", "Title"), date=_pick(r, "Date", "Trade Date"),
            filed=_pick(r, "SEC Form 4", "Filing Date", "Filed"), kind=_kind(tx), label=tx,
            price=_num(_pick(r, "Cost", "Price")), shares=_num(_pick(r, "#Shares", "Shares", "Qty")),
            value=_num(_pick(r, "Value ($)", "Value")), owned=_num(_pick(r, "#Shares Total", "Shares Total", "Owned")),
            link=_pick(r, "SEC Form 4 Link", "Link", "URL"), source="Finviz"))
    return out


def finviz_fetch() -> list[dict]:
    token = secrets.get("FINVIZ_AUTH")
    if not token:
        raise InsiderError("Finviz isn't connected")
    saved = secrets.get("FINVIZ_INSIDER_URL")
    links = [saved] if saved else list(FINVIZ_GUESSES)
    last = None
    with httpx.Client(timeout=20, follow_redirects=True, headers=UA) as c:
        for link in links:
            try:
                r = c.get(_with_auth(link, token))
                if r.status_code == 429:
                    raise InsiderError("Finviz rate limit hit (10 requests per 5 seconds). Try again shortly.")
                if r.status_code in (401, 403):
                    raise InsiderError("Finviz refused the token. Check that your Elite subscription is active.")
                r.raise_for_status()
                trades = parse_finviz_csv(r.text)
                if not saved:  # remember the guess that worked
                    secrets.set("FINVIZ_INSIDER_URL", link)
                return trades
            except InsiderError as exc:
                last = exc
                if "rate limit" in str(exc) or "refused" in str(exc):
                    break
            except Exception as exc:
                last = InsiderError(_redact(f"Couldn't reach Finviz: {exc}"))
    if not saved:
        raise InsiderError("Your token was saved, but Finviz's insider export address couldn't be found. "
                           "On Finviz open API and Exports > Insider trades and paste that export link here.")
    raise last or InsiderError("Finviz export failed")


# ---------------- OpenInsider (free) ----------------
class _Table(HTMLParser):
    """Collects the rows of OpenInsider's results table (class="tinytable")."""

    def __init__(self):
        super().__init__()
        self.depth, self.rows, self.row, self.cell, self.href, self.in_cell = 0, [], None, [], "", False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "table" and "tinytable" in (a.get("class") or ""):
            self.depth = 1
        elif self.depth and tag == "table":
            self.depth += 1
        elif self.depth and tag == "tr":
            self.row = []
        elif self.depth and tag in ("td", "th"):
            self.cell, self.href, self.in_cell = [], "", True
        elif self.depth and tag == "a" and self.in_cell and not self.href:
            self.href = a.get("href") or ""

    def handle_endtag(self, tag):
        if not self.depth:
            return
        if tag in ("td", "th") and self.row is not None:
            self.row.append(("".join(self.cell).replace("\xa0", " ").strip(), self.href))
            self.in_cell = False
        elif tag == "tr" and self.row:
            self.rows.append(self.row)
            self.row = None
        elif tag == "table":
            self.depth -= 1

    def handle_data(self, data):
        if self.depth and self.in_cell:
            self.cell.append(data)


def parse_openinsider(html: str) -> list[dict]:
    p = _Table()
    p.feed(html)
    if not p.rows:
        return []
    head = [h for h, _ in p.rows[0]]
    out = []
    for cells in p.rows[1:]:
        r = {head[i]: cells[i][0] for i in range(min(len(head), len(cells)))}
        links = {head[i]: cells[i][1] for i in range(min(len(head), len(cells)))}
        tx = _pick(r, "Trade Type")
        filed_link = _pick(links, "Filing Date", "Filing\xa0Date")
        if filed_link.startswith("/"):
            filed_link = "https://openinsider.com" + filed_link
        out.append(_trade(
            ticker=_pick(r, "Ticker"), owner=_pick(r, "Insider Name", "Insider"), relationship=_pick(r, "Title"),
            date=_pick(r, "Trade Date"), filed=_pick(r, "Filing Date")[:10], kind=_kind(tx), label=tx,
            price=_num(_pick(r, "Price")), shares=_num(_pick(r, "Qty")), value=_num(_pick(r, "Value")),
            owned=_num(_pick(r, "Owned")), company=_pick(r, "Company Name"), link=filed_link, source="OpenInsider"))
    return [t for t in out if t["ticker"]]


def openinsider_fetch(tickers: tuple[str, ...] = ()) -> list[dict]:
    base = {"fd": "30", "xp": "1", "xs": "1", "sortcol": "0", "cnt": "100", "page": "1"}
    queries = [dict(base)] + [dict(base, s=t, fd="180", cnt="25") for t in tickers[:15]]
    out, errors = [], []
    with httpx.Client(timeout=20, follow_redirects=True, headers=UA) as c:
        for q in queries:
            try:
                r = c.get(OPENINSIDER, params=q)
                r.raise_for_status()
                out += parse_openinsider(r.text)
            except Exception as exc:
                errors.append(str(exc))
    if not out and errors:
        raise InsiderError(f"Couldn't reach OpenInsider: {errors[0]}")
    return out


# ---------------- shared ----------------
def _date(s: str) -> str:
    """Finviz writes "Dec 04 '26" or "Dec 05 06:30 PM"; OpenInsider writes ISO. Return YYYY-MM-DD (or the input)."""
    from datetime import date, datetime
    s = (s or "").strip()
    if re.match(r"\d{4}-\d{2}-\d{2}", s):
        return s[:10]
    for fmt in ("%b %d '%y", "%b %d %Y", "%m/%d/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(s, fmt).date().isoformat()
        except ValueError:
            pass
    m = re.match(r"([A-Za-z]{3}) (\d{1,2})", s)
    if m:
        try:
            today = date.today()
            d = datetime.strptime(f"{m[1]} {m[2]} {today.year}", "%b %d %Y").date()
            return (d.replace(year=d.year - 1) if d > today else d).isoformat()
        except ValueError:
            pass
    return s


def _trade(**k) -> dict:
    k["ticker"] = k["ticker"].upper().strip()
    k["date"], k["filed"] = _date(k.get("date", "")), _date(k.get("filed", ""))
    k["value"] = abs(k.get("value") or k.get("price", 0) * k.get("shares", 0))
    k["shares"] = abs(k.get("shares", 0))
    k.setdefault("company", "")
    k["id"] = "|".join(str(k.get(x, "")) for x in ("ticker", "owner", "date", "kind", "shares"))
    return k


def held_symbols() -> list[str]:
    from . import portfolio
    try:
        return [h["symbol"].upper() for h in portfolio.summary()["top_holdings"]
                if re.fullmatch(r"[A-Z.]{1,6}", h["symbol"].upper())]
    except Exception:
        return []


def status() -> dict:
    return {"state": "connected" if secrets.get("FINVIZ_AUTH") else "idle",
            "custom_link": bool(secrets.get("FINVIZ_INSIDER_URL"))}


def save(raw: str) -> dict:
    token, link = parse_export_input(raw)
    if not token:
        if not secrets.get("FINVIZ_AUTH"):
            raise ValueError("That link has no auth= token. In Finviz, copy the export link with your token in it.")
        token = secrets.get("FINVIZ_AUTH")
    secrets.set("FINVIZ_AUTH", token)
    if link:
        secrets.set("FINVIZ_INSIDER_URL", link)
    else:
        secrets.delete("FINVIZ_INSIDER_URL")
    _cache.clear()
    try:
        n = len(finviz_fetch())
        return {**status(), "message": f"Connected. Finviz sent {n} recent insider trades."}
    except InsiderError as exc:
        return {**status(), "message": str(exc), "warning": True}


def disconnect() -> None:
    secrets.delete("FINVIZ_AUTH", "FINVIZ_INSIDER_URL")
    _cache.clear()


def feed(force: bool = False) -> dict:
    """All recent trades, newest first, with your holdings flagged and summarised."""
    held = held_symbols()
    key = tuple(held)
    hit = _cache.get("feed")
    if hit and not force and hit[1] == key and time.time() - hit[0] < CACHE_SECONDS:
        return hit[2]
    trades, source, note = [], "", ""
    if config.env("HUB_OFFLINE") == "1":
        note = "Offline mode"
    else:
        if secrets.get("FINVIZ_AUTH"):
            try:
                trades, source = finviz_fetch(), "Finviz Elite"
            except InsiderError as exc:
                note = f"Finviz: {exc}. Showing free OpenInsider data instead."
        if not source:
            try:
                trades, source = openinsider_fetch(key), "OpenInsider (free)"
            except InsiderError as exc:
                note = (note + " " if note else "") + str(exc)
    seen, uniq = set(), []
    for t in trades:
        if t["id"] in seen:
            continue
        seen.add(t["id"])
        t["held"] = t["ticker"] in held
        uniq.append(t)
    uniq.sort(key=lambda t: (t.get("filed") or t.get("date") or ""), reverse=True)
    out = {"source": source, "note": note.strip(), "connected": bool(secrets.get("FINVIZ_AUTH")),
           "updated": int(time.time()), "held": held, "trades": uniq, "holdings": summarise(uniq, held)}
    _cache["feed"] = (time.time(), key, out)
    return out


def summarise(trades: list[dict], held: list[str]) -> list[dict]:
    """Net insider dollars bought vs sold for each stock you hold that has activity."""
    by = {}
    for t in trades:
        if t["ticker"] not in held or t["kind"] not in ("buy", "sell"):
            continue
        s = by.setdefault(t["ticker"], {"ticker": t["ticker"], "buys": 0, "sells": 0, "bought": 0.0, "sold": 0.0,
                                        "last": ""})
        s["buys" if t["kind"] == "buy" else "sells"] += 1
        s["bought" if t["kind"] == "buy" else "sold"] += t["value"]
        s["last"] = max(s["last"], t.get("filed") or t.get("date") or "")
    for s in by.values():
        s["net"] = round(s["bought"] - s["sold"], 2)
    return sorted(by.values(), key=lambda s: -(s["bought"] + s["sold"]))
