---
tags: [decision, advisor]
---
# Advisor rates are editable assumptions
Back to [[Decisions/Index]].

**Context:** The advisor needs APYs, contribution limits and benchmarks, and the hub is offline-first. Presenting stale or invented numbers as live facts would mislead.
**Decision:** All rates, limits and benchmarks live in one `ASSUMPTIONS` block in `hub/advisor.py`, labeled with `RATES_AS_OF` (2026-12-11) and returned in API responses. Nothing is presented as a live quote. Sign-up bonuses are generic placeholders flagged `needs_live_verification`. Dates are never assumed for holding periods; per-user overrides go in the profile.
**Consequences:** The block must be refreshed by hand (or a future live-rate fetcher) and `RATES_AS_OF` bumped when it is. See [[Projects/Fermin-Terminal/Advisor-API]].
