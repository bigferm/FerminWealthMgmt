"""Rolls every account into one net-worth picture."""
import json
import logging
import threading
import time
from collections import defaultdict

from . import connectors, db
from .market.cache import ttl_cache

log = logging.getLogger(__name__)
DISK_KEY = "summary_cache"
DISK_MAX_AGE = 7 * 24 * 3600  # older than a week isn't worth showing, even for a moment

ASSET_LABELS = {"equity": "Stocks", "etf": "Funds & ETFs", "crypto": "Crypto", "cash": "Cash",
                "option": "Options", "bond": "Bonds"}


def refresh() -> None:
    """Accounts changed (or the person pressed Refresh): forget every copy, memory and disk."""
    global _gen
    _gen += 1
    _summary.cache_clear()
    try:
        db.delete_meta(DISK_KEY)
    except Exception:  # no database yet
        pass


_warming = threading.Lock()
_gen = 0  # bumped by refresh(); a computation that started before it must not save its answer


def summary() -> dict:
    """The net-worth picture. On a cold start it answers at once with the last one saved to disk
    (marked "cached_at") while the brokerages are asked for fresh numbers in the background,
    because a Robinhood or Schwab round trip can take many seconds."""
    if _summary.peek() is None and connectors.live_mode():
        saved = _load_saved()
        if saved:
            if _warming.acquire(blocking=False):
                def warm():
                    try:
                        _summary()
                    except Exception:
                        log.exception("background summary failed")
                    finally:
                        _warming.release()
                threading.Thread(target=warm, daemon=True).start()
            return saved
    return _summary()


def fresh_summary() -> dict:
    """Recompute from the sources now, while other callers keep getting the previous answer."""
    started = _gen
    val = _compute()
    if _gen == started:
        _summary.store(val)
    return val


def _load_saved() -> dict | None:
    try:
        raw = db.get_meta(DISK_KEY)
        if not raw:
            return None
        saved = json.loads(raw)
        if time.time() - saved.get("_saved", 0) > DISK_MAX_AGE:
            return None
        out = saved["summary"]
        out["cached_at"] = saved["_saved"]
        return out
    except Exception:
        log.exception("couldn't read the saved summary")
        return None


def _save(s: dict) -> None:
    if not connectors.live_mode() or not s["accounts"] or s["errors"]:
        return  # only remember a complete picture of real accounts
    try:
        db.set_meta(DISK_KEY, json.dumps({"_saved": time.time(), "summary": s}))
    except Exception:
        log.exception("couldn't save the summary")


@ttl_cache(120, stale=30 * 60)
def _summary() -> dict:
    return _compute()


def _compute() -> dict:
    started = _gen
    accounts, txns, errors = connectors.gather()
    assets = sum(a.balance for a in accounts if a.balance > 0)
    liabilities = sum(a.balance for a in accounts if a.balance < 0)
    net = assets + liabilities

    alloc: dict[str, float] = defaultdict(float)
    by_symbol: dict[str, dict] = {}
    invested = day_change = 0.0
    for a in accounts:
        if a.holdings or a.type in ("brokerage", "retirement"):
            alloc["cash"] += a.cash
        elif a.balance > 0:
            alloc["cash"] += a.balance
        for h in a.holdings:
            alloc[h.asset_class] += h.value
            invested += h.value
            day_change += h.value * h.day_change_pct / (100 + h.day_change_pct)
            row = by_symbol.setdefault(h.symbol, {"symbol": h.symbol, "name": h.name, "value": 0.0,
                                                  "cost_basis": 0.0, "quantity": 0.0,
                                                  "day_change_pct": h.day_change_pct, "asset_class": h.asset_class,
                                                  "accounts": [], "account_types": []})
            row["value"] += h.value
            row["cost_basis"] += h.cost_basis
            row["quantity"] += h.quantity
            row["accounts"].append(a.institution)
            row["account_types"].append(a.type)

    top = sorted(by_symbol.values(), key=lambda r: -r["value"])
    for r in top:
        r["weight"] = r["value"] / assets * 100 if assets else 0
        r["gain"] = r["value"] - r["cost_basis"]
        r["gain_pct"] = (r["value"] / r["cost_basis"] - 1) * 100 if r["cost_basis"] else 0
        r["accounts"] = sorted(set(r["accounts"]))
        r["account_types"] = sorted(set(r["account_types"]))
        for k in ("value", "cost_basis", "gain", "gain_pct", "weight"):
            r[k] = round(r[k], 2)

    total_alloc = sum(v for v in alloc.values() if v > 0) or 1
    allocation = [{"key": k, "label": ASSET_LABELS.get(k, k.title()), "value": round(v, 2),
                   "pct": v / total_alloc * 100} for k, v in sorted(alloc.items(), key=lambda kv: -kv[1]) if v > 0]

    by_inst: dict[str, float] = defaultdict(float)
    for a in accounts:
        by_inst[a.institution] += a.balance

    month_out = sum(t.amount for t in txns if t.amount < 0)
    month_in = sum(t.amount for t in txns if t.amount > 0)
    cats: dict[str, float] = defaultdict(float)
    for t in txns:
        if t.amount < 0:
            cats[t.category] += -t.amount

    out = {
        "net_worth": round(net, 2), "assets": round(assets, 2), "liabilities": round(liabilities, 2),
        "invested": round(invested, 2), "day_change": round(day_change, 2),
        "day_change_pct": round(day_change / (invested - day_change) * 100, 2) if invested else 0,
        "accounts": [a.to_dict() for a in accounts],
        "institutions": [{"name": k, "balance": round(v, 2)} for k, v in sorted(by_inst.items(), key=lambda kv: -kv[1])],
        "allocation": allocation, "top_holdings": top,
        "cashflow": {"in": round(month_in, 2), "out": round(month_out, 2), "net": round(month_in + month_out, 2),
                     "categories": [{"name": k, "amount": round(v, 2)} for k, v in sorted(cats.items(), key=lambda kv: -kv[1])]},
        "transactions": [t.to_dict() for t in txns[:100]],
        "errors": errors,
    }
    if _gen == started:
        _save(out)
    return out


def snapshot() -> None:
    s = fresh_summary()
    if not s["accounts"]:
        return  # nothing connected yet
    db.save_snapshot(s["net_worth"], {"assets": s["assets"], "liabilities": s["liabilities"]})
