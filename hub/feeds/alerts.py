"""Alert rules checked on every price tick.

Kinds:
  move   - day change reaches +/- value %       (symbol "*" = every streamed symbol)
  above  - price rises through value
  below  - price falls through value
  spike  - price moves value % within the last few minutes
Each rule fires once, then re-arms when the condition clears (moves re-arm the next day).
"""
import threading
import time
from datetime import date

from .. import config, db

_lock = threading.Lock()
KINDS = ("move", "above", "below", "spike")
SPIKE_WINDOW = 300  # seconds

SCHEMA = """
CREATE TABLE IF NOT EXISTS feed_alert_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    kind TEXT NOT NULL,
    value REAL NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS feed_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER,
    symbol TEXT NOT NULL,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    price REAL NOT NULL,
    change_pct REAL NOT NULL,
    created_at TEXT NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0
);
"""

_ready = False
_armed: dict[tuple, object] = {}       # (rule_id, symbol) -> state that blocks re-firing
_rules_cache: tuple[float, list] = (0.0, [])
_ticks: dict[str, list[tuple[float, float]]] = {}   # recent (ts, price) for spike checks
_listeners: list = []                  # callables(alert) for the live stream


def init() -> None:
    global _ready
    if _ready:
        return
    with _lock, db.connect() as c:
        c.executescript(SCHEMA)
        if not c.execute("SELECT 1 FROM feed_alert_rules LIMIT 1").fetchone():
            default = float(config.env("FEED_ALERT_MOVE_PCT", "3") or 3)
            c.execute("INSERT INTO feed_alert_rules (symbol, kind, value, note, created_at) VALUES (?,?,?,?,?)",
                      ("*", "move", default, "Any watchlist or holding moves this much today", db.now_iso()))
    _ready = True


def rules() -> list[dict]:
    init()
    with db.connect() as c:
        return [dict(r) | {"enabled": bool(r["enabled"])}
                for r in c.execute("SELECT * FROM feed_alert_rules ORDER BY id").fetchall()]


def _cached_rules() -> list[dict]:
    global _rules_cache
    if time.time() - _rules_cache[0] > 5:
        _rules_cache = (time.time(), [r for r in rules() if r["enabled"]])
    return _rules_cache[1]


def add_rule(symbol: str, kind: str, value: float, note: str = "") -> dict:
    symbol = symbol.strip().upper()[:15]
    if kind not in KINDS:
        raise ValueError(f"kind must be one of {', '.join(KINDS)}")
    if not symbol or (symbol == "*" and kind not in ("move", "spike")):
        raise ValueError("pick a ticker (\"*\" only works for move and spike alerts)")
    if value <= 0:
        raise ValueError("value must be positive")
    init()
    with _lock, db.connect() as c:
        cur = c.execute("INSERT INTO feed_alert_rules (symbol, kind, value, note, created_at) VALUES (?,?,?,?,?)",
                        (symbol, kind, float(value), note[:200], db.now_iso()))
        rid = cur.lastrowid
    _invalidate()
    return next(r for r in rules() if r["id"] == rid)


def set_enabled(rule_id: int, enabled: bool) -> None:
    init()
    with _lock, db.connect() as c:
        c.execute("UPDATE feed_alert_rules SET enabled = ? WHERE id = ?", (int(enabled), rule_id))
    _invalidate()


def delete_rule(rule_id: int) -> None:
    init()
    with _lock, db.connect() as c:
        c.execute("DELETE FROM feed_alert_rules WHERE id = ?", (rule_id,))
    _invalidate()


def _invalidate() -> None:
    global _rules_cache
    _rules_cache = (0.0, [])
    _armed.clear()


def history(limit: int = 100, unseen_only: bool = False) -> list[dict]:
    init()
    q = "SELECT * FROM feed_alerts" + (" WHERE seen = 0" if unseen_only else "") + " ORDER BY id DESC LIMIT ?"
    with db.connect() as c:
        return [dict(r) | {"seen": bool(r["seen"])} for r in c.execute(q, (limit,)).fetchall()]


def mark_seen() -> None:
    init()
    with _lock, db.connect() as c:
        c.execute("UPDATE feed_alerts SET seen = 1 WHERE seen = 0")


def _fire(rule: dict, sym: str, row: dict, message: str) -> dict:
    with _lock, db.connect() as c:
        cur = c.execute("INSERT INTO feed_alerts (rule_id, symbol, kind, message, price, change_pct, created_at) "
                        "VALUES (?,?,?,?,?,?,?)",
                        (rule["id"], sym, rule["kind"], message, row["price"], row["change_pct"], db.now_iso()))
        alert = {"id": cur.lastrowid, "rule_id": rule["id"], "symbol": sym, "kind": rule["kind"],
                 "message": message, "price": row["price"], "change_pct": row["change_pct"],
                 "created_at": db.now_iso(), "seen": False}
    for fn in list(_listeners):
        fn(alert)
    return alert


def check(sym: str, row: dict) -> list[dict]:
    """Run every enabled rule against one tick. Returns the alerts it fired."""
    init()
    now, price, chg = row.get("ts") or time.time(), row["price"], row["change_pct"]
    ticks = _ticks.setdefault(sym, [])
    ticks.append((now, price))
    while ticks and now - ticks[0][0] > SPIKE_WINDOW:
        ticks.pop(0)
    fired = []
    for r in _cached_rules():
        if r["symbol"] not in ("*", sym):
            continue
        key, v = (r["id"], sym), r["value"]
        if r["kind"] == "move":
            if abs(chg) >= v and _armed.get(key) != date.today():
                _armed[key] = date.today()
                word = "up" if chg > 0 else "down"
                fired.append(_fire(r, sym, row, f"{sym} is {word} {abs(chg):.2f}% today at {price:,.2f}"))
        elif r["kind"] in ("above", "below"):
            hit = price >= v if r["kind"] == "above" else price <= v
            if hit and not _armed.get(key):
                _armed[key] = True
                fired.append(_fire(r, sym, row, f"{sym} {'rose above' if r['kind'] == 'above' else 'fell below'} "
                                                f"{v:,.2f} (now {price:,.2f})"))
            elif not hit:
                _armed.pop(key, None)
        elif r["kind"] == "spike" and len(ticks) > 1:
            base = ticks[0][1]
            move = (price / base - 1) * 100 if base else 0
            last = _armed.get(key)
            if abs(move) >= v and not (isinstance(last, float) and now - last < SPIKE_WINDOW):
                _armed[key] = now
                fired.append(_fire(r, sym, row, f"{sym} moved {move:+.2f}% in {int((now - ticks[0][0]) / 60) or 1} min "
                                                f"to {price:,.2f}"))
    return fired
