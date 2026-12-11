"""Rule-based alerts with user-editable thresholds. Tables `alert_rules` and `alerts` are created lazily.

`evaluate()` computes candidate alerts from the portfolio summary, net-worth snapshots and sync health,
then records only the new ones:
- *condition* rules (concentration, drift, cash drag, sync, drawdown) fire once while the condition holds,
  are touched (`last_seen`) on later runs, and auto-resolve when it clears, so they can fire again later.
  Dismissing keeps them quiet until they resolve.
- *event* rules (price move per day, large transaction, new high, milestone) fire once per unique key.
"""
from __future__ import annotations

import json
import logging
import statistics
from datetime import date, datetime, timedelta, timezone

from . import db, disclaimers, health, portfolio, rebalance
from .advisor import ASSUMPTIONS, data_source_of
from .lazydb import conn

log = logging.getLogger(__name__)

_DDL = """
CREATE TABLE IF NOT EXISTS alert_rules (key TEXT PRIMARY KEY, enabled INTEGER NOT NULL, threshold REAL);
CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, rule TEXT NOT NULL, dedupe_key TEXT NOT NULL, severity TEXT NOT NULL,
    title TEXT NOT NULL, message TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL,
    last_seen TEXT NOT NULL, dismissed_at TEXT, resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS alerts_key ON alerts (dedupe_key)
"""
SEVERITIES = ("info", "warn", "critical")
_RANK = {"critical": 0, "warn": 1, "info": 2}
CONDITION = {"concentration", "allocation_drift", "cash_drag", "sync_health", "drawdown"}

DEFAULT_RULES = {
    "price_move": {"label": "Big price move", "description": "A holding moved more than this in one day.",
                   "enabled": True, "threshold": 5.0, "unit": "% per day"},
    "concentration": {"label": "Position concentration", "description": "One stock or crypto is more than this share of your assets.",
                      "enabled": True, "threshold": 25.0, "unit": "% of assets"},
    "allocation_drift": {"label": "Allocation drift", "description": "An asset class or symbol is outside its target band (needs targets).",
                         "enabled": True, "threshold": 5.0, "unit": "percentage points"},
    "cash_drag": {"label": "Cash drag", "description": "Idle cash inside investing accounts is above this share.",
                  "enabled": True, "threshold": 20.0, "unit": "% of invested accounts"},
    "sync_health": {"label": "Stale or failed sync", "description": "A connected account has not synced or failed to sync.",
                    "enabled": True, "threshold": None, "unit": ""},
    "large_transaction": {"label": "Large unusual transaction", "description": "A transaction far above your typical size (minimum $500).",
                          "enabled": True, "threshold": 4.0, "unit": "x median transaction"},
    "new_high": {"label": "New net-worth high", "description": "Net worth reached a new all-time high in your history.",
                 "enabled": True, "threshold": 0.0, "unit": "% above previous peak"},
    "drawdown": {"label": "Net-worth drawdown", "description": "Net worth is this far below its peak.",
                 "enabled": True, "threshold": 10.0, "unit": "% below peak"},
    "milestone": {"label": "Net-worth milestone", "description": "Net worth crossed a multiple of this amount.",
                  "enabled": True, "threshold": 100000.0, "unit": "dollars"},
}
MIN_LARGE_TXN = 500.0
MIN_CASH_DRAG = 5000.0


# ----------------------------------------------------------------------------- rules
def get_rules() -> list[dict]:
    with conn(_DDL) as c:
        saved = {r["key"]: r for r in c.execute("SELECT * FROM alert_rules")}
    out = []
    for k, d in DEFAULT_RULES.items():
        s = saved.get(k)
        out.append({"key": k, "label": d["label"], "description": d["description"], "unit": d["unit"],
                    "enabled": bool(s["enabled"]) if s else d["enabled"],
                    "threshold": (s["threshold"] if s and d["threshold"] is not None else d["threshold"]),
                    "default_threshold": d["threshold"]})
    return out


def set_rules(patch: dict) -> list[dict]:
    """patch: {rule_key: {"enabled": bool, "threshold": number}}; ValueError on unknown key or bad value."""
    if not isinstance(patch, dict):
        raise ValueError("body must be an object of rule -> settings")
    current = {r["key"]: r for r in get_rules()}
    updates = {}
    for k, v in patch.items():
        if k not in DEFAULT_RULES:
            raise ValueError(f"unknown rule: {k}")
        if not isinstance(v, dict):
            raise ValueError(f"settings for {k} must be an object")
        enabled = v.get("enabled", current[k]["enabled"])
        if not isinstance(enabled, bool):
            raise ValueError(f"{k}.enabled must be true or false")
        thr = v.get("threshold", current[k]["threshold"])
        if DEFAULT_RULES[k]["threshold"] is None:
            thr = None
        else:
            try:
                thr = float(thr)
            except (TypeError, ValueError):
                raise ValueError(f"{k}.threshold must be a number")
            if not 0 <= thr <= 1e9 or (thr == 0 and k != "new_high"):  # also rejects NaN
                raise ValueError(f"{k}.threshold must be positive")
        updates[k] = (int(enabled), thr)
    with conn(_DDL) as c:
        for k, (e, t) in updates.items():
            c.execute("INSERT INTO alert_rules (key, enabled, threshold) VALUES (?, ?, ?) "
                      "ON CONFLICT(key) DO UPDATE SET enabled = excluded.enabled, threshold = excluded.threshold", (k, e, t))
    return get_rules()


# ----------------------------------------------------------------------------- detectors
def _cand(rule, key, severity, title, message, data=None):
    return {"rule": rule, "key": key, "severity": severity, "title": title, "message": message, "data": data or {}}


def _escalate(value: float, thr: float) -> str:
    return "critical" if value >= 2 * thr else "warn"


def _detect(summary: dict, rules: dict, history: list[float], hrep: dict | None, today: date) -> list[dict]:
    out = []
    accounts = summary.get("accounts", [])
    cls_of = {h["symbol"]: h.get("asset_class", "equity") for a in accounts for h in a.get("holdings") or []}
    tops = summary.get("top_holdings", [])

    r = rules["price_move"]
    if r["enabled"]:
        for h in tops:
            mv = float(h.get("day_change_pct") or 0)
            if abs(mv) >= r["threshold"]:
                out.append(_cand("price_move", f"price_move:{h['symbol']}:{today}", _escalate(abs(mv), r["threshold"]),
                                 f"{h['symbol']} {mv:+.1f}% today",
                                 f"{h['symbol']} moved {mv:+.1f}% today (alert threshold {r['threshold']:g}%). "
                                 f"It is {h.get('weight', 0):.1f}% of your assets.", {"symbol": h["symbol"], "day_change_pct": mv}))

    r = rules["concentration"]
    if r["enabled"]:
        for h in tops:
            if cls_of.get(h["symbol"], "equity") in ("equity", "crypto", "option") and h.get("weight", 0) >= r["threshold"]:
                out.append(_cand("concentration", f"concentration:{h['symbol']}", _escalate(h["weight"], r["threshold"] * 1.5 / 2),
                                 f"{h['symbol']} is {h['weight']:.0f}% of your assets",
                                 f"{h['symbol']} is {h['weight']:.1f}% of your assets (limit {r['threshold']:g}%). "
                                 "A single position can fall sharply without the market moving.", {"symbol": h["symbol"], "weight": h["weight"]}))

    r = rules["allocation_drift"]
    if r["enabled"]:
        d = rebalance.drift(summary, band=r["threshold"])
        for kind, rows in (("class", d["classes"]), ("symbol", d["symbols"])):
            for row in rows:
                if row["status"] != "ok":
                    out.append(_cand("allocation_drift", f"drift:{kind}:{row['key']}", "warn",
                                     f"{row['label']} is {abs(row['drift_pts']):.1f} pts {row['status']} target",
                                     f"{row['label']} is {row['pct']:.1f}% against a {row['target_pct']:.1f}% target "
                                     f"(band {r['threshold']:g} pts). Rebalancing is educational only here.",
                                     {"kind": kind, **row}))

    r = rules["cash_drag"]
    if r["enabled"]:
        inv = [a for a in accounts if a.get("holdings") or a.get("type") in ("brokerage", "retirement")]
        cash = sum(float(a.get("cash") or 0) for a in inv)
        base = sum(float(a["balance"]) for a in inv if a["balance"] > 0)
        if base > 0 and cash >= MIN_CASH_DRAG and cash / base * 100 >= r["threshold"]:
            gap = ASSUMPTIONS["equity_return"] - ASSUMPTIONS["brokerage_cash_apy"]
            out.append(_cand("cash_drag", "cash_drag", "info", f"{cash / base * 100:.0f}% of invested accounts is cash",
                             f"${cash:,.0f} sits as cash in investing accounts ({cash / base * 100:.1f}%, limit {r['threshold']:g}%). "
                             f"Un-swept cash earns about {ASSUMPTIONS['brokerage_cash_apy'] * 100:.1f}% on assumptions; the long-run equity "
                             f"assumption is {ASSUMPTIONS['equity_return'] * 100:.0f}%, a gap of up to ${cash * gap:,.0f}/yr, with risk. Not a prediction.",
                             {"cash": round(cash, 2), "pct": round(cash / base * 100, 2)}))

    if rules["sync_health"]["enabled"] and hrep:
        for c in hrep.get("connectors", []):
            if c["status"] != "ok":
                out.append(_cand("sync_health", f"sync:{c['connector']}", "critical" if c["status"] == "error" else "warn",
                                 f"{c['connector']} sync {c['status']}", f"{c['message']} {c['fix_hint']}".strip(),
                                 {"connector": c["connector"], "status": c["status"]}))

    r = rules["large_transaction"]
    if r["enabled"]:
        recent = [t for t in summary.get("transactions", [])
                  if t["category"] not in ("Income", "Housing") and t["date"] >= (today - timedelta(days=14)).isoformat()]
        allt = [abs(t["amount"]) for t in summary.get("transactions", []) if t["category"] not in ("Income", "Housing")]
        if allt:
            limit = max(MIN_LARGE_TXN, r["threshold"] * statistics.median(allt))
            for t in recent:
                if abs(t["amount"]) >= limit:
                    out.append(_cand("large_transaction", f"txn:{t['date']}:{t['description']}:{t['amount']}:{t['account_id']}", "warn",
                                     f"Large transaction: {t['description']} ${abs(t['amount']):,.0f}",
                                     f"{t['description']} on {t['date']} was ${abs(t['amount']):,.2f}, above ${limit:,.0f} "
                                     f"({r['threshold']:g}x your median).", t))

    nw = float(summary.get("net_worth") or 0)
    r = rules["new_high"]
    if r["enabled"] and len(history) >= 5 and history and nw > 0:
        peak = max(history)
        if peak > 0 and nw >= peak * (1 + r["threshold"] / 100):
            out.append(_cand("new_high", f"new_high:{int(nw // 1000)}", "info", f"New net-worth high: ${nw:,.0f}",
                             f"Net worth reached ${nw:,.0f}, at or above the previous peak of ${peak:,.0f}.", {"net_worth": nw, "previous_peak": peak}))
    r = rules["drawdown"]
    if r["enabled"] and history:
        peak = max(history)
        dd = (peak - nw) / peak * 100 if peak > 0 else 0
        if dd >= r["threshold"]:
            out.append(_cand("drawdown", "drawdown", _escalate(dd, r["threshold"]), f"Net worth is {dd:.1f}% below its peak",
                             f"Net worth is ${nw:,.0f}, {dd:.1f}% below the ${peak:,.0f} peak (threshold {r['threshold']:g}%).",
                             {"net_worth": nw, "peak": peak, "drawdown_pct": round(dd, 2)}))
    r = rules["milestone"]
    if r["enabled"] and r["threshold"] > 0 and nw >= r["threshold"]:
        level = int(nw // r["threshold"] * r["threshold"])
        out.append(_cand("milestone", f"milestone:{level}", "info", f"Net worth passed ${level:,.0f}",
                         f"Net worth is ${nw:,.0f}, past the ${level:,.0f} milestone.", {"level": level, "net_worth": nw}))
    return out


# ----------------------------------------------------------------------------- evaluate / read
def evaluate(summary: dict | None = None, now: datetime | None = None, history: list[float] | None = None,
             health_report: dict | None = None) -> dict:
    """Run every enabled rule, record new alerts, resolve cleared conditions. Returns what happened."""
    now = now or datetime.now(timezone.utc)
    summary = summary if summary is not None else portfolio.summary()
    if history is None:
        try:
            history = [float(s["net_worth"]) for s in db.snapshots()]
        except Exception:
            history = []
    if health_report is None:
        try:
            health_report = health.report(summary, now)
        except Exception as exc:
            log.warning("health report unavailable: %s", exc)
    rules = {r["key"]: r for r in get_rules()}
    cands = _detect(summary, rules, history, health_report, now.date()) if summary.get("accounts") else []
    stamp = now.isoformat(timespec="seconds")
    demo = data_source_of(summary.get("accounts") or []) == "demo"  # tagged so sample alerts can be purged in live mode
    new, touched, resolved = [], 0, 0
    live_keys = {c["key"] for c in cands}
    with conn(_DDL) as c:
        for cd in cands:
            row = c.execute("SELECT id FROM alerts WHERE dedupe_key = ? AND resolved_at IS NULL", (cd["key"],)).fetchone()
            if row:
                c.execute("UPDATE alerts SET last_seen = ?, severity = ?, message = ? WHERE id = ?",
                          (stamp, cd["severity"], cd["message"], row["id"]))
                touched += 1
            else:
                cur = c.execute("INSERT INTO alerts (rule, dedupe_key, severity, title, message, data, created_at, last_seen) "
                                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                                (cd["rule"], cd["key"], cd["severity"], cd["title"], cd["message"],
                                 json.dumps({**cd["data"], **({"demo": True} if demo else {})}), stamp, stamp))
                new.append(cur.lastrowid)
        for row in c.execute("SELECT id, dedupe_key FROM alerts WHERE resolved_at IS NULL AND rule IN (%s)"
                             % ",".join("?" * len(CONDITION)), tuple(CONDITION)).fetchall():
            if row["dedupe_key"] not in live_keys:
                c.execute("UPDATE alerts SET resolved_at = ? WHERE id = ?", (stamp, row["id"]))
                resolved += 1
    return {"evaluated_at": stamp, "candidates": len(cands), "fired": [a for a in list_alerts(include_dismissed=True) if a["id"] in new],
            "touched": touched, "resolved": resolved}


def purge_demo() -> None:
    """Live mode: drop alerts that were raised from sample data so they never look like real findings."""
    with conn(_DDL) as c:
        c.execute("DELETE FROM alerts WHERE data LIKE '%\"demo\": true%'")


def evaluate_safe() -> None:
    """Scheduler entry point: never raises."""
    try:
        res = evaluate()
        if res["fired"]:
            log.info("alerts: %d new", len(res["fired"]))
    except Exception:
        log.exception("alert evaluation failed")


def _row(r) -> dict:
    d = dict(r)
    d["data"] = json.loads(d["data"] or "{}")
    d["dismissed"] = bool(d.pop("dismissed_at"))
    d["resolved"] = bool(d.pop("resolved_at"))
    d.pop("dedupe_key", None)
    return d


def list_alerts(include_dismissed: bool = False, severity: str | None = None, limit: int = 100) -> list[dict]:
    q, args = "SELECT * FROM alerts WHERE resolved_at IS NULL", []
    if not include_dismissed:
        q += " AND dismissed_at IS NULL"
    if severity:
        q += " AND severity = ?"
        args.append(severity)
    with conn(_DDL) as c:
        rows = [_row(r) for r in c.execute(q + " ORDER BY id DESC", args)]
    rows.sort(key=lambda a: _RANK[a["severity"]])
    return rows[:limit]


def dismiss(alert_id: int) -> bool:
    with conn(_DDL) as c:
        return bool(c.execute("UPDATE alerts SET dismissed_at = COALESCE(dismissed_at, ?) WHERE id = ?",
                              (db.now_iso(), alert_id)).rowcount)


def response_meta() -> dict:
    return disclaimers.block("Alerts are informational flags, not recommendations to trade.")
