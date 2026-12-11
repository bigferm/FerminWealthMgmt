---
tags: [fermin-terminal, api]
---
# Product APIs (brief, alerts, rebalance, assets, health)
Back to [[Home]]. See also [[Projects/Fermin-Terminal/Build Log]], [[Research/Feature-Priorities]], [[Research/Legal-and-Compliance]], [[Projects/Fermin-Terminal/Advisor-API]], [[Projects/Fermin-Terminal/Forecast-API]].

All offline-testable and deterministic (the brief narrative is the only optional LLM part). Every response carries `disclaimer` (one string) and `disclaimers` (list), from `hub/disclaimers.py`. Tables are created lazily (`briefs`, `alert_rules`, `alerts`, `rebalance_targets`, `manual_assets`, `connector_health`); `hub/db.py` is untouched. Writes need `X-Hub: 1` at the app level.

## Registration (add to hub/app.py)
```python
from .brief_api import router as brief_router
from .alerts_api import router as alerts_router
from .rebalance_api import router as rebalance_router
from .assets_api import router as assets_router
from .health_api import router as health_router
app.include_router(brief_router)
app.include_router(alerts_router)
app.include_router(rebalance_router)
app.include_router(assets_router)
app.include_router(health_router)
```
Existing files touched: `hub/portfolio.py` (manual items folded into accounts and net worth), `hub/connectors/__init__.py` (records sync health in `gather()`), `hub/scheduler.py` (hourly `alerts` job, still gated by `SCHEDULER_ENABLED`).

## Brief: /api/brief
Code: `hub/brief.py`, `hub/brief_api.py`. Sections: headline, what changed (net-worth snapshots, today and week moves), top movers, risk flags (from `forecast.risk_metrics`), top 3 advisor plays, catalyst placeholders, next actions. `narrative` is filled only when Claude credentials exist and `narrative=true` (default); otherwise null with `narrative_status` explaining why. Never errors because of the LLM.

- `POST /generate?narrative=true|false` builds, stores and returns the brief.
- `GET /latest` newest brief, or 404 `{"detail": "no brief yet; ..."}` before the first.
- `GET /history?limit=20` -> `{"briefs": [{"id": 3, "created_at": "...", "headline": "..."}]}`
- `GET /{id}/markdown` -> `text/markdown` export (404 if unknown).

```json
{
  "id": 3, "generated_at": "2026-12-11T09:00:00+00:00", "period": {"start": "2026-12-04", "end": "2026-12-11"},
  "headline": "Net worth rose $4,210 (+2.1%) to $204,900; PLTR moved +3.0% today",
  "data_source": "demo",
  "what_changed": {
    "net_worth": {"current": 204900.0, "week_ago": 200690.0, "change": 4210.0, "change_pct": 2.1, "since": "2026-12-04T09:00:00+00:00", "source": "snapshots", "note": ""},
    "today": {"change": 1197.9, "change_pct": 0.71},
    "items": ["Net worth +4,210 (+2.10%) vs 2026-12-04.", "Holdings moved +1,198 (+0.71%) today.", "Week: best TSLA +7.9%, weakest PLTR -0.1%."]
  },
  "top_movers": [{"symbol": "PLTR", "name": "Palantir", "weight_pct": 10.2, "day_pct": 3.02, "week_pct": -0.1, "value": 20590.0}],
  "risk_flags": [{"severity": "warn", "text": "Cash buffer is under 3% of the portfolio."}],
  "risk_metrics": {"volatility_pct": 18.4, "var95_1m_pct": 5.1, "top3_weight_pct": 33.2, "cash_pct": 16.1, "diversification_score": 71.0, "beta": null},
  "top_plays": [{"rank": 1, "id": "401k-match", "title": "Confirm your employer 401(k) match", "why": "...", "est_annual_gain": 3747.0, "effort_minutes": 20, "risk": "low", "first_step": "Look up the match formula..."}],
  "upcoming_catalysts": [{"symbol": "PLTR", "event": "Earnings and filings dates are not connected yet", "date": null, "status": "placeholder"}],
  "next_actions": ["Fix Schwab: Repeat the Schwab login ...", "Review: ...", "Confirm your employer 401(k) match ..."],
  "sync_issues": [], "narrative": null, "narrative_status": "skipped: no Claude credentials",
  "disclaimer": "...", "disclaimers": ["..."]
}
```
Before there is a week of history, `net_worth.note` says so and the earliest snapshot is used; with none, `change` is null.

## Alerts: /api/alerts
Code: `hub/alerts.py`, `hub/alerts_api.py`. `evaluate()` runs hourly in the scheduler and on `POST /evaluate`. Dedupe: condition rules (concentration, allocation_drift, cash_drag, sync_health, drawdown) fire once while true, auto-resolve when cleared (can fire again); dismissed ones stay quiet until they resolve. Event rules (price_move per symbol per day, large_transaction, new_high, milestone) fire once per unique key. Severity is `info`, `warn` or `critical`.

- `GET /?include_dismissed=false&severity=warn&limit=100` -> sorted critical first.
- `GET /rules`, `PUT /rules` (partial body, validated, 422 on unknown rule or bad value).
- `POST /{id}/dismiss` (404 if unknown). `POST /evaluate` -> what fired now.

```json
{"alerts": [{"id": 2, "rule": "allocation_drift", "severity": "warn", "title": "Funds & ETFs is 5.8 pts under target",
  "message": "Funds & ETFs is 34.2% against a 40.0% target (band 5 pts). ...", "data": {"kind": "class", "key": "etf", "drift_pts": -5.76},
  "created_at": "2026-12-11T01:16:17+00:00", "last_seen": "2026-12-11T01:16:17+00:00", "dismissed": false, "resolved": false}],
 "counts": {"info": 1, "warn": 3, "critical": 0}, "disclaimer": "...", "disclaimers": ["..."]}
```
Rules (key: default threshold, unit): `price_move` 5 (% per day), `concentration` 25 (% of assets), `allocation_drift` 5 (pts, needs targets), `cash_drag` 20 (% of invested accounts, min $5,000 cash), `sync_health` none, `large_transaction` 4 (x median, min $500), `new_high` 0 (% above prior peak), `drawdown` 10 (% below peak), `milestone` 100000 (dollars).
```json
PUT /rules  {"concentration": {"enabled": true, "threshold": 30}}
-> {"rules": [{"key": "concentration", "label": "Position concentration", "description": "...", "unit": "% of assets", "enabled": true, "threshold": 30.0, "default_threshold": 25.0}, "..."]}
```

## Rebalance: /api/rebalance (educational, never executes trades)
Code: `hub/rebalance.py`, `hub/rebalance_api.py`. Every response has `"educational_only": true` and a note saying trades are never placed. Class targets must add up to 100 (+-0.5) and are percentages of the investable portfolio (cash included, manual assets excluded); symbol targets must total at most 100. Tax uses the advisor's editable assumptions (`ltcg_rate`, profile `tax_bracket`) and its account bucketing (retirement accounts are sheltered). Holding period is unknown, so tax is always a low-high range and flagged.

- `GET /targets`, `PUT /targets` body `{"asset_class": {"equity": 40, "etf": 40, "crypto": 5, "cash": 15}, "symbol": {"VOO": 10}}` (each key optional; `{}` clears that kind).
- `GET /drift?band=5`
```json
{"total_value": 201962.97, "band_pts": 5.0, "has_targets": true, "needs_rebalance": true, "max_abs_drift_pts": 5.76,
 "classes": [{"key": "equity", "label": "Stocks", "value": 92083.8, "pct": 45.59, "target_pct": 40.0, "drift_pts": 5.59, "dollars_to_target": -11298.61, "status": "over"}],
 "symbols": [], "targets": {"asset_class": {}, "symbol": {}}}
```
`status` is `ok`, `over` or `under`.
- `POST /whatif`: `{"type": "sell", "symbol": "NVDA", "dollars": 2000}` (or `"shares": 10`), or `{"type": "invest", "amount": 5000, "symbol": "VOO"}` (symbol optional when class targets exist: money goes to underweight classes). 422 with a message on bad input (unknown symbol, both shares and dollars, oversell).
```json
{"action": {"type": "sell", "symbol": "NVDA", "shares": 10.96, "dollars": 2000.0, "price": 182.4},
 "before": {"total": 201962.97, "classes": [{"key": "equity", "value": 92083.8, "pct": 45.59}], "concentration": {"top_symbol": "SWTSX", "top_pct": 13.21, "top3_pct": 33.2, "hhi": 0.0653, "positions": 14}},
 "after": {"total": 201962.97, "classes": ["..."], "concentration": {"...": "..."}},
 "change": {"top_pct": 0.0, "hhi": -0.0006},
 "tax": {"realized_gain_total": 946.27, "taxable_gain": 946.27, "taxable_share_pct": 100.0, "est_tax_low": 141.94, "est_tax_high": 227.11, "holding_period_known": false, "flags": ["holding period unknown: ..."]},
 "drift": [{"key": "equity", "target_pct": 40.0, "before_drift_pts": 5.59, "after_drift_pts": 4.6}],
 "flags": ["..."], "assumptions": {"long_term_rate": 0.15, "short_term_rate": 0.24, "cost_method": "average cost per symbol (lot dates are not available)", "holding_period": "unknown, so tax is a low-high range"},
 "educational_only": true, "note": "Educational what-if only. Fermin Terminal never places trades.", "disclaimer": "..."}
```
`tax` is null for invest actions; `drift` appears only when class targets exist. Sale proceeds stay in cash in the after-state.
- `GET /plan?band=5&contribution=0`: suggested sells and buys that return to target. `class_trades` and `symbol_trades` are two views of the same goal (do not do both).
```json
{"class_trades": [{"action": "sell", "symbol": "PLTR", "asset_class": "equity", "dollars": 2525.89, "shares": 14.72, "est_tax": {"taxable_gain": 1963.43, "est_tax_low": 294.51, "est_tax_high": 471.22, "flags": ["..."]}},
                  {"action": "buy", "asset_class": "etf", "dollars": 11642.39, "note": "Pick the fund or holding yourself; this only sizes the gap."}],
 "symbol_trades": [], "totals": {"sell_dollars": 11298.6, "buy_dollars": 11642.4, "est_tax_low": 0, "est_tax_high": 0}, "tips": ["..."]}
```
Without targets: `has_targets: false` and a `message`.
- `GET /lots`: per position and account unrealized gain/loss (average cost, `holding_period: "unknown"`), plus harvest candidates reused from the advisor's `tax-loss-harvest` play (taxable accounts only).
```json
{"positions": [{"symbol": "SCHD", "account_id": "rh-roth", "account": "Robinhood Roth IRA", "taxable": false, "asset_class": "etf", "quantity": 110, "value": 3093.2, "cost_basis": 2904.0, "avg_cost": 26.4, "unrealized_gain": 189.2, "gain_pct": 6.52, "holding_period": "unknown"}],
 "totals": {"unrealized_gains": 21000.0, "unrealized_losses": -350.0, "taxable_positions": 8},
 "harvest_candidates": [{"symbol": "XYZ", "unrealized_loss": 420.0, "accounts": ["Schwab Brokerage"]}],
 "harvest": {"est_tax_saving": 63.0, "steps": ["..."], "caveat": "...", "assumptions": ["..."]}}
```
`harvest` is null when there are no candidates.

## Manual assets: /api/assets
Code: `hub/assets.py`, `hub/assets_api.py`. Kinds: assets `home, vehicle, private, wallet, other_asset`; liabilities `loan, mortgage, other_liability`. Enter liabilities as a positive amount owed. Optional assumptions: `growth_pct` (annual %, assets), `apr_pct` and `monthly_payment` (liabilities amortize from `as_of`, floored at 0). `as_of` defaults to today.

- `GET /`, `POST /` (201), `GET /{id}`, `PUT /{id}` (partial), `DELETE /{id}`; 422 on bad input, 404 if unknown. Writes call `portfolio.refresh()`.
```json
POST /api/assets  {"name": "House", "kind": "home", "value": 400000, "growth_pct": 3, "as_of": "2026-12-11", "notes": ""}
-> {"id": 1, "name": "House", "kind": "home", "category": "asset", "value": 400000.0, "current_value": 400000.0, "signed_value": 400000.0,
    "growth_pct": 3.0, "apr_pct": null, "monthly_payment": null, "as_of": "2026-12-11", "notes": "", "assumptions": {"growth_pct": 3.0, "...": "..."}}
GET /api/assets -> {"items": [...], "totals": {"assets": 400000.0, "liabilities": -0.0, "net": 400000.0, "count": 1}, "kinds": {"home": "asset", "...": "..."}}
```
**Rollup shape:** when items exist, `GET /api/summary` gains accounts like `{"id": "manual-1", "institution": "Manual", "name": "House", "type": "manual", "balance": 400000.0, "cash": 0.0, "source": "manual", "holdings": []}` (liabilities have negative balances), they count in `assets`, `liabilities`, `net_worth` and `institutions`, and `allocation` gains `{"key": "manual", "label": "Manual assets"}`. With no items nothing changes. Manual items are not in the cash allocation and are excluded from rebalancing.

## Health: /api/health
Code: `hub/health.py`, `hub/health_api.py`. `connectors.gather()` records each connector's success or failure. Status: `ok`, `stale` (no success for 24h, or Schwab login expiring within 2 days, or never synced) or `error` (last attempt failed, or Schwab login expired). Manual accounts are always `ok`.

- `GET /`
```json
{"as_of": "2026-12-11T09:00:00+00:00", "stale_after_hours": 24,
 "connectors": [{"connector": "Schwab", "status": "stale", "last_success": "2026-12-11T08:55:00+00:00", "last_attempt": "2026-12-11T08:55:00+00:00",
                 "age_hours": 0.1, "message": "Schwab login expires in 1.5 days.", "fix_hint": "Repeat the Schwab login under Connect accounts; Schwab requires it every 7 days.",
                 "reauth": {"days_remaining": 1.5, "cycle_days": 7}}],
 "accounts": [{"account_id": "sch-brk", "institution": "Schwab", "name": "Brokerage", "source": "schwab", "connector": "Schwab", "status": "stale", "message": "...", "fix_hint": "...", "reauth": {"days_remaining": 1.5, "cycle_days": 7}}]}
```
`reauth` is non-null only for Schwab with a token file. Days come from the token's `creation_timestamp` when present, else the file's modified time.
- `GET /overall` -> `{"status": "ok|stale|error", "message": "All connected accounts are up to date.", "counts": {"ok": 9, "stale": 0, "error": 0}, "issues": [{"connector": "Schwab", "status": "stale", "message": "...", "fix_hint": "..."}], "demo": true, "disclaimer": "..."}`

## Disclaimers
`hub/disclaimers.py`: constants `EDUCATIONAL`, `NOT_A_RECOMMENDATION`, `DATA_DELAYED`, `FORECASTS_NOT_PREDICTIONS`, `TAX_ESTIMATE`, `NO_TRADES`, plus `block(*extra)` which returns `{"disclaimer", "disclaimers"}`. Show `disclaimer` in a footer wherever these screens render money figures.
