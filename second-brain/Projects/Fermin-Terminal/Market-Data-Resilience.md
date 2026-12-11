---
tags: [fermin-terminal, backend]
---
# Market Data Resilience
Back to [[Home]]. Code: `hub/market/resilience.py`, `cache.py`, `quotes.py`, `news.py`, `status_api.py`. Decision: [[Decisions/2026-12-11 Market data fails fast and serves stale]]. Log: [[Projects/Fermin-Terminal/Build Log]].

## Problem
With Yahoo unreachable or slow, every symbol retried serially: history 16 s, heatmap about 49 s cold, so screens timed out.

## Design
- **Circuit breaker** (`CircuitBreaker`, one shared `quotes.yahoo`). `closed` until N consecutive failures or timeouts, then `open`: no upstream calls, everything falls back at once. After the cooldown it goes `half_open` and lets exactly one probe through; success closes it, failure reopens it with the cooldown doubled up to the cap. Thread-safe. An empty answer for a single symbol is treated as "bad ticker", not an outage.
- **Batching and budget.** Quotes use `yf.download` in chunks of 25 symbols, run in parallel daemon threads under one deadline (`HUB_YF_BUDGET`). History uses a hard per-call timeout (`HUB_YF_TIMEOUT`). Workers that miss the deadline are abandoned. Symbols without data get their last good row with `stale: true`, otherwise a demo row with `source: "demo"`. Heatmap, screener and watchlist all go through this path (50 symbols = 2 downloads, not 50 calls).
- **Stale-while-revalidate** in `ttl_cache`. An expired good value is returned at once (dict or list of dicts copied with `stale: true`) and refreshed in one background thread per key. Fallback results are cached only `HUB_CACHE_FAIL_TTL` seconds and never overwrite a good value. Past `HUB_CACHE_MAX_STALE` the value is recomputed inline. Only the very first call after start can block, and then only up to the budget.
- **News.** All feeds fetched in parallel, each with a socket timeout; a slow or broken feed is dropped and recorded in `news.feed_status`. All feeds down gives demo items (`demo: true`).
- `forecast.load_inputs` now reports `history_source` through `quotes.live_available()` (false while the breaker is open).

## Config (env vars, `hub/config.py`)
| Var | Default | Meaning |
|---|---|---|
| `HUB_YF_FAIL_THRESHOLD` | 3 | consecutive failures to open |
| `HUB_YF_COOLDOWN` | 60 | first open window (s) |
| `HUB_YF_COOLDOWN_MAX` | 600 | backoff cap (s) |
| `HUB_YF_TIMEOUT` | 6 | hard cap per upstream call (s) |
| `HUB_YF_BUDGET` | 8 | time budget per batch request (s) |
| `HUB_CACHE_FAIL_TTL` | 15 | cache time for fallback results (s) |
| `HUB_CACHE_MAX_STALE` | 21600 | longest a stale value may be served (s) |
| `HUB_NEWS_TIMEOUT` | 4 | per RSS feed (s) |

## Status API
Register in `hub/app.py` (not done here):
```python
from .market.status_api import router as market_status_router
app.include_router(market_status_router)
```
`GET /api/market/status`:
```json
{"status": "live|degraded|demo", "badge": "" | "DELAYED DATA" | "DEMO DATA",
 "message": "Market data is delayed; showing the last good values.", "offline": false,
 "breaker": {"name": "yahoo", "state": "closed|open|half_open", "consecutive_failures": 3,
   "cooldown_s": 60, "retry_in_s": 41.2, "opened_count": 1, "last_error": "timeout",
   "last_success_ts": 1781000000.0, "last_failure_ts": 1781000100.0},
 "last_success_ts": 1781000000.0, "last_failure_ts": 1781000100.0,
 "news": {"feeds_ok": 6, "feeds_failed": ["Seeking Alpha"]}}
```
Rules: offline or no yfinance = `demo`; breaker open = `degraded` if a live success happened within the hour, else `demo`; half-open or recent failures = `degraded`; otherwise `live`. The UI shows the badge when `badge` is non-empty. Quote rows carry `source` (`yfinance`/`demo`) and optional `stale`.

## Before and after (sandbox, Yahoo blocked by the proxy, cold process)
| Call | Before | After (first call) | After (breaker open) |
|---|---|---|---|
| history 6mo, one symbol | 2.0 s (curl failure; 16 s seen with other failure modes) | 1.4 s | 0.001 s |
| heatmap (50 symbols) | 28 s (27.5 to 28.1; 49 s seen elsewhere) | 8.0 s (budget) | under 0.01 s |
| 2nd heatmap, breaker still closed | 27.7 s | 8.0 s | |
After the first success, cached screens never block (stale-while-revalidate). 21 new tests in `tests/test_market_resilience.py` (offline, fakes, no sleep over 0.3 s); suite 153 pass.
