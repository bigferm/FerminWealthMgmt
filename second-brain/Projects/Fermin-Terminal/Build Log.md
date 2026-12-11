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

## 2026-12-11 (art pass)
Before and after, Nexus at 1440x900: ![[nexus-before-2026-12-11.jpg]] ![[nexus-after-2026-12-11.jpg]]
Phone (390x844): ![[nexus-mobile-before-2026-12-11.jpg]] ![[nexus-mobile-after-2026-12-11.jpg]]
- `web/world.js` performance: DPR cap by quality tier, glow sprites instead of a gradient per dot, loop sleeps when the tab is hidden, drops to about 10fps when the window is unfocused and 30fps on backdrop screens, static render-on-demand under `prefers-reduced-motion` (arrivals still reach the HUD without animation), lite mode for save-data or low-core or low-memory devices, and a frame governor that steps quality down below ~40fps. `?quality=` pins it.
- Depth: aurora curtains (pre-rendered, soft), horizon haze and drifting mist, tinted and scintillating stars with glints on the brightest, tapered two-pass comet and pulse trails with embers, softer eased bloom at the root.
- Legibility: a veil dims the scene under glass on every screen but the Nexus; the Nexus keeps a vignette behind the net-worth text; world labels get a dark halo and step aside where the HUD sits; ribbon labels hide on phones.
- Rough edges fixed: tiny tree on a phone (now scaled to the stage and centred), sky gradient out of step with the horizon, Research label colliding with the net-worth number.
- Brand: new `web/brand.svg` (mark and wordmark), regenerated `icon.png` (512) and `icon.ico` (16 to 256) from the same mark; head now carries description, theme-color, og and apple-touch tags.
- Marketing: `docs/nexus.jpg`, `overview.jpg`, `portfolio.jpg`, `markets.jpg` at 2x (2880x1800), demo data. Captured from a clean export of HEAD because the Overview was mid-edit by the screens pass (`plays.js` and `forecast.js` threw); re-capture after that lands to show Forecast and Money Plays.
- Design tokens, contrast and motion proposal: [[Projects/Fermin-Terminal/Design-System]]. Decision: [[Decisions/2026-12-11 Art direction and Nexus performance policy]].

## 2026-12-11 (forecast + plays screens)
- Added Forecast (key 9) and Money Plays (key 0) screens in new `web/forecast.js`, `web/plays.js`, `web/screens.css`; Connect accounts is now last and opens with `C`. New commands `FCST`/`FORECAST`/`F` and `PLAYS`/`MONEY`/`ADV`.
- Quote drawer gained a Forecast section (cone, outlook, confidence); Overview gained three teasers (Wealth Score, best play, 10-year median).
- `app.js` got a minimal `registerView` hook; new screens register via `window.EXTRA_VIEWS`. Added a test that the index references and serves the new assets (97 tests pass).
- Verified with Playwright at 1440x900 and 390x844 against demo data; no console errors. Docs: [[Projects/Fermin-Terminal/Frontend-Screens]].

## 2026-12-11 (product features backend)
- New backend modules and routers (docs: [[Projects/Fermin-Terminal/Product-APIs]], decisions: [[Decisions/2026-12-11 Product features are deterministic and local]], [[Decisions/2026-12-11 Alerts dedupe and manual assets rollup]]): `brief` (weekly Portfolio Brief + markdown export), `alerts` (9 configurable rules, deduped, hourly scheduler job), `rebalance` (targets, drift, what-if with tax range, plan, tax-lot-lite), `assets` (manual assets and liabilities folded into the rollup), `health` (per-account sync freshness, Schwab re-auth countdown), plus `disclaimers` and a small `lazydb` helper.
- Existing code touched minimally: `portfolio.summary()` (manual accounts, only when present), `connectors.gather()` (records health), `scheduler.start()` (alerts job). `hub/app.py` and `web/` untouched; the lead registers the five routers (lines in the API doc).
- 31 new tests in `tests/test_brief.py`, `test_alerts.py`, `test_rebalance.py`, `test_assets.py`, `test_health.py`; full suite 128 pass.

## 2026-12-11 (UI polish pass)
Files: `web/styles.css` (rewritten around tokens), `screens.css`, `app.js`, `forecast.js`, `plays.js`, `charts.js`, `index.html` body; new `tests/test_frontend_static.py`. Screenshots: `attachments/ui-polish-*-before/after-2026-12-11.png`. Docs: [[Projects/Fermin-Terminal/Design-System]], [[Projects/Fermin-Terminal/Frontend-Screens]], [[Decisions/2026-12-11 UI polish and command aliases]].

| Before | After |
|---|---|
| 12 ad-hoc font sizes, 7 radii, literals in both stylesheets, two `--faint` values (one failing AA) | One token set (colors, type scale, 4px spacing, 4 radii, 3 elevations, motion, focus ring) used by both stylesheets |
| Phone: rail folded to unlabeled digits, tables clipped, KPIs one per row, controls under 44px | Labelled tab strip, tables scroll with a fade and sticky symbol, KPI pairs, 44px targets on touch |
| "Loading…" text, bare "Couldn't load" with no Retry in the drawer, silent failures on Run now, Pin, Refresh, Disconnect | Skeletons, friendly errors with Retry, toasts for failed actions |
| Overview and Markets waited for the slowest feed (heatmap about 49 s cold) | Core data first; heatmap, markets, research and headlines load in their own panels |
| 20 s timeout everywhere, no hint | 45 s for market and forecast reads, "still working" toast after 6 s, quiet for background refreshes |
| Command `F` hid ticker F; `N`, `AI` too; unknown words opened an empty quote | Aliases removed, `$TICKER` forces a quote, unknown input gets a hint |
| Demo mode said "7 accounts connected"; no onboarding | `DEMO DATA` pill, welcome card, tour, `?` shortcut help |
| No landmarks, skip link, live regions; charts, rows, heatmap mouse-only; `div` panel titles | Landmarks, skip link, live regions, focus handling, keyboard charts, rows and heatmap, real headings |
| No disclaimer outside Forecast and Plays | Persistent footer line on every screen |
Verified at 1440x900, 1024x768 and 390x844 on all 11 screens with no console errors; 132 tests pass.

## 2026-12-11 (market data resilience)
- New `hub/market/resilience.py` (circuit breaker, hard-timeout and parallel helpers), `hub/market/status_api.py` (`GET /api/market/status`, lead registers it, lines in the doc). Rewrote `cache.py` (stale-while-revalidate), `quotes.py` (batched, time-boxed, breaker-guarded, last-good then demo fallback) and `news.py` (parallel feeds with timeouts). `config.py` gained `HUB_YF_*`, `HUB_CACHE_*`, `HUB_NEWS_TIMEOUT`. One line in `forecast.py` (`history_source`). `hub/app.py` and `web/` untouched.
- Cold heatmap with Yahoo blocked: 28 s to 8 s on the first call, then instant while the breaker is open; history 2 s to 1.4 s then instant.
- 21 new tests in `tests/test_market_resilience.py`; full suite 153 pass. Docs: [[Projects/Fermin-Terminal/Market-Data-Resilience]], [[Decisions/2026-12-11 Market data fails fast and serves stale]].

## 2026-12-11 (brief, alerts, rebalance, assets, health screens)
- New front-end files `web/brief.js`, `alerts.js`, `rebalance.js`, `assets.js` (plus CSS in `screens.css`); `app.js` got small hooks only: rail order, `:command` scheme, manual-account fixes, background refresh mode, Connect sync panel. Docs: [[Projects/Fermin-Terminal/Frontend-Screens]], decision [[Decisions/2026-12-11 Navigation sections and colon commands]]. Screenshots: `attachments/brief-screen-2026-12-11.png`, `rebalance-whatif-2026-12-11.png`, `alerts-panel-2026-12-11.png`.
- Rail grouped into five sections (15 screens); bell + health dot in the top bar; alerts polled every 2 minutes in place.
- Fixed: Overview/Markets re-rendered every 2 minutes and flashed skeletons; DEMO pill vanished once manual accounts existed; Portfolio showed a duplicate tag for manual accounts.
- Verified with Playwright at 1440x900, 1024x768 and 390x844 on demo data (seeded manual assets, brief, alert rule, targets); no console errors; 157 tests pass (4 new static tests).

## 2026-12-11 (review pass)
- Skeptical review of everything since 5c08a77: security, math, product trust, README. Full table in [[Projects/Fermin-Terminal/Review-2026-12-11]].
- Fixed with tests (157 to 295 passing): javascript: links from RSS feeds, demo data labelled live when a manual asset existed, Claude narrative written from demo numbers, unbounded goal inputs and unthrottled Monte Carlo (now 429 when 3 are running), NaN/Infinity JSON bodies, as_of overflow that silently hid all manual assets, demo alerts and briefs surviving into live mode, credential text in sync errors, unbounded profile text, 1% read as 100%, "guaranteed" wording, README (HUB_MODE, API list, layout).
- Verified: middleware blocks every write without `X-Hub` and every foreign Host on all routers (100 route cases); XSS payloads in asset, profile, note, alert and brief text render as plain text on all screens (Playwright).
- Open: rename per-symbol outlook labels, surface the market-status badge, decide whether concentration excludes manual assets.
