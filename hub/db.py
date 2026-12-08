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
CREATE TABLE IF NOT EXISTS briefs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent TEXT NOT NULL,
    created_at TEXT NOT NULL,
    markdown TEXT NOT NULL,
    sources TEXT NOT NULL DEFAULT '[]',
    model TEXT NOT NULL DEFAULT '',
    file TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS agent_runs (
    agent TEXT PRIMARY KEY,
    last_run TEXT,
    status TEXT,
    message TEXT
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
        cols = {r["name"] for r in c.execute("PRAGMA table_info(research_notes)")}
        if "brief_id" not in cols:
            c.execute("ALTER TABLE research_notes ADD COLUMN brief_id INTEGER")


def purge_sample_data(sample_titles: list[str]) -> None:
    """Once per database: drop net-worth snapshots and research notes made from sample data."""
    with _lock, connect() as c:
        if c.execute("SELECT 1 FROM meta WHERE key = 'sample_purged'").fetchone():
            return
        c.execute("DELETE FROM snapshots")
        c.executemany("DELETE FROM research_notes WHERE title = ?", [(t,) for t in sample_titles])
        c.execute("DELETE FROM agent_runs WHERE message LIKE '%demo%'")
        c.execute("DELETE FROM briefs WHERE model = 'demo'")
        c.execute("INSERT INTO meta (key, value) VALUES ('sample_purged', '1')")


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


def add_note(agent: str, title: str, body: str, tags: list[str] | None = None,
             brief_id: int | None = None) -> int:
    with _lock, connect() as c:
        cur = c.execute(
            "INSERT INTO research_notes (agent, created_at, title, body, tags, brief_id) VALUES (?, ?, ?, ?, ?, ?)",
            (agent, now_iso(), title, body, json.dumps(tags or []), brief_id),
        )
        return cur.lastrowid


def add_brief(agent: str, markdown: str, sources: list[str], model: str = "") -> int:
    with _lock, connect() as c:
        cur = c.execute(
            "INSERT INTO briefs (agent, created_at, markdown, sources, model) VALUES (?, ?, ?, ?, ?)",
            (agent, now_iso(), markdown, json.dumps(sources), model),
        )
        return cur.lastrowid


def set_brief_file(brief_id: int, path: str) -> None:
    with _lock, connect() as c:
        c.execute("UPDATE briefs SET file = ? WHERE id = ?", (path, brief_id))


def briefs(agent: str | None = None, limit: int = 30) -> list[dict]:
    q = "SELECT id, agent, created_at, model, file, substr(markdown, 1, 280) AS preview FROM briefs"
    args: list = []
    if agent:
        q += " WHERE agent = ?"
        args.append(agent)
    q += " ORDER BY id DESC LIMIT ?"
    args.append(limit)
    with connect() as c:
        return [dict(r) for r in c.execute(q, args).fetchall()]


def brief(brief_id: int) -> dict | None:
    with connect() as c:
        r = c.execute("SELECT * FROM briefs WHERE id = ?", (brief_id,)).fetchone()
    if not r:
        return None
    d = dict(r)
    d["sources"] = json.loads(d["sources"])
    return d


def recent_titles(agent: str, limit: int = 10) -> list[str]:
    with connect() as c:
        rows = c.execute("SELECT title FROM research_notes WHERE agent = ? ORDER BY id DESC LIMIT ?",
                         (agent, limit)).fetchall()
    return [r["title"] for r in rows]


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
