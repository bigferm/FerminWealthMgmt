---
tags: [fermin-terminal, log]
---
# Build log (newest first)
Back to [[Home]].

## 2026-12-11
- Environment check: ruflo was not reachable from the cloud session (it is in the user's Downloads on their PC). Decision: use built-in parallel agents instead. See [[Decisions/2026-12-11 Use built-in agents instead of ruflo]].
- Baseline: 18 tests pass in a fresh venv.

## 2026-12-11 (forecast engine)
- Built `hub/forecast.py` (pure stdlib, seedable, no network): Monte Carlo portfolio fan bands (p5 to p95, 1/5/10/20-year horizons, contributions, inflation toggle, GBM or block-bootstrap shocks), goal probability with a closed-form "contribution for 85%" answer, per-symbol trend/momentum/volatility-regime summary with 1-sigma/2-sigma price cones and an outlook label with explicit confidence, five stress scenarios on the real holdings, risk metrics (volatility, beta vs SPY, HHI, top-3, diversification score), a 90-day cash-flow projection with runway, and a net-worth trajectory.
- `hub/forecast_api.py` exposes it as `router` under `/api/forecast` (`portfolio`, `goal`, `symbol/{symbol}`, `scenarios`, `risk`, `cashflow`, `networth`). `hub/app.py` was left untouched; the lead registers the router. Contract in [[Forecast-API]].
- Why: the terminal showed only history. Forecasts turn it into something decision-useful, but short or demo price histories are noisy, so every estimate is shrunk toward long-run asset-class priors. See [[Decisions/2026-12-11 Forecast methodology]].
- `tests/test_forecast.py` adds 20 offline tests (determinism, monotone bands, edge cases, router mounted on a fresh app).

## 2026-12-11 (advisor engine)
- Added `hub/advisor.py`: deterministic, offline rules engine (about 30 play types) over `portfolio.summary()` with a Wealth Score, monthly plan and "next best dollar" waterfall. All rates and limits live in one dated `ASSUMPTIONS` block.
- Added `hub/advisor_store.py` (profile in lazily created `advisor_profile` table; `hub/db.py` untouched) and `hub/advisor_api.py` (`/api/advisor/plays|score|plan|waterfall|profile`). Router still needs `app.include_router(router)` in `hub/app.py`.
- Added `tests/test_advisor.py` (rule fire/no-fire, ranking, empty portfolio, demo end to end, router). Docs: [[Projects/Fermin-Terminal/Advisor-API]].
- Decisions: [[Decisions/2026-12-11 Advisor is rules-based and deterministic]], [[Decisions/2026-12-11 Advisor rates are editable assumptions]].


## 2026-12-11 (wiring)
- Registered `forecast_router` and `advisor_router` in `hub/app.py`. 96 tests pass; all 9 sample endpoints return 200 on demo data (Yahoo is blocked in the cloud sandbox, so history uses the demo fallback).
- Research notes are in [[Research/Index]]; next: Forecast and Advisor screens, then UI and art polish.
