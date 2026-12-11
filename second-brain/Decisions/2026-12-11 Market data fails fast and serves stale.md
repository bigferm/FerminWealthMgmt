---
tags: [decision, backend]
---
# Market data fails fast and serves stale
Back to [[Decisions/Index]].

**Context:** Yahoo outages made cold screens take 16 to 49 s because each symbol retried serially.
**Decisions:**
- One shared circuit breaker for Yahoo (3 failures, 60 s cooldown doubling to 10 min, single half-open probe), configurable by env vars.
- Batch `yf.download` in parallel chunks under a global 8 s budget; hard 6 s cap on single calls. Missing symbols fall back to last good (`stale: true`) then demo (`source: "demo"`).
- `ttl_cache` serves stale values immediately and refreshes in a background thread; fallbacks are cached briefly and never replace good data.
- A status endpoint (`live`, `degraded`, `demo`) so the UI can show a badge instead of silently showing demo numbers.
- Abandoned worker threads are daemons and are not killed (yfinance cannot be cancelled); the breaker bounds how many pile up.
**Consequence:** Worst cold latency is the budget, then near zero. Values can be minutes old during an outage, which the badge and `stale` flags disclose.
