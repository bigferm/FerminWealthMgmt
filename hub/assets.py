"""Manual assets and liabilities (home, vehicle, private holdings, wallet, loan).

Stored in the lazily-created table `manual_assets`. `as_accounts()` returns them as `Account` objects of
type "manual" so `portfolio.summary()` can fold them into accounts and net worth (only when present).

Value model (all optional, all assumptions the user can edit):
- asset with `growth_pct` (annual %): value compounds from `as_of` to today.
- liability with `apr_pct` and `monthly_payment`: balance amortizes from `as_of` to today, floored at 0.
- otherwise the stored value is used as entered.
"""
import logging
from datetime import date

from . import db
from .connectors.base import Account
from .lazydb import conn

log = logging.getLogger(__name__)

KINDS = {"home": "asset", "vehicle": "asset", "private": "asset", "wallet": "asset", "other_asset": "asset",
         "loan": "liability", "mortgage": "liability", "other_liability": "liability"}
_DDL = """CREATE TABLE IF NOT EXISTS manual_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, value REAL NOT NULL,
    growth_pct REAL, apr_pct REAL, monthly_payment REAL, as_of TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
)"""
FIELDS = ("name", "kind", "value", "growth_pct", "apr_pct", "monthly_payment", "as_of", "notes")


def _validate(d: dict, partial: bool = False) -> dict:
    out = {}
    if not partial:
        missing = [k for k in ("name", "kind", "value") if k not in d]
        if missing:
            raise ValueError(f"missing field(s): {', '.join(missing)}")
    if "name" in d:
        name = str(d["name"]).strip()
        if not name or len(name) > 80:
            raise ValueError("name must be 1-80 characters")
        out["name"] = name
    if "kind" in d:
        if d["kind"] not in KINDS:
            raise ValueError(f"kind must be one of {sorted(KINDS)}")
        out["kind"] = d["kind"]
    if "value" in d:
        try:
            v = float(d["value"])
        except (TypeError, ValueError):
            raise ValueError("value must be a number")
        if not 0 <= v <= 1e12:  # also rejects NaN
            raise ValueError("value must be a non-negative amount (liabilities are entered as the positive amount owed)")
        out["value"] = v
    for k, lo, hi in (("growth_pct", -50, 100), ("apr_pct", 0, 100), ("monthly_payment", 0, 1e9)):
        if k in d:
            if d[k] in (None, ""):
                out[k] = None
                continue
            try:
                v = float(d[k])
            except (TypeError, ValueError):
                raise ValueError(f"{k} must be a number")
            if not lo <= v <= hi:
                raise ValueError(f"{k} must be between {lo} and {hi}")
            out[k] = v
    if "as_of" in d:
        try:
            as_of = date.fromisoformat(str(d["as_of"])[:10])
        except ValueError:
            raise ValueError("as_of must be YYYY-MM-DD")
        if as_of < date(1970, 1, 1):
            raise ValueError("as_of must be 1970-01-01 or later")
        out["as_of"] = as_of.isoformat()
    if "notes" in d:
        out["notes"] = str(d["notes"] or "")[:500]
    return out


def _months_between(a: date, b: date) -> int:
    return max(0, (b.year - a.year) * 12 + (b.month - a.month) - (1 if b.day < a.day else 0))


def current_value(row: dict, today: date | None = None) -> float:
    """Value today (positive number; the sign comes from the kind)."""
    today = today or date.today()
    start = date.fromisoformat(row["as_of"])
    v = float(row["value"])
    if KINDS[row["kind"]] == "asset":
        g = row.get("growth_pct")
        years = max(0, (today - start).days) / 365.25
        return v * (1 + g / 100) ** years if g else v
    pay, apr = row.get("monthly_payment"), row.get("apr_pct") or 0.0
    if not pay:
        return v
    r = apr / 100 / 12
    for _ in range(_months_between(start, today)):
        v = v * (1 + r) - pay
        if v <= 0:
            return 0.0
    return v


def _present(row: dict, today: date | None = None) -> dict:
    cur = current_value(row, today)
    kind_type = KINDS[row["kind"]]
    return {**row, "category": kind_type, "current_value": round(cur, 2),
            "signed_value": round(cur if kind_type == "asset" else -cur, 2),
            "assumptions": {"growth_pct": row["growth_pct"], "apr_pct": row["apr_pct"],
                            "monthly_payment": row["monthly_payment"], "as_of": row["as_of"]}}


def list_all(today: date | None = None) -> list[dict]:
    with conn(_DDL) as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM manual_assets ORDER BY id")]
    return [_present(r, today) for r in rows]


def get(asset_id: int, today: date | None = None) -> dict | None:
    with conn(_DDL) as c:
        r = c.execute("SELECT * FROM manual_assets WHERE id = ?", (asset_id,)).fetchone()
    return _present(dict(r), today) if r else None


def create(data: dict) -> dict:
    d = _validate(data)
    d.setdefault("as_of", date.today().isoformat())
    d.setdefault("notes", "")
    for k in ("growth_pct", "apr_pct", "monthly_payment"):
        d.setdefault(k, None)
    now = db.now_iso()
    with conn(_DDL) as c:
        cur = c.execute(
            "INSERT INTO manual_assets (name, kind, value, growth_pct, apr_pct, monthly_payment, as_of, notes, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", (*[d[k] for k in FIELDS], now, now))
        new_id = cur.lastrowid
    return get(new_id)


def update(asset_id: int, data: dict) -> dict | None:
    d = _validate(data, partial=True)
    if not d:
        return get(asset_id)
    sets = ", ".join(f"{k} = ?" for k in d)
    with conn(_DDL) as c:
        cur = c.execute(f"UPDATE manual_assets SET {sets}, updated_at = ? WHERE id = ?", (*d.values(), db.now_iso(), asset_id))
        if not cur.rowcount:
            return None
    return get(asset_id)


def delete(asset_id: int) -> bool:
    with conn(_DDL) as c:
        return bool(c.execute("DELETE FROM manual_assets WHERE id = ?", (asset_id,)).rowcount)


def totals(today: date | None = None) -> dict:
    items = list_all(today)
    a = sum(i["current_value"] for i in items if i["category"] == "asset")
    l = sum(i["current_value"] for i in items if i["category"] == "liability")
    return {"assets": round(a, 2), "liabilities": round(-l, 2), "net": round(a - l, 2), "count": len(items)}


def as_accounts(today: date | None = None) -> list[Account]:
    """Manual items as Account objects (type 'manual', source 'manual'); liabilities have negative balances.
    Returns [] when none exist or the database is unavailable, so the rollup is unchanged by default."""
    try:
        items = list_all(today)
    except Exception as exc:  # never break the portfolio rollup
        log.warning("manual assets unavailable: %s", exc)
        return []
    return [Account(f"manual-{i['id']}", "Manual", i["name"], "manual", balance_override=i["signed_value"], source="manual")
            for i in items]
