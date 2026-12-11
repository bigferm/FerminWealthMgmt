"""GET /api/market/status: is market data live, degraded or demo? Feeds the UI badge."""
from fastapi import APIRouter

from . import news, quotes
from .resilience import OPEN

router = APIRouter(prefix="/api/market/status", tags=["market"])

DEGRADED_GRACE_S = 3600  # an open breaker with a success this recent still serves useful stale data


def data_source_status() -> dict:
    import time
    snap = quotes.yahoo.snapshot()
    offline = quotes._yf() is None
    last_ok = snap["last_success_ts"]
    recent_ok = last_ok is not None and time.time() - last_ok < DEGRADED_GRACE_S
    if offline:
        status, message = "demo", "Live market data is off; showing demo data."
    elif snap["state"] == OPEN:
        status = "degraded" if recent_ok else "demo"
        message = ("Market data is delayed; showing the last good values." if recent_ok
                   else "Market data is unreachable; showing demo data.")
    elif snap["state"] == "half_open" or snap["consecutive_failures"] > 0:
        status, message = "degraded", "Market data is unstable; some values may be delayed."
    else:
        status, message = "live", "Live market data."
    feeds = dict(news.feed_status)
    return {"status": status, "badge": {"live": "", "degraded": "DELAYED DATA", "demo": "DEMO DATA"}[status],
            "message": message, "offline": offline, "breaker": snap,
            "last_success_ts": last_ok, "last_failure_ts": snap["last_failure_ts"],
            "news": {"feeds_ok": sum(1 for f in feeds.values() if f["ok"]), "feeds_failed":
                     sorted(k for k, f in feeds.items() if not f["ok"])}}


@router.get("")
def api_status():
    return data_source_status()
