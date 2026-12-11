import logging
import threading
import time
from functools import wraps

from .. import config

log = logging.getLogger(__name__)
_refreshing: set[threading.Thread] = set()
_reg_lock = threading.Lock()


def mark_stale(val):
    """Copy of a cached value flagged stale (dict, or list of dicts); others pass through."""
    if isinstance(val, dict):
        return {**val, "stale": True}
    if isinstance(val, list) and val and all(isinstance(x, dict) for x in val):
        return [{**x, "stale": True} for x in val]
    return val


def wait_refreshes(timeout: float = 2.0) -> None:
    """Join in-flight background refreshes (used by tests and shutdown)."""
    with _reg_lock:
        threads = list(_refreshing)
    for t in threads:
        t.join(timeout)


def ttl_cache(seconds: float, good=None, fail_ttl: float | None = None, max_stale: float | None = None):
    """Per-arguments cache with stale-while-revalidate.

    Fresh hit: returned as is. Expired hit that is still within `max_stale`: returned at once
    flagged stale and refreshed in ONE background thread, so callers never block on a cold
    upstream after the first success. `good(value)` tells real data from a fallback: fallbacks
    are cached only `fail_ttl` seconds and never replace a good value (market APIs rate-limit).
    """
    def deco(fn):
        store: dict = {}  # args -> [ts, value, is_good]
        lock = threading.Lock()
        inflight: set = set()

        def run(args):
            ftl = config.CACHE_FAIL_TTL if fail_ttl is None else fail_ttl
            val = fn(*args)
            ok = True if good is None else bool(good(val))
            now = time.time()
            with lock:
                old = store.get(args)
                if not ok and old and old[2]:
                    # keep the last good value, but look again after fail_ttl
                    store[args] = [now - seconds + ftl, old[1], True]
                else:
                    store[args] = [now, val, ok]
            return val

        def refresh_bg(args):
            try:
                run(args)
            except Exception as exc:  # noqa: BLE001
                log.warning("background refresh of %s%r failed: %s", fn.__name__, args, exc)
            finally:
                with lock:
                    inflight.discard(args)
                with _reg_lock:
                    _refreshing.discard(threading.current_thread())

        @wraps(fn)
        def wrapper(*args):
            ftl = config.CACHE_FAIL_TTL if fail_ttl is None else fail_ttl
            ms = config.CACHE_MAX_STALE if max_stale is None else max_stale
            with lock:
                hit = store.get(args)
                age = time.time() - hit[0] if hit else 0
                if hit and age < (seconds if hit[2] else ftl):
                    return hit[1]
                if hit and hit[2] and age < seconds + ms:
                    if args not in inflight:
                        inflight.add(args)
                        t = threading.Thread(target=refresh_bg, args=(args,), daemon=True,
                                             name=f"swr-{fn.__name__}")
                        with _reg_lock:
                            _refreshing.add(t)
                        t.start()
                    return mark_stale(hit[1])
            return run(args)

        def cache_clear():
            with lock:
                store.clear()

        wrapper.cache_clear = cache_clear
        return wrapper
    return deco
