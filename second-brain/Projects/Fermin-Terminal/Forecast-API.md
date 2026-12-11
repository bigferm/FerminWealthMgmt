---
tags: [fermin-terminal, api]
---
# Forecast API
Back to [[Home]]. Code: `hub/forecast.py` (engine), `hub/forecast_api.py` (router). Log: [[Projects/Fermin-Terminal/Build Log]]. Method rationale: [[Decisions/2026-12-11 Forecast methodology]].

Register with `from hub.forecast_api import router; app.include_router(router)`. All endpoints are `GET`, return JSON, and never call the network beyond what `quotes.history` already does (demo data offline). Every response carries a `disclaimer` string; show it. Money is in dollars as raw floats (round in the UI). Percent fields end in `_pct` and are already x100; fractions (`probability`, `prob_up`, `inflation`) are 0 to 1. Add `seed=<int>` to any simulation endpoint for reproducible output (default 42).

## GET /api/forecast/portfolio
Query: `years` (1-50, default 20), `monthly_contribution` (default 0), `inflation` (annual rate 0-0.25, default 0; above 0 means everything is in today's dollars), `paths` (100-5000, default 1000), `method` (`gbm` or `bootstrap`), `seed`.
```json
{"start_value": 201962.97, "years": 20, "monthly_contribution": 1000.0, "inflation": 0.0,
 "real_dollars": false, "paths": 1000, "seed": 42, "method": "gbm",
 "expected_return": 0.087, "volatility": 0.088, "history_source": "demo",
 "fan": [{"year": 0, "p5": 201962.97, "p25": 0, "p50": 0, "p75": 0, "p95": 0, "contributed": 201962.97, "mean": 201962.97}, "... one row per year 0..years"],
 "horizons": [{"years": 1, "p5": 0, "p25": 0, "p50": 0, "p75": 0, "p95": 0, "contributed": 213962.97, "prob_loss": 0.16, "prob_double": 0.0}, "... for 1/5/10/20 that fit in `years`"],
 "disclaimer": "..."}
```
Chart tip: draw p5-p95 and p25-p75 as nested bands, p50 as the line, `contributed` as a dashed baseline. `method` echoes what was actually used (`bootstrap` falls back to `gbm` with under 63 days of history). `prob_loss` is the chance of ending below total money put in.

## GET /api/forecast/goal
Query: `target` (required, > 0), `years` (required, 0-60, may be fractional), `monthly` (default 0), `inflation` (default 0.025; target is then in today's dollars, 0 for nominal), `desired` (default 0.85), `paths` (100-5000, default 2000), `method`, `seed`.
```json
{"target": 3000000.0, "years": 20.0, "start_value": 201962.97, "monthly_contribution": 1000.0,
 "inflation": 0.025, "real_dollars": true,
 "probability": 0.003, "verdict": "behind",
 "desired_probability": 0.85, "required_monthly_for_desired": 7207.27, "extra_monthly_needed": 6207.27,
 "final_value": {"p10": 737519.46, "p50": 1111630.31, "p90": 1711254.66},
 "probability_by_contribution": [{"monthly": 0.0, "probability": 0.001}, {"monthly": 1000.0, "probability": 0.003}, "..."],
 "paths": 2000, "seed": 42, "method": "gbm", "expected_return": 0.087, "volatility": 0.088, "disclaimer": "..."}
```
`verdict` is `on track` (probability at or above `desired`), `borderline` (60% or more) or `behind`. `required_monthly_for_desired` is 0 when the goal is already likely met with no contributions.

## GET /api/forecast/symbol/{symbol}
Works for any ticker (held or not). Crypto symbols (`BTC`, `*-USD`) use crypto priors.
```json
{"symbol": "NVDA", "asset_class": "equity", "available": true, "last_price": 185.12, "observations": 252,
 "trend": {"direction": "up", "sma_short": 181.4, "sma_long": 171.9, "short_window": 50, "long_window": 200,
           "vs_long_pct": 7.69, "slope_annual_pct": 18.4, "r_squared": 0.62},
 "momentum": {"ret_1m_pct": 6.2, "ret_3m_pct": 11.2, "ret_6m_pct": 6.2, "score": 0.52},
 "volatility": {"annual_pct": 10.2, "recent_annual_pct": 9.1, "ratio": 0.9, "regime": "normal"},
 "max_drawdown_pct": -9.8, "current_drawdown_pct": -2.9, "sharpe": 1.99, "sharpe_note": "...",
 "assumed_return_pct": 13.2, "assumed_volatility_pct": 9.6,
 "cones": [{"days": 30, "median": 187.07, "low_1s": 181.98, "high_1s": 192.31, "low_2s": 177.02, "high_2s": 197.69, "prob_up": 0.65}, "... 90, 180"],
 "outlook": {"label": "Constructive", "score": 0.65, "confidence": 0.7, "confidence_level": "moderate",
             "summary": "plain-English sentence", "caveat": "Not a prediction guarantee: ..."},
 "disclaimer": "..."}
```
`regime` is one of `calm|normal|elevated|stressed`. `label` is one of `Constructive|Mildly constructive|Neutral|Mildly cautious|Cautious`. `momentum` values may be `null` on short histories. Confidence is capped at 0.7 and `confidence_level` is `low` or `moderate`, never higher. With under 20 days of history: `{"symbol": "...", "available": false, "reason": "..."}`.

## GET /api/forecast/scenarios
Five fixed scenarios (`financial_crisis`, `rate_shock`, `tech_crash`, `stagflation`, `bull_case`) applied to current holdings.
```json
{"portfolio_value": 201962.97,
 "scenarios": [{"key": "financial_crisis", "label": "2008-style financial crisis", "description": "...",
   "change": -82064.91, "change_pct": -40.63, "new_value": 119898.06,
   "by_class": [{"asset_class": "equity", "change": -46041.9}],
   "worst_hit": [{"symbol": "SWTSX", "asset_class": "etf", "value": 26680.0, "shock_pct": -45.0, "change": -12006.0}]}],
 "disclaimer": "..."}
```
For `bull_case`, `worst_hit` lists the biggest gainers instead. `portfolio_value` includes cash; liabilities are not included.

## GET /api/forecast/risk
```json
{"empty": false, "volatility_pct": 8.8, "expected_return_pct": 8.7, "beta": 0.18, "var95_1m_pct": 3.5,
 "hhi": 0.093, "effective_positions": 10.8, "top3_weight_pct": 39.5, "cash_pct": 16.1,
 "asset_classes": ["cash", "equity", "etf"], "diversification_ratio": 1.7, "diversification_score": 100.0,
 "warnings": ["NVDA is 31% of the portfolio."],
 "positions": [{"symbol": "NVDA", "weight_pct": 31.0, "volatility_pct": 20.0, "expected_return_pct": 9.0}],
 "history_source": "demo", "beta_note": "...", "disclaimer": "..."}
```
`beta` is `null` without enough SPY history. `hhi` is over non-cash holdings. `diversification_score` is 0-100 (effective position count 50%, asset-class count 30%, diversification ratio 20%). An empty portfolio returns `empty: true` with null metrics.

## GET /api/forecast/cashflow
Query: `days` (7-366, default 90).
```json
{"today": "2026-12-11", "start_balance": 23886.23, "days": 90, "empty": false,
 "monthly_income": 7218.75, "monthly_spend": 3475.48, "monthly_net": 3743.27,
 "variable_daily_mean": -45.85, "variable_daily_sd": 58.31,
 "end_of_month": {"date": "2026-12-31", "balance": 26819.24, "low": 26485.04, "high": 27153.45},
 "end_of_horizon": {"date": "2027-03-11", "balance": 36559.79, "low": 35850.84, "high": 37268.75},
 "runway_months": null, "runway_months_no_income": 6.87,
 "recurring": [{"description": "Rent", "amount": -2100.0, "every_days": "monthly", "category": "Housing"}],
 "upcoming": [{"date": "2026-12-15", "description": "Payroll Deposit", "amount": 3850.0, "category": "Income"}],
 "daily": [{"date": "2026-12-12", "balance": 23840.4, "low": 23780.0, "high": 23900.8}], "disclaimer": "..."}
```
`start_balance` is checking + savings + credit-card balances. `low`/`high` are a 10th/90th percentile spread on variable spending. `runway_months` is `null` when net flow is not negative; `runway_months_no_income` is balance divided by monthly spend. `upcoming` has up to 20 scheduled items. With no transactions: `empty: true`, flat `daily`.

## GET /api/forecast/networth
Query: `years` (1-40, default 5), `monthly_contribution` (default 0).
```json
{"start_value": 201962.97, "years": 5, "monthly_contribution": 0.0, "annual_drift": 0.07, "annual_volatility": 0.05,
 "basis": "53 snapshots over 364 days", "history_points": 53,
 "projection": [{"month": 0, "date": "2026-12-11", "p5": 0, "p25": 0, "p50": 0, "p75": 0, "p95": 0}, "... one row per year, month = 12, 24, ..."],
 "history": [{"date": "2026-01-02", "net_worth": 160000.0}], "disclaimer": "..."}
```
Uses `db.snapshots()`, or the same synthetic weekly history as `/api/networth/history` in demo mode with under 5 snapshots. `basis` is `"prior"` when there is too little history (fixed 5% drift, 8% volatility).

## Methodology
- Per-asset annual return and volatility = blend of long-run asset-class priors (equity 8.5%/28%, ETF 7%/16%, crypto 12%/75%, bond 4%/6%, cash 3.5%/0.5%) with each holding's own 1-year history (30% weight on drift, 50% on volatility; in-sample drift clamped to -20%..+30%).
- Portfolio volatility uses a full covariance matrix: sample correlations from aligned daily returns, shrunk 50% toward class-pair priors.
- Portfolio paths: monthly steps, lognormal (`gbm`) or block bootstrap of the portfolio's own standardised daily returns in 21-day blocks (`bootstrap`, fat tails), assuming fixed weights and month-end contributions. Real mode divides growth by inflation so contributions stay constant in today's dollars.
- Goal odds: per path, value = start*A + contribution*B, so the contribution needed for a target probability is a quantile of per-path requirements.
- Symbol outlook blends price vs long average (50%) and 1/3/6-month momentum (50%), minus a penalty for elevated volatility regimes. Cones use blended drift and volatility tilted by the recent-vs-long volatility ratio.
- Cash flow: repeating items (same description at a steady 6-40 day interval, or fixed-type categories such as Housing seen once) are scheduled; the rest is an average daily rate.

## Limitations
- Not predictions or guarantees. Outputs are scenarios under stated assumptions; real markets have regime shifts and fatter tails than these models.
- In demo or offline mode (`history_source: "demo"`) price history is synthetic, so volatility, beta, momentum and Sharpe values are illustrative only.
- Fixed weights with no rebalancing costs, taxes, fees, or withdrawals. Liabilities are excluded from the investable base.
- Stress scenarios are stylised shock tables, not historical replays. Crypto and options have very uncertain parameters.
- Cash-flow detection needs a few weeks of transactions; the demo hub exposes 30 days (the portfolio summary caps at 100 transactions).
- Only the top 25 positions by value get their own history; the rest use class priors.
