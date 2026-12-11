"""Target allocation, drift, what-if and tax-lot-lite. Educational only: never executes trades.

Targets live in the lazily-created table `rebalance_targets` (kind 'class' or 'symbol', key, pct).
Class targets are percentages of the investable portfolio as shown in portfolio.summary()["allocation"]
(manual assets are excluded). Symbol targets are percentages of that same total.
Tax estimates reuse the advisor's editable assumptions (cap-gains rate, bracket) and account bucketing.
"""
from __future__ import annotations

from collections import defaultdict

from . import advisor, advisor_store, disclaimers, portfolio
from .lazydb import conn

_DDL = """CREATE TABLE IF NOT EXISTS rebalance_targets (
    kind TEXT NOT NULL, key TEXT NOT NULL, pct REAL NOT NULL, PRIMARY KEY (kind, key)
)"""
DEFAULT_BAND_PTS = 5.0
MIN_TRADE = 50.0
NOTE = "Educational what-if only. Fermin Terminal never places trades."


# ----------------------------------------------------------------------------- targets
def get_targets() -> dict:
    with conn(_DDL) as c:
        rows = c.execute("SELECT kind, key, pct FROM rebalance_targets ORDER BY kind, pct DESC, key").fetchall()
    return {"asset_class": {r["key"]: r["pct"] for r in rows if r["kind"] == "class"},
            "symbol": {r["key"]: r["pct"] for r in rows if r["kind"] == "symbol"}}


def _clean(d, upper: bool) -> dict[str, float]:
    if not isinstance(d, dict):
        raise ValueError("targets must be an object of name -> percent")
    out = {}
    for k, v in d.items():
        try:
            pct = float(v)
        except (TypeError, ValueError):
            raise ValueError(f"target for {k} must be a number")
        if not 0 <= pct <= 100:
            raise ValueError(f"target for {k} must be between 0 and 100")
        key = str(k).strip().upper() if upper else str(k).strip().lower()
        if not key:
            raise ValueError("empty target name")
        out[key] = pct
    return out


def set_targets(asset_class: dict | None = None, symbol: dict | None = None) -> dict:
    """Replace the targets of each kind that is provided ({} clears that kind)."""
    new = {}
    if asset_class is not None:
        cls = _clean(asset_class, upper=False)
        if cls and abs(sum(cls.values()) - 100) > 0.5:
            raise ValueError(f"asset class targets must add up to 100% (got {sum(cls.values()):.1f}%)")
        new["class"] = cls
    if symbol is not None:
        sym = _clean(symbol, upper=True)
        if sum(sym.values()) > 100.5:
            raise ValueError(f"symbol targets add up to {sum(sym.values()):.1f}%, which is over 100%")
        new["symbol"] = sym
    with conn(_DDL) as c:
        for kind, vals in new.items():
            c.execute("DELETE FROM rebalance_targets WHERE kind = ?", (kind,))
            c.executemany("INSERT INTO rebalance_targets (kind, key, pct) VALUES (?, ?, ?)",
                          [(kind, k, v) for k, v in vals.items()])
    return get_targets()


# ----------------------------------------------------------------------------- state
def _state(summary: dict) -> dict:
    """Investable portfolio: class values (incl. cash) and per-symbol positions with taxable split."""
    classes = {a["key"]: float(a["value"]) for a in summary.get("allocation", []) if a["key"] != "manual"}
    syms: dict[str, dict] = {}
    for a in summary.get("accounts", []):
        sheltered = advisor._acct_bucket(a) != "taxable"
        for h in a.get("holdings") or []:
            v = float(h.get("value") or h["quantity"] * h["price"])
            r = syms.setdefault(h["symbol"], {"symbol": h["symbol"], "name": h.get("name", h["symbol"]),
                                              "asset_class": h.get("asset_class", "equity"), "quantity": 0.0,
                                              "value": 0.0, "cost_basis": 0.0, "taxable_value": 0.0, "taxable_cost": 0.0})
            cb = float(h.get("cost_basis") or 0)
            r["quantity"] += float(h["quantity"])
            r["value"] += v
            r["cost_basis"] += cb
            if not sheltered:
                r["taxable_value"] += v
                r["taxable_cost"] += cb
    total = sum(v for v in classes.values() if v > 0)
    return {"classes": classes, "symbols": syms, "total": total}


def _rates() -> dict:
    p = advisor.normalize_profile(advisor_store.load_profile())
    return {"long_term": advisor.ASSUMPTIONS["ltcg_rate"], "short_term": p["tax_bracket"]}


def _sell_tax(pos: dict, dollars: float, rates: dict) -> dict:
    """Estimated tax for selling `dollars` of an aggregated position (average-cost method)."""
    frac = min(1.0, dollars / pos["value"]) if pos["value"] else 0.0
    gain_all = dollars - pos["cost_basis"] * frac
    tf = pos["taxable_value"] / pos["value"] if pos["value"] else 0.0
    gain = gain_all * tf
    flags = ["holding period unknown: estimate shown as a range (all long-term to all short-term)"]
    if pos["cost_basis"] <= 0:
        flags.append("cost basis missing: entire proceeds treated as gain, an upper bound")
    if tf == 0:
        flags = ["sold from tax-sheltered accounts only: no capital gains tax expected"]
    elif tf < 1:
        flags.append(f"{(1 - tf) * 100:.0f}% of this position sits in tax-sheltered accounts and is excluded")
    lo, hi = sorted((gain * rates["long_term"], gain * rates["short_term"]))
    if gain < 0:
        flags.append("realized loss: may offset gains; wash-sale rule applies if rebought within 30 days")
    return {"realized_gain_total": round(gain_all, 2), "taxable_gain": round(gain, 2),
            "taxable_share_pct": round(tf * 100, 1), "est_tax_low": round(lo, 2), "est_tax_high": round(hi, 2),
            "holding_period_known": False, "flags": flags}


def _assumptions(rates: dict) -> dict:
    return {"long_term_rate": rates["long_term"], "short_term_rate": rates["short_term"],
            "cost_method": "average cost per symbol (lot dates are not available)",
            "holding_period": "unknown, so tax is a low-high range", "rates_as_of": advisor.RATES_AS_OF,
            "note": "Rates are editable advisor assumptions, not live figures."}


def _wrap(d: dict) -> dict:
    return {**d, "educational_only": True, "note": NOTE, **disclaimers.block(disclaimers.NO_TRADES, disclaimers.TAX_ESTIMATE)}


# ----------------------------------------------------------------------------- drift
def _drift_rows(values: dict[str, float], targets: dict[str, float], total: float, band: float, labels=None) -> list[dict]:
    rows = []
    for k in sorted(set(values) | set(targets), key=lambda k: -(values.get(k, 0))):
        v = values.get(k, 0.0)
        pct = v / total * 100 if total else 0.0
        t = targets.get(k, 0.0)
        drift = pct - t
        rows.append({"key": k, "label": (labels or {}).get(k, k.title() if k.islower() else k), "value": round(v, 2),
                     "pct": round(pct, 2), "target_pct": t, "drift_pts": round(drift, 2),
                     "dollars_to_target": round(t / 100 * total - v, 2),
                     "status": "ok" if abs(drift) <= band else ("over" if drift > 0 else "under")})
    return rows


def drift(summary: dict | None = None, band: float = DEFAULT_BAND_PTS, targets: dict | None = None) -> dict:
    summary = summary if summary is not None else portfolio.summary()
    targets = targets if targets is not None else get_targets()
    st = _state(summary)
    labels = {a["key"]: a["label"] for a in summary.get("allocation", [])}
    cls = _drift_rows(st["classes"], targets["asset_class"], st["total"], band, labels) if targets["asset_class"] else []
    sym = []
    if targets["symbol"]:
        sv = {s: r["value"] for s, r in st["symbols"].items()}
        sym = [r for r in _drift_rows(sv, targets["symbol"], st["total"], band) if r["key"] in targets["symbol"]]
    worst = max((abs(r["drift_pts"]) for r in [*cls, *sym]), default=0.0)
    return _wrap({"total_value": round(st["total"], 2), "band_pts": band, "targets": targets,
                  "has_targets": bool(cls or sym), "classes": cls, "symbols": sym,
                  "max_abs_drift_pts": round(worst, 2), "needs_rebalance": worst > band,
                  "untargeted_class_note": "With class targets set, any class without a target counts as a 0% target.",
                  "excluded": "Manual assets and liabilities are excluded from rebalancing."})


# ----------------------------------------------------------------------------- what-if
def _concentration(syms: dict[str, float], total: float) -> dict:
    ranked = sorted(syms.items(), key=lambda kv: -kv[1])
    top = ranked[0] if ranked else (None, 0.0)
    hhi = sum((v / total) ** 2 for _, v in ranked) if total else 0.0
    return {"top_symbol": top[0], "top_pct": round(top[1] / total * 100, 2) if total else 0.0,
            "top3_pct": round(sum(v for _, v in ranked[:3]) / total * 100, 2) if total else 0.0,
            "hhi": round(hhi, 4), "positions": len(ranked)}


def _snapshot(classes: dict, syms: dict, total: float) -> dict:
    return {"total": round(total, 2),
            "classes": [{"key": k, "value": round(v, 2), "pct": round(v / total * 100, 2) if total else 0.0}
                        for k, v in sorted(classes.items(), key=lambda kv: -kv[1]) if v > 0.005],
            "concentration": _concentration(syms, total)}


def _price_of(sym: str, st: dict) -> tuple[float, str]:
    pos = st["symbols"].get(sym)
    if pos and pos["quantity"]:
        return pos["value"] / pos["quantity"], pos["asset_class"]
    from .market import quotes
    try:
        price = float(quotes.quotes((sym,))[0]["price"])
    except Exception:
        raise ValueError(f"no price available for {sym}; pick a symbol you hold")
    return price, "crypto" if sym.endswith("-USD") else "equity"


def what_if(summary: dict | None, action: dict, targets: dict | None = None) -> dict:
    """action: {"type": "sell", "symbol": "NVDA", "shares": 5 | "dollars": 1000}
            or {"type": "invest", "amount": 5000, "symbol": "VOO"(optional)}. ValueError on bad input."""
    summary = summary if summary is not None else portfolio.summary()
    targets = targets if targets is not None else get_targets()
    st = _state(summary)
    if not st["total"]:
        raise ValueError("no investable accounts connected")
    classes = defaultdict(float, st["classes"])
    syms = {s: r["value"] for s, r in st["symbols"].items()}
    total, rates = st["total"], _rates()
    kind = str(action.get("type", "")).lower()
    flags, tax, trade = [], None, {}
    before = _snapshot(classes, syms, total)

    def num(name):
        try:
            v = float(action[name])
        except (KeyError, TypeError, ValueError):
            return None
        if not 0 < v <= 1e12:  # also rejects NaN and infinity
            raise ValueError(f"{name} must be a positive amount")
        return v

    if kind == "sell":
        sym = str(action.get("symbol", "")).upper().strip()
        pos = st["symbols"].get(sym)
        if not pos:
            raise ValueError(f"you do not hold {sym or 'that symbol'}")
        if not pos["quantity"] or pos["value"] <= 0:
            raise ValueError(f"{sym} has no quantity or value to sell")
        shares, dollars = num("shares"), num("dollars")
        if (shares is None) == (dollars is None):
            raise ValueError("give exactly one of shares or dollars")
        price = pos["value"] / pos["quantity"]
        dollars = dollars if dollars is not None else shares * price
        shares = dollars / price
        if dollars > pos["value"] + 0.01:
            raise ValueError(f"cannot sell ${dollars:,.2f}: you hold ${pos['value']:,.2f} of {sym}")
        syms[sym] -= dollars
        classes[pos["asset_class"]] -= dollars
        classes["cash"] += dollars  # proceeds stay as cash
        tax = _sell_tax(pos, dollars, rates)
        trade = {"type": "sell", "symbol": sym, "shares": round(shares, 6), "dollars": round(dollars, 2), "price": round(price, 4)}
        flags = [*tax["flags"]]
        flags.append("sale proceeds are assumed to stay in cash; taxes owed are not deducted from the after-state")
    elif kind == "invest":
        amount, sym = num("amount"), str(action.get("symbol") or "").upper().strip()
        if amount is None:
            raise ValueError("amount is required")
        total += amount
        if sym:
            price, cls = _price_of(sym, st)
            syms[sym] = syms.get(sym, 0.0) + amount
            classes[cls] += amount
            trade = {"type": "buy", "symbol": sym, "dollars": round(amount, 2), "shares": round(amount / price, 6), "price": round(price, 4)}
        elif targets["asset_class"]:
            gaps = {k: max(0.0, t / 100 * total - classes.get(k, 0.0)) for k, t in targets["asset_class"].items()}
            need = sum(gaps.values())
            if need <= 0:
                classes["cash"] += amount
                flags.append("no asset class is under target, so the new money stays in cash")
                trade = {"type": "hold_cash", "dollars": round(amount, 2)}
            else:
                alloc = {k: amount * g / need for k, g in gaps.items() if g > 0}
                for k, v in alloc.items():
                    classes[k] += v
                trade = {"type": "buy_underweight_classes", "dollars": round(amount, 2),
                         "by_class": {k: round(v, 2) for k, v in alloc.items()}}
        else:
            raise ValueError("give a symbol, or set asset class targets so new money can go to underweight classes")
        flags.append("invested dollars are assumed to be new money, not taken from existing cash")
    else:
        raise ValueError("type must be 'sell' or 'invest'")

    after = _snapshot(classes, syms, total)
    out = {"action": trade, "before": before, "after": after,
           "change": {"top_pct": round(after["concentration"]["top_pct"] - before["concentration"]["top_pct"], 2),
                      "hhi": round(after["concentration"]["hhi"] - before["concentration"]["hhi"], 4)},
           "tax": tax, "flags": flags, "assumptions": _assumptions(rates)}
    if targets["asset_class"]:
        ap = {k: v / total * 100 for k, v in classes.items()}
        bp = {k: v / st["total"] * 100 for k, v in st["classes"].items()}
        keys = set(targets["asset_class"]) | set(ap) | set(bp)
        out["drift"] = [{"key": k, "target_pct": targets["asset_class"].get(k, 0.0),
                         "before_drift_pts": round(bp.get(k, 0) - targets["asset_class"].get(k, 0), 2),
                         "after_drift_pts": round(ap.get(k, 0) - targets["asset_class"].get(k, 0), 2)} for k in sorted(keys)]
    return _wrap(out)


# ----------------------------------------------------------------------------- plan
def _trades(rows: list[dict], st: dict, rates: dict, by_symbol: bool, targets: dict) -> list[dict]:
    trades = []
    sells = [r for r in rows if r["dollars_to_target"] <= -MIN_TRADE]
    buys = [r for r in rows if r["dollars_to_target"] >= MIN_TRADE]
    for r in sells:
        amt = -r["dollars_to_target"]
        if by_symbol:
            pos = st["symbols"].get(r["key"])
            holders = [pos] if pos else []
        else:
            holders = sorted((p for p in st["symbols"].values() if p["asset_class"] == r["key"]), key=lambda p: -p["value"])
        pool = sum(p["value"] for p in holders)
        if not holders or not pool:
            trades.append({"action": "reduce", "target": r["key"], "dollars": round(amt, 2),
                           "note": "Reduce this bucket (for example by directing new cash elsewhere)."})
            continue
        for p in holders:
            d = min(p["value"], amt * p["value"] / pool)
            if d < 1:
                continue
            trades.append({"action": "sell", "symbol": p["symbol"], "asset_class": p["asset_class"], "dollars": round(d, 2),
                           "shares": round(d / (p["value"] / p["quantity"]), 4) if p["quantity"] else None,
                           "est_tax": {k: v for k, v in _sell_tax(p, d, rates).items() if k in ("taxable_gain", "est_tax_low", "est_tax_high", "flags")}})
    for r in buys:
        trades.append({"action": "buy", **({"symbol": r["key"]} if by_symbol else {"asset_class": r["key"]}),
                       "dollars": round(r["dollars_to_target"], 2),
                       **({} if by_symbol else {"note": "Pick the fund or holding yourself; this only sizes the gap."})})
    return trades


def plan(summary: dict | None = None, band: float = DEFAULT_BAND_PTS, contribution: float = 0.0,
         targets: dict | None = None) -> dict:
    """Suggested buys and sells that would return the portfolio to target. `contribution` is new money."""
    summary = summary if summary is not None else portfolio.summary()
    targets = targets if targets is not None else get_targets()
    st = _state(summary)
    rates = _rates()
    total = st["total"] + max(0.0, contribution)
    labels = {a["key"]: a["label"] for a in summary.get("allocation", [])}
    out = {"total_value": round(st["total"], 2), "contribution": contribution, "band_pts": band,
           "has_targets": bool(targets["asset_class"] or targets["symbol"]), "class_trades": [], "symbol_trades": [],
           "assumptions": _assumptions(rates)}
    if targets["asset_class"]:
        rows = _drift_rows(st["classes"], targets["asset_class"], total, band, labels)
        out["class_trades"] = _trades(rows, st, rates, False, targets)
    if targets["symbol"]:
        sv = {s: r["value"] for s, r in st["symbols"].items()}
        rows = [r for r in _drift_rows(sv, targets["symbol"], total, band) if r["key"] in targets["symbol"]]
        out["symbol_trades"] = _trades(rows, st, rates, True, targets)
    if not out["has_targets"]:
        out["message"] = "Set target allocations first (PUT /api/rebalance/targets)."
    all_trades = [*out["class_trades"], *out["symbol_trades"]]
    out["totals"] = {"sell_dollars": round(sum(t["dollars"] for t in all_trades if t["action"] in ("sell", "reduce")), 2),
                     "buy_dollars": round(sum(t["dollars"] for t in all_trades if t["action"] == "buy"), 2),
                     "est_tax_low": round(sum(t.get("est_tax", {}).get("est_tax_low", 0) for t in all_trades), 2),
                     "est_tax_high": round(sum(t.get("est_tax", {}).get("est_tax_high", 0) for t in all_trades), 2)}
    out["tips"] = ["Direct new contributions and dividends to underweight buckets first to avoid selling.",
                   "Prefer trading inside retirement accounts, where there is no capital gains tax.",
                   "Class and symbol trades are two views of the same goal; do not do both."]
    return _wrap(out)


# ----------------------------------------------------------------------------- tax lots (lite)
def lots(summary: dict | None = None) -> dict:
    """Per-position unrealized gain/loss by account plus harvest candidates (from the advisor's tax-loss rule).
    Lot purchase dates are not available, so positions use average cost and holding period is 'unknown'."""
    summary = summary if summary is not None else portfolio.summary()
    rows = []
    for a in summary.get("accounts", []):
        taxable = advisor._acct_bucket(a) == "taxable"
        for h in a.get("holdings") or []:
            v = float(h.get("value") or h["quantity"] * h["price"])
            cb = float(h.get("cost_basis") or 0)
            rows.append({"symbol": h["symbol"], "account_id": a["id"], "account": f"{a['institution']} {a['name']}",
                         "taxable": taxable, "asset_class": h.get("asset_class", "equity"), "quantity": h["quantity"],
                         "value": round(v, 2), "cost_basis": round(cb, 2),
                         "avg_cost": round(cb / h["quantity"], 4) if h["quantity"] else None,
                         "unrealized_gain": round(v - cb, 2) if cb else None,
                         "gain_pct": round((v / cb - 1) * 100, 2) if cb else None, "holding_period": "unknown"})
    rows.sort(key=lambda r: (r["unrealized_gain"] if r["unrealized_gain"] is not None else 0))
    tax_rows = [r for r in rows if r["taxable"] and r["unrealized_gain"] is not None]
    res = advisor.advise(summary, advisor_store.load_profile())
    play = next((p for p in res["plays"] if p["id"] == "tax-loss-harvest"), None)
    by_sym = defaultdict(list)
    for r in tax_rows:
        by_sym[r["symbol"]].append(r["account"])
    cands = []
    if play:
        for pos in play.get("positions", []):
            cands.append({**pos, "accounts": sorted(set(by_sym.get(pos["symbol"], [])))})
    return _wrap({
        "positions": rows,
        "totals": {"unrealized_gains": round(sum(r["unrealized_gain"] for r in tax_rows if r["unrealized_gain"] > 0), 2),
                   "unrealized_losses": round(sum(r["unrealized_gain"] for r in tax_rows if r["unrealized_gain"] < 0), 2),
                   "taxable_positions": len(tax_rows)},
        "harvest_candidates": cands,
        "harvest": ({"est_tax_saving": play["est_annual_gain"], "steps": play["steps"], "caveat": play["caveat"],
                     "assumptions": play["assumptions"]} if play else None),
        "caveats": ["Positions use average cost; real tax lots and purchase dates are not available.",
                    "Harvest candidates come from the advisor's tax-loss rule (taxable accounts only)."],
        "rates_as_of": advisor.RATES_AS_OF})
