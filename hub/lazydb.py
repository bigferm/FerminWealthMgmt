"""Helper for modules that lazily create their own SQLite tables (hub/db.py stays untouched)."""
import threading
from contextlib import contextmanager

from . import db

_lock = threading.RLock()


@contextmanager
def conn(ddl: str):
    """Yield a committed-on-success connection with `ddl` (CREATE TABLE IF NOT EXISTS ...) applied."""
    with _lock:
        c = db.connect()
        try:
            c.executescript(ddl)
            yield c
            c.commit()
        except Exception:
            c.rollback()
            raise
        finally:
            c.close()
