"""Rolls every account into one net-worth picture."""
from collections import defaultdict

from . import assets as manual_assets, connectors, db
from .market.cache import ttl_cache

ASSET_LABELS = {"equity": "Stocks", "etf": "Funds & ETFs", "crypto": "Crypto", "cash": "Cash",
                "option": "Options", "bond": "Bonds", "manual": "Manual assets"}


@ttl_cache(120)
def _gather():
    return connectors.gather()


def refresh() -> None:
    _gather.cache_clear()
    summary.cache_clear()


@ttl_cache(120)
def summary() -> dict:
    accounts, txns, errors = _gather()
    accounts = [*accounts, *manual_assets.as_accounts()]  # manual items; empty list unless the user added some
    assets = sum(a.balance for a in accounts if a.balance > 0)
    liabilities = sum(a.balance for a in accounts if a.balance < 0)
    net = assets + liabilities

    alloc: dict[str, float] = defaultdict(float)
    by_symbol: dict[str, dict] = {}
    invested = day_change = 0.0
    for a in accounts:
        if a.holdings or a.type in ("brokerage", "retirement"):
            alloc["cash"] += a.cash
        elif a.type == "manual":
            if a.balance > 0:
                alloc["manual"] += a.balance
        elif a.balance > 0:
            alloc["cash"] += a.balance
        for h in a.holdings:
            alloc[h.asset_class] += h.value
            invested += h.value
            day_change += h.value * h.day_change_pct / (100 + h.day_change_pct)
            row = by_symbol.setdefault(h.symbol, {"symbol": h.symbol, "name": h.name, "value": 0.0,
                                                  "cost_basis": 0.0, "quantity": 0.0,
                                                  "day_change_pct": h.day_change_pct, "accounts": []})
            row["value"] += h.value
            row["cost_basis"] += h.cost_basis
            row["quantity"] += h.quantity
            row["accounts"].append(a.institution)

    top = sorted(by_symbol.values(), key=lambda r: -r["value"])
    for r in top:
        r["weight"] = r["value"] / assets * 100 if assets else 0
        r["gain"] = r["value"] - r["cost_basis"]
        r["gain_pct"] = (r["value"] / r["cost_basis"] - 1) * 100 if r["cost_basis"] else 0
        r["accounts"] = sorted(set(r["accounts"]))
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

    return {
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


def snapshot() -> None:
    s = summary()
    if not s["accounts"]:
        return  # nothing connected yet
    db.save_snapshot(s["net_worth"], {"assets": s["assets"], "liabilities": s["liabilities"]})
