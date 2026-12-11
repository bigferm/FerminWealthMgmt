"""Headline wire from free RSS feeds. Add or remove feeds here."""
import logging
import time
import urllib.request
from calendar import timegm

from .. import config
from .cache import ttl_cache
from .resilience import run_parallel

log = logging.getLogger(__name__)

FEEDS = {
    "Reuters Business": "https://www.reutersagency.com/feed/?best-topics=business-finance&post_type=best",
    "CNBC Markets": "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258",
    "MarketWatch": "https://feeds.content.dowjones.io/public/rss/mw_topstories",
    "WSJ Markets": "https://feeds.content.dowjones.io/public/rss/RSSMarketsMain",
    "Yahoo Finance": "https://finance.yahoo.com/news/rssindex",
    "Seeking Alpha": "https://seekingalpha.com/market_currents.xml",
    "Federal Reserve": "https://www.federalreserve.gov/feeds/press_all.xml",
}

DEMO = [
    ("WSJ Markets", "Stocks edge higher as investors weigh Fed path into year-end"),
    ("CNBC Markets", "Chipmakers lead Nasdaq as AI spending forecasts climb"),
    ("Reuters Business", "Treasury yields slip after softer-than-expected jobs data"),
    ("MarketWatch", "Five dividend stocks yielding over 4% that analysts still like"),
    ("Federal Reserve", "Federal Reserve issues FOMC statement"),
    ("Yahoo Finance", "Bitcoin steadies near record as ETF inflows continue"),
    ("Seeking Alpha", "Small caps outperform as rate-cut bets build"),
]

feed_status: dict[str, dict] = {}  # source -> {"ok": bool, "error": str, "ts": float}


def safe_link(url) -> str:
    """Only http(s) links survive: a feed must not be able to hand the UI a javascript: or data: URL."""
    url = str(url or "").strip()
    return url if url.lower().startswith(("http://", "https://")) else ""


def _fetch_feed(source: str, url: str, timeout: float) -> list[dict]:
    """One feed with a socket timeout (feedparser alone has none)."""
    import feedparser
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (local finance hub)"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 - fixed https feed list
        body = resp.read()
    out = []
    for e in feedparser.parse(body).entries[:15]:
        ts = e.get("published_parsed") or e.get("updated_parsed")
        out.append({"source": source, "title": str(e.get("title", "")).strip()[:300],
                    "link": safe_link(e.get("link", "")), "ts": timegm(ts) if ts else 0})
    return out


def _demo_items() -> list[dict]:
    now = int(time.time())
    return [{"source": s, "title": t, "link": "", "ts": now - i * 900, "demo": True}
            for i, (s, t) in enumerate(DEMO)]


def _fetch_all() -> list[dict]:
    """All feeds in parallel; a slow or broken feed is dropped, never blocks the rest."""
    timeout = config.NEWS_TIMEOUT
    tasks = {src: (lambda s=src, u=url: _fetch_feed(s, u, timeout)) for src, url in FEEDS.items()}
    results, errors, late = run_parallel(tasks, timeout * 1.25)  # socket timeout plus slack
    items: list[dict] = []
    now = time.time()
    for src in FEEDS:
        if src in results:
            items.extend(results[src])
            feed_status[src] = {"ok": True, "error": "", "ts": now}
        else:
            err = repr(errors[src]) if src in errors else "timeout"
            feed_status[src] = {"ok": False, "error": err[:200], "ts": now}
            log.warning("feed %s failed: %s", src, err)
    return items


def _good(items: list[dict]) -> bool:
    return any(not i.get("demo") for i in items)


@ttl_cache(600, good=_good)
def _headlines_all() -> list[dict]:
    items: list[dict] = []
    if config.env("HUB_OFFLINE") != "1":
        try:
            items = _fetch_all()
        except ImportError:
            pass
    items.sort(key=lambda x: x["ts"], reverse=True)
    return items or _demo_items()


def headlines(limit: int = 60) -> list[dict]:
    return _headlines_all()[:limit]


headlines.cache_clear = _headlines_all.cache_clear
