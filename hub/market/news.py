"""Headline wire from free RSS feeds. Add or remove feeds here."""
import logging
import time
from concurrent.futures import ThreadPoolExecutor, wait
import json
import threading
from calendar import timegm

from .. import config, db
from .cache import ttl_cache

log = logging.getLogger(__name__)

FEEDS = {
    # Reuters closed its public feed and finance.yahoo.com/news/rssindex now 404s (checked 2026-12-10);
    # both replacements were fetched and checked as valid RSS.
    "Bloomberg Markets": "https://feeds.bloomberg.com/markets/news.rss",
    "CNBC Markets": "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258",
    "MarketWatch": "https://feeds.content.dowjones.io/public/rss/mw_topstories",
    "WSJ Markets": "https://feeds.content.dowjones.io/public/rss/RSSMarketsMain",
    "Yahoo Finance": "https://feeds.finance.yahoo.com/rss/2.0/headline?s=%5EGSPC&region=US&lang=en-US",
    "Seeking Alpha": "https://seekingalpha.com/market_currents.xml",
    "Federal Reserve": "https://www.federalreserve.gov/feeds/press_all.xml",
}

DEMO = [
    ("WSJ Markets", "Stocks edge higher as investors weigh Fed path into year-end"),
    ("CNBC Markets", "Chipmakers lead Nasdaq as AI spending forecasts climb"),
    ("Bloomberg Markets", "Treasury yields slip after softer-than-expected jobs data"),
    ("MarketWatch", "Five dividend stocks yielding over 4% that analysts still like"),
    ("Federal Reserve", "Federal Reserve issues FOMC statement"),
    ("Yahoo Finance", "Bitcoin steadies near record as ETF inflows continue"),
    ("Seeking Alpha", "Small caps outperform as rate-cut bets build"),
]


FEED_TIMEOUT = 8      # seconds one feed may take
WIRE_DEADLINE = 3.5   # the wire answers with whatever arrived by then; stragglers join on the next refresh
DISK_KEY = "news_wire"


def _fetch_feed(source: str, url: str) -> list[dict]:
    import feedparser
    import httpx
    try:
        r = httpx.get(url, timeout=FEED_TIMEOUT, follow_redirects=True,
                      headers={"User-Agent": "Mozilla/5.0 (local finance hub)"})
        r.raise_for_status()
        feed = feedparser.parse(r.content)
    except Exception as exc:
        log.warning("feed %s failed: %s", source, exc)
        return []
    out = []
    for e in feed.entries[:15]:
        ts = e.get("published_parsed") or e.get("updated_parsed")
        out.append({"source": source, "title": e.get("title", "").strip(),
                    "link": e.get("link", ""), "ts": timegm(ts) if ts else 0})
    return out


_pool = ThreadPoolExecutor(max_workers=len(FEEDS), thread_name_prefix="feed")


@ttl_cache(600, stale=6 * 3600)
def _fresh_wire() -> list[dict]:
    """Every feed, fetched side by side (not one after another) and cached once for all callers."""
    items: list[dict] = []
    if config.env("HUB_OFFLINE") != "1":
        try:
            import feedparser  # noqa: F401
            jobs = [_pool.submit(_fetch_feed, src, url) for src, url in FEEDS.items()]
            done, late = wait(jobs, timeout=WIRE_DEADLINE)
            for job in done:
                items.extend(job.result())
            if late and not items:  # nothing yet: better to wait for real headlines than show samples
                done, late = wait(late, timeout=FEED_TIMEOUT + 1)
                for job in done:
                    items.extend(job.result())
            if late and items:
                threading.Thread(target=_merge_late, args=(late, list(items)), daemon=True).start()
        except ImportError:
            pass
    if items:
        items.sort(key=lambda x: x["ts"], reverse=True)
        try:
            db.set_meta(DISK_KEY, json.dumps(items))
        except Exception:
            pass
        return items
    if not items:
        now = int(time.time())
        items = [{"source": s, "title": t, "link": "", "ts": now - i * 900}
                 for i, (s, t) in enumerate(DEMO)]
    items.sort(key=lambda x: x["ts"], reverse=True)
    return items


def _merge_late(late, items: list[dict]) -> None:
    """Fold feeds that missed the deadline into the wire once they arrive."""
    done, _ = wait(late, timeout=FEED_TIMEOUT + 1)
    extra = [x for job in done for x in job.result()]
    if extra and _fresh_wire.peek() is not None:
        merged = sorted(items + extra, key=lambda x: x["ts"], reverse=True)
        _fresh_wire.store(merged)
        try:
            db.set_meta(DISK_KEY, json.dumps(merged))
        except Exception:
            pass


_warming = threading.Lock()


def _wire() -> list[dict]:
    """On a cold start, answer with the headlines saved last time while the feeds are fetched."""
    if _fresh_wire.peek() is None and config.env("HUB_OFFLINE") != "1":
        try:
            saved = json.loads(db.get_meta(DISK_KEY) or "null")
        except Exception:
            saved = None
        if saved:
            if _warming.acquire(blocking=False):
                def warm():
                    try:
                        _fresh_wire()
                    finally:
                        _warming.release()
                threading.Thread(target=warm, daemon=True).start()
            return saved
    return _fresh_wire()


def headlines(limit: int = 60) -> list[dict]:
    return _wire()[:limit]


headlines.cache_clear = _fresh_wire.cache_clear
