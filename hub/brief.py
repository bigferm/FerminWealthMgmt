"""Weekly Portfolio Brief: a deterministic structured document, optionally with an LLM narrative.

Sections: headline, what changed (net-worth snapshots, day and week moves), top movers, risk flags
(forecast.risk), top 3 advisor plays, upcoming-catalyst placeholders and next actions. The LLM narrative is
added only when credentials exist and never blocks generation. Briefs are stored in the lazily-created
table `briefs`; markdown is rendered from the stored document on demand.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone

from . import advisor, advisor_store, db, disclaimers, forecast, health, portfolio
from .agents import llm
from .lazydb import conn

log = logging.getLogger(__name__)

_DDL = """CREATE TABLE IF NOT EXISTS briefs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, headline TEXT NOT NULL, doc TEXT NOT NULL
)"""
SYSTEM = ("You write a short weekly briefing for one private investor from structured facts. Use only the facts "
          "given plus current news you can verify; do not invent numbers. Educational, not advice: never tell "
          "the user to buy or sell. 120-200 words, plain markdown, no headings.")


def _money(x: float) -> str:
    return f"${x:,.0f}" if abs(x) >= 100 else f"${x:,.2f}"


def _history(now: datetime) -> tuple[list[dict], str]:
    try:
        snaps = db.snapshots()
    except Exception:
        snaps = []
    return snaps, "snapshots"


def _net_worth_change(current: float, snaps: list[dict], now: datetime) -> dict:
    out = {"current": round(current, 2), "week_ago": None, "change": None, "change_pct": None, "since": None,
           "source": "snapshots", "note": ""}
    if not snaps:
        out["note"] = "No net-worth history yet; snapshots accumulate every 6 hours."
        return out
    cutoff = (now - timedelta(days=7)).isoformat()
    older = [s for s in snaps if s["taken_at"] <= cutoff]
    ref = older[-1] if older else snaps[0]
    if not older:
        out["note"] = "Less than a week of history; compared with the earliest snapshot."
    if ref["net_worth"]:
        out.update(week_ago=round(ref["net_worth"], 2), since=ref["taken_at"], change=round(current - ref["net_worth"], 2),
                   change_pct=round((current / ref["net_worth"] - 1) * 100, 2))
    return out


def _week_move(symbol: str, asset_class: str) -> float | None:
    from .market import quotes
    try:
        closes = forecast.closes_of(quotes.history(forecast._live_symbol(symbol, asset_class), "1mo"))
        return round((closes[-1] / closes[-6] - 1) * 100, 2) if len(closes) >= 6 and closes[-6] else None
    except Exception:
        return None


def _movers(summary: dict, n: int = 5, with_week: bool = True) -> list[dict]:
    cls = {h["symbol"]: h.get("asset_class", "equity") for a in summary.get("accounts", []) for h in a.get("holdings") or []}
    tops = summary.get("top_holdings", [])[:15]
    rows = [{"symbol": h["symbol"], "name": h["name"], "weight_pct": h["weight"], "day_pct": h["day_change_pct"],
             "week_pct": _week_move(h["symbol"], cls.get(h["symbol"], "equity")) if with_week else None,
             "value": h["value"]} for h in tops]
    rows.sort(key=lambda r: -abs(r["day_pct"] or 0))
    return rows[:n]


def _risk_flags(inputs: dict | None) -> tuple[list[dict], dict]:
    try:
        inputs = inputs or forecast.load_inputs()
        r = forecast.risk_metrics(inputs["positions"], inputs["histories"], inputs["benchmark"])
    except Exception as exc:
        log.warning("risk metrics unavailable: %s", exc)
        return [], {}
    flags = [{"severity": "warn", "text": w} for w in r.get("warnings", [])]
    metrics = {k: (round(r[k], 2) if isinstance(r.get(k), float) else r.get(k))
               for k in ("volatility_pct", "var95_1m_pct", "top3_weight_pct", "cash_pct", "diversification_score", "beta")}
    if (r.get("volatility_pct") or 0) > 25:
        flags.append({"severity": "warn", "text": f"Portfolio volatility is about {r['volatility_pct']:.0f}% a year on the model's assumptions."})
    return flags, metrics


def _plays(summary: dict) -> list[dict]:
    res = advisor.advise(summary, advisor_store.load_profile())
    return [{"rank": p["rank"], "id": p["id"], "title": p["title"], "why": p["why"], "est_annual_gain": p["est_annual_gain"],
             "effort_minutes": p["effort_minutes"], "risk": p["risk"], "first_step": (p["steps"] or [""])[0]}
            for p in res["plays"][:3]]


def build(summary: dict | None = None, inputs: dict | None = None, now: datetime | None = None,
          snaps: list[dict] | None = None, with_week: bool = True) -> dict:
    """Deterministic brief document (no LLM, no storage)."""
    now = now or datetime.now(timezone.utc)
    summary = summary if summary is not None else portfolio.summary()
    if snaps is None:
        snaps, _ = _history(now)
    empty = not summary.get("accounts")
    nw = _net_worth_change(float(summary.get("net_worth") or 0), snaps, now)
    movers = [] if empty else _movers(summary, with_week=with_week)
    flags, metrics = ([], {}) if empty else _risk_flags(inputs)
    plays = [] if empty else _plays(summary)
    try:
        sync_issues = [i for i in health.overall(summary, now)["issues"]]
    except Exception:
        sync_issues = []

    day = {"change": summary.get("day_change", 0), "change_pct": summary.get("day_change_pct", 0)}
    if empty:
        headline = "Connect an account to get your first Portfolio Brief"
    elif nw["change"] is not None:
        verb = "rose" if nw["change"] >= 0 else "fell"
        headline = f"Net worth {verb} {_money(abs(nw['change']))} ({nw['change_pct']:+.1f}%) to {_money(nw['current'])}"
        if movers and abs(movers[0]["day_pct"] or 0) >= 2:
            headline += f"; {movers[0]['symbol']} moved {movers[0]['day_pct']:+.1f}% today"
    else:
        headline = f"Net worth is {_money(nw['current'])}; history builds from here"

    changes = []
    if nw["change"] is not None:
        changes.append(f"Net worth {nw['change']:+,.0f} ({nw['change_pct']:+.2f}%) vs {nw['since'][:10]}.")
    if not empty:
        changes.append(f"Holdings moved {day['change']:+,.0f} ({day['change_pct']:+.2f}%) today.")
        weekly = [m for m in movers if m["week_pct"] is not None]
        if weekly:
            best, worst = max(weekly, key=lambda m: m["week_pct"]), min(weekly, key=lambda m: m["week_pct"])
            changes.append(f"Week: best {best['symbol']} {best['week_pct']:+.1f}%, weakest {worst['symbol']} {worst['week_pct']:+.1f}%.")
    catalysts = [{"symbol": m["symbol"], "event": "Earnings and filings dates are not connected yet",
                  "date": None, "status": "placeholder"} for m in (summary.get("top_holdings", [])[:5] if not empty else [])]

    actions = []
    for i in sync_issues:
        actions.append(f"Fix {i['connector']}: {i['fix_hint'] or i['message']}")
    for f in flags[:2]:
        actions.append(f"Review: {f['text']}")
    for p in plays:
        actions.append(f"{p['title']} (about {_money(p['est_annual_gain'])}/yr): {p['first_step']}")
    if not empty:
        actions.append("Check earnings dates for your largest holdings (catalyst feed is a placeholder).")

    return {"generated_at": now.isoformat(timespec="seconds"),
            "period": {"start": (now - timedelta(days=7)).date().isoformat(), "end": now.date().isoformat()},
            "headline": headline, "data_source": advisor.data_source_of(summary.get("accounts") or []),
            "what_changed": {"net_worth": nw, "today": day, "items": changes},
            "top_movers": movers, "risk_flags": flags, "risk_metrics": metrics, "top_plays": plays,
            "upcoming_catalysts": catalysts, "next_actions": actions[:7], "sync_issues": sync_issues,
            "narrative": None, "narrative_status": "not requested", **disclaimers.block()}


def _narrative(doc: dict) -> tuple[str | None, str]:
    if doc.get("data_source") == "demo":
        return None, "skipped: sample data (a narrative would present made-up figures as real)"
    if not llm.has_credentials():
        return None, "skipped: no Claude credentials"
    facts = {k: doc[k] for k in ("headline", "what_changed", "top_movers", "risk_flags", "top_plays")}
    try:
        text = llm.research(SYSTEM, "Facts (JSON):\n" + json.dumps(facts, default=str), max_searches=3)
        return (text or None), ("ok" if text else "empty response")
    except Exception as exc:  # never let the LLM break the brief
        log.warning("brief narrative failed: %s", exc)
        return None, f"failed: {exc}"[:200]


def generate(narrative: bool = True, **kw) -> dict:
    """Build, optionally add a narrative, store, and return the brief (with its id)."""
    doc = build(**kw)
    if narrative:
        doc["narrative"], doc["narrative_status"] = _narrative(doc)
    with conn(_DDL) as c:
        cur = c.execute("INSERT INTO briefs (created_at, headline, doc) VALUES (?, ?, ?)",
                        (doc["generated_at"], doc["headline"], json.dumps(doc, default=str)))
        doc["id"] = cur.lastrowid
    return doc


def purge_demo() -> None:
    """Live mode: drop briefs generated from sample data."""
    with conn(_DDL) as c:
        c.execute("DELETE FROM briefs WHERE doc LIKE '%\"data_source\": \"demo\"%'")


def _load(row) -> dict:
    return {**json.loads(row["doc"]), "id": row["id"]}


def latest() -> dict | None:
    with conn(_DDL) as c:
        r = c.execute("SELECT * FROM briefs ORDER BY id DESC LIMIT 1").fetchone()
    return _load(r) if r else None


def get(brief_id: int) -> dict | None:
    with conn(_DDL) as c:
        r = c.execute("SELECT * FROM briefs WHERE id = ?", (brief_id,)).fetchone()
    return _load(r) if r else None


def history(limit: int = 20) -> list[dict]:
    with conn(_DDL) as c:
        return [dict(r) for r in c.execute("SELECT id, created_at, headline FROM briefs ORDER BY id DESC LIMIT ?", (limit,))]


def to_markdown(doc: dict) -> str:
    nw = doc["what_changed"]["net_worth"]
    L = [f"# Portfolio Brief: {doc['period']['start']} to {doc['period']['end']}", "", f"**{doc['headline']}**", ""]
    if doc.get("data_source") == "demo":
        L += ["> **Sample data.** This brief was generated from demo accounts, not your real money.", ""]
    if doc.get("narrative"):
        L += [doc["narrative"], ""]
    L += ["## What changed", ""] + [f"- {i}" for i in doc["what_changed"]["items"]]
    if nw.get("note"):
        L.append(f"- _{nw['note']}_")
    L += ["", "## Top movers", ""]
    L += [f"- **{m['symbol']}** {m['day_pct']:+.1f}% today"
          + (f", {m['week_pct']:+.1f}% this week" if m.get("week_pct") is not None else "") + f" ({m['weight_pct']:.1f}% of assets)"
          for m in doc["top_movers"]] or ["- None"]
    L += ["", "## Risk flags", ""] + ([f"- {f['text']}" for f in doc["risk_flags"]] or ["- None flagged"])
    L += ["", "## Top plays", ""]
    L += [f"{p['rank']}. **{p['title']}** (about {_money(p['est_annual_gain'])}/yr, {p['risk']} risk): {p['first_step']}"
          for p in doc["top_plays"]] or ["- None"]
    L += ["", "## Upcoming catalysts", ""]
    L += [f"- {c['symbol']}: {c['event']}" for c in doc["upcoming_catalysts"]] or ["- None"]
    L += ["", "## Next actions", ""] + ([f"- [ ] {a}" for a in doc["next_actions"]] or ["- None"])
    L += ["", "---", "", *[f"_{d}_  " for d in doc["disclaimers"]], ""]
    return "\n".join(L)
