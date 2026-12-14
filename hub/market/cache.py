import logging
import threading
import time
from functools import wraps

log = logging.getLogger(__name__)


def ttl_cache(seconds: int, stale: int = 0):
    """Cache a function's result per-arguments for a while; market APIs rate-limit.

    - Single flight: when several requests ask for the same cold key at once (the app's first paint
      fires a handful), only one of them does the slow fetch and the rest wait for its answer.
    - Stale while revalidate: for `stale` seconds after the TTL runs out, callers get the previous
      value at once while one background thread fetches the new one.
    """
    def deco(fn):
        store: dict = {}
        locks: dict = {}
        refreshing: set = set()
        guard = threading.Lock()
        gen = [0]  # bumped by cache_clear, so a fetch that started before a clear can't store old data

        def lock_for(args):
            with guard:
                return locks.setdefault(args, threading.Lock())

        def fetch(args):
            started = gen[0]
            val = fn(*args)
            if gen[0] == started:
                store[args] = (time.time(), val)
            return val

        def revalidate(args):
            try:
                with lock_for(args):
                    fetch(args)
            except Exception:
                log.exception("background refresh of %s failed", fn.__name__)
            finally:
                with guard:
                    refreshing.discard(args)

        @wraps(fn)
        def wrapper(*args):
            hit = store.get(args)
            if hit:
                age = time.time() - hit[0]
                if age < seconds:
                    return hit[1]
                if age < seconds + stale:
                    with guard:
                        start = args not in refreshing
                        refreshing.add(args)
                    if start:
                        threading.Thread(target=revalidate, args=(args,), daemon=True).start()
                    return hit[1]
            with lock_for(args):
                hit = store.get(args)  # another caller may have filled it while we waited
                if hit and time.time() - hit[0] < seconds:
                    return hit[1]
                return fetch(args)

        def cache_clear():
            gen[0] += 1
            store.clear()

        def put(value, *args):
            """Store a value computed elsewhere as the fresh answer for these arguments."""
            store[args] = (time.time(), value)

        def peek(*args):
            """The cached value for these arguments however old, or None. Never fetches."""
            hit = store.get(args)
            return hit[1] if hit else None

        wrapper.cache_clear = cache_clear
        wrapper.peek = peek
        wrapper.store = put
        return wrapper
    return deco
