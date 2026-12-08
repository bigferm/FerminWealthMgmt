"""Headline wire from free RSS feeds. Add or remove feeds here."""
import logging
import time
from calendar import timegm

from .. import config
from .cache import ttl_cache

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


@ttl_cache(600)
def headlines(limit: int = 60) -> list[dict]:
    items: list[dict] = []
    if config.env("HUB_OFFLINE") != "1":
        try:
            import feedparser
            for source, url in FEEDS.items():
                try:
                    feed = feedparser.parse(url, agent="Mozilla/5.0 (local finance hub)")
                    for e in feed.entries[:15]:
                        ts = e.get("published_parsed") or e.get("updated_parsed")
                        items.append({"source": source, "title": e.get("title", "").strip(),
                                      "link": e.get("link", ""),
                                      "ts": timegm(ts) if ts else 0})
                except Exception as exc:
                    log.warning("feed %s failed: %s", source, exc)
        except ImportError:
            pass
    if not items:
        now = int(time.time())
        items = [{"source": s, "title": t, "link": "", "ts": now - i * 900}
                 for i, (s, t) in enumerate(DEMO)]
    items.sort(key=lambda x: x["ts"], reverse=True)
    return items[:limit]
