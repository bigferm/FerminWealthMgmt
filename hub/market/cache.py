import time
from functools import wraps


def ttl_cache(seconds: int):
    """Cache a function's result per-arguments for a while; market APIs rate-limit."""
    def deco(fn):
        store: dict = {}

        @wraps(fn)
        def wrapper(*args):
            hit = store.get(args)
            if hit and time.time() - hit[0] < seconds:
                return hit[1]
            val = fn(*args)
            store[args] = (time.time(), val)
            return val
        wrapper.cache_clear = store.clear
        return wrapper
    return deco
