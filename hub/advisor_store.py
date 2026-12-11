"""Persistence for the advisor profile. Lazily creates its own table; hub/db.py is untouched."""
import json
import threading

from . import db

_lock = threading.Lock()
_DDL = """CREATE TABLE IF NOT EXISTS advisor_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
)"""


def _ensure(conn) -> None:
    conn.execute(_DDL)


def load_profile() -> dict:
    """Raw stored profile (possibly empty). Defaults are applied by advisor.normalize_profile."""
    with _lock:
        conn = db.connect()
        try:
            _ensure(conn)
            row = conn.execute("SELECT data FROM advisor_profile WHERE id = 1").fetchone()
        finally:
            conn.close()
    if not row:
        return {}
    try:
        data = json.loads(row["data"])
    except (ValueError, TypeError):
        return {}
    return data if isinstance(data, dict) else {}


def save_profile(profile: dict) -> dict:
    """Replace the stored profile."""
    with _lock:
        conn = db.connect()
        try:
            _ensure(conn)
            conn.execute(
                "INSERT INTO advisor_profile (id, data, updated_at) VALUES (1, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
                (json.dumps(profile), db.now_iso()))
            conn.commit()
        finally:
            conn.close()
    return profile


def update_profile(patch: dict) -> dict:
    """Merge `patch` into the stored profile; returns the merged raw profile."""
    merged = {**load_profile(), **patch}
    return save_profile(merged)


def clear_profile() -> None:
    with _lock:
        conn = db.connect()
        try:
            _ensure(conn)
            conn.execute("DELETE FROM advisor_profile WHERE id = 1")
            conn.commit()
        finally:
            conn.close()
