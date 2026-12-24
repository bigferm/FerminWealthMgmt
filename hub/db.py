"""Tiny SQLite layer. Everything stays on your machine in data/hub.db."""
import json
import sqlite3
import threading
from datetime import datetime, timezone

from . import config

_lock = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    taken_at TEXT NOT NULL,
    net_worth REAL NOT NULL,
    payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS research_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent TEXT NOT NULL,
    created_at TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]',
    pinned INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS agent_runs (
    agent TEXT PRIMARY KEY,
    last_run TEXT,
    status TEXT,
    message TEXT
);
CREATE TABLE IF NOT EXISTS ai_picks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ref TEXT UNIQUE,
    at TEXT NOT NULL,
    side TEXT NOT NULL,
    symbol TEXT NOT NULL,
    reason TEXT NOT NULL,
    paper INTEGER NOT NULL,
    quantity REAL,
    price REAL,
    spy_price REAL
);
"""


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(config.DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init() -> None:
    with _lock, connect() as c:
        c.executescript(SCHEMA)


def purge_sample_data(sample_titles: list[str]) -> None:
    """Once per database: drop net-worth snapshots and research notes made from sample data."""
    with _lock, connect() as c:
        if c.execute("SELECT 1 FROM meta WHERE key = 'sample_purged'").fetchone():
            return
        c.execute("DELETE FROM snapshots")
        c.executemany("DELETE FROM research_notes WHERE title = ?", [(t,) for t in sample_titles])
        c.execute("DELETE FROM agent_runs WHERE message LIKE '%demo%'")
        c.execute("INSERT INTO meta (key, value) VALUES ('sample_purged', '1')")


def get_meta(key: str) -> str | None:
    with connect() as c:
        row = c.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else None


def set_meta(key: str, value: str) -> None:
    with _lock, connect() as c:
        c.execute("INSERT INTO meta (key, value) VALUES (?, ?) "
                  "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, value))


def delete_meta(key: str) -> None:
    with _lock, connect() as c:
        c.execute("DELETE FROM meta WHERE key = ?", (key,))


def save_snapshot(net_worth: float, payload: dict) -> None:
    with _lock, connect() as c:
        c.execute(
            "INSERT INTO snapshots (taken_at, net_worth, payload) VALUES (?, ?, ?)",
            (now_iso(), net_worth, json.dumps(payload)),
        )


def snapshots(limit: int = 365) -> list[dict]:
    with connect() as c:
        rows = c.execute(
            "SELECT taken_at, net_worth FROM snapshots ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
    return [dict(r) for r in reversed(rows)]


def add_note(agent: str, title: str, body: str, tags: list[str] | None = None) -> int:
    with _lock, connect() as c:
        cur = c.execute(
            "INSERT INTO research_notes (agent, created_at, title, body, tags) VALUES (?, ?, ?, ?, ?)",
            (agent, now_iso(), title, body, json.dumps(tags or [])),
        )
        return cur.lastrowid


def notes(agent: str | None = None, limit: int = 50) -> list[dict]:
    q = "SELECT * FROM research_notes"
    args: list = []
    if agent:
        q += " WHERE agent = ?"
        args.append(agent)
    q += " ORDER BY pinned DESC, id DESC LIMIT ?"
    args.append(limit)
    with connect() as c:
        rows = c.execute(q, args).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["tags"] = json.loads(d["tags"])
        d["pinned"] = bool(d["pinned"])
        out.append(d)
    return out


def alerts(limit: int = 30) -> dict:
    """Notes tagged "alert", newest first, plus how many arrived since the Research chapter was last opened."""
    seen = int(get_meta("alerts_seen") or 0)
    with connect() as c:
        rows = c.execute("SELECT * FROM research_notes WHERE tags LIKE '%\"alert\"%' ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    items = []
    for r in rows:
        d = dict(r)
        d["tags"] = json.loads(d["tags"])
        d["pinned"] = bool(d["pinned"])
        items.append(d)
    return {"unread": sum(1 for i in items if i["id"] > seen), "alerts": items}


def mark_alerts_seen() -> None:
    with connect() as c:
        top = c.execute("SELECT COALESCE(MAX(id), 0) FROM research_notes").fetchone()[0]
    set_meta("alerts_seen", str(top))


def set_pinned(note_id: int, pinned: bool) -> None:
    with _lock, connect() as c:
        c.execute("UPDATE research_notes SET pinned = ? WHERE id = ?", (int(pinned), note_id))


def record_run(agent: str, status: str, message: str = "") -> None:
    with _lock, connect() as c:
        c.execute(
            "INSERT INTO agent_runs (agent, last_run, status, message) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(agent) DO UPDATE SET last_run=excluded.last_run, status=excluded.status, message=excluded.message",
            (agent, now_iso(), status, message),
        )


def runs() -> dict[str, dict]:
    with connect() as c:
        rows = c.execute("SELECT * FROM agent_runs").fetchall()
    return {r["agent"]: dict(r) for r in rows}


def add_picks(rows: list[tuple]) -> int:
    """Append to the AI's trade ledger (hub/picks.py). A real trade logged twice is kept once, by ref."""
    with _lock, connect() as c:
        before = c.total_changes
        c.executemany("INSERT INTO ai_picks (ref, at, side, symbol, reason, paper, quantity, price, spy_price) "
                      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(ref) DO NOTHING", rows)
        return c.total_changes - before


def picks() -> list[dict]:
    with connect() as c:
        return [dict(r) for r in c.execute("SELECT * FROM ai_picks ORDER BY datetime(at), id")]
