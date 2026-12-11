---
tags: [decision, alerts, assets]
---
# Alerts dedupe and manual assets rollup
Back to [[Decisions/Index]].

**Alerts:** rules are split into condition rules (fire once while true, resolve when cleared, dismissed stays quiet until resolved) and event rules (fire once per unique key, for example a symbol per day or a milestone level). This avoids hourly repeats while still letting a cleared-then-returned condition alert again. Evaluation runs hourly in the existing scheduler and respects `SCHEDULER_ENABLED`.
**Manual assets:** stored in `manual_assets` and injected in `portfolio.summary()` as accounts of type `manual` (liabilities negative), so net worth, institutions and the advisor see them with no special cases. They get their own `manual` allocation bucket so they are never counted as cash, and rebalancing excludes them. With no items the summary is byte-for-byte unchanged.
**Sync health:** `gather()` records success or failure per connector (never raises); staleness is 24 hours; Schwab's 7-day login is read from its token file.
