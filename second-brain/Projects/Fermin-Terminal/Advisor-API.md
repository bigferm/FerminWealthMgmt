---
tags: [fermin-terminal, api]
---
# Advisor API (money-making engine)
Back to [[Home]]. See also [[Projects/Fermin-Terminal/Build Log]], [[Decisions/2026-12-11 Advisor is rules-based and deterministic]], [[Decisions/2026-12-11 Advisor rates are editable assumptions]].

A deterministic, offline rules engine over `portfolio.summary()` (real or demo data). It returns ranked "plays" (ways to make or save money), a Wealth Score, a monthly plan and a "next best dollar" waterfall. The LLM research agents are separate. Every response carries a `disclaimer` (educational only, not financial advice) and `rates_as_of` (all rates and limits are editable assumptions, never live quotes).

Code: `hub/advisor.py` (engine), `hub/advisor_api.py` (router), `hub/advisor_store.py` (profile persistence, table `advisor_profile`, created lazily). The lead registers it in `hub/app.py` with `from hub.advisor_api import router` and `app.include_router(router)`. Write requests need the `X-Hub: 1` header at the app level.

## Endpoints
All under `/api/advisor`. All GETs are instant and offline.

### GET /plays
Query: `category` (exact match, see catalogue), `limit` (0 = all), `min_gain` (dollars).
```json
{
  "disclaimer": "Educational information only, not financial, tax, ...",
  "as_of": "2026-12-11", "rates_as_of": "2026-12-11", "data_source": "demo",
  "count": 20,
  "plays": [{
    "rank": 1, "id": "debt-payoff", "category": "debt",
    "title": "Pay off Amex Gold Card",
    "why": "Amex Gold Card carries $1,284 at about 22.0% (APR assumed, enter yours in the profile). ...",
    "est_annual_gain": 282.55, "est_low": 226.04, "est_high": 282.55,
    "assumptions": ["APR 22.0% (assumed)", "Equity return assumption 7%"],
    "effort_minutes": 30, "risk": "low", "time_to_cash": "immediately (interest stops accruing)",
    "steps": ["Send every spare dollar ...", "..."],
    "caveat": "Guaranteed return, but only if the APR is what we assume. ...",
    "confidence": 0.9, "priority": 254.3, "needs_live_verification": false
  }],
  "totals": {"count": 20, "est_annual_gain": 21000.0, "est_low": 9000.0, "est_high": 38000.0, "note": "Plays overlap ..."},
  "inferred": {"annual_income": 124911.11, "income_inferred": true, "monthly_expenses": 3428.9,
               "expenses_inferred": true, "months_of_cash": 7.3, "savings_rate": 0.56, "window_days": 30},
  "missing_inputs": [{"field": "employer_match_pct", "unlocks": "exact employer match capture"}],
  "assumptions": {"hysa_apy": 0.04, "...": "..."},
  "categories": ["bonus", "cash-yield", "debt", "income"]
}
```
Some plays carry extras: `subscriptions` (subscription-audit), `positions` (tax-loss-harvest), `drift` (rebalance), `weight_pct`/`symbol` (concentration), `annual_dividends` (dividend-income). `priority` = `est_annual_gain * confidence (+ non-dollar value) * risk_multiplier / ((effort_minutes + 30) / 60)`, with risk multipliers low 1.0, med 0.7, high 0.4: risk-adjusted expected dollars per hour of effort. `est_low`/`est_high` bound `est_annual_gain`. Plays with `needs_live_verification: true` (sign-up bonuses) must be shown with a "verify live" badge.

### GET /score
```json
{
  "disclaimer": "...", "as_of": "2026-12-11", "rates_as_of": "2026-12-11", "data_source": "demo",
  "score": 93, "grade": "A", "no_data": false,
  "sub_scores": {
    "savings": {"score": 100, "detail": "Savings rate 56% vs target 20%."},
    "safety": {"score": 100, "detail": "7.3 months of expenses in cash vs 6 target."},
    "debt": {"score": 97, "detail": "..."}, "diversification": {"score": 81, "detail": "..."},
    "growth": {"score": 90, "detail": "..."}, "tax": {"score": 80, "detail": "Open items: ira-room"}
  },
  "weights": {"savings": 0.2, "safety": 0.2, "debt": 0.2, "diversification": 0.15, "growth": 0.15, "tax": 0.1},
  "levers": [{"sub_score": "diversification", "points_available": 2.9, "current": 81,
              "action": "Rebalance back toward your target mix", "play_id": "rebalance", "est_annual_gain": 149.08}]
}
```
`levers` has at most 3 entries, largest `points_available` first. With no accounts: `score: 0`, `grade: "n/a"`, `no_data: true`. A sub-score with missing inputs is 50 and has `insufficient_data: true`.

### GET /plan
```json
{
  "disclaimer": "...", "as_of": "2026-12-11", "rates_as_of": "2026-12-11", "data_source": "demo",
  "month": "2026-12",
  "actions": [{"rank": 1, "play_id": "debt-payoff", "title": "Pay off Amex Gold Card",
               "action": "Send every spare dollar ...", "effort_minutes": 30, "risk": "low",
               "annual_impact": 282.55, "monthly_impact": 23.55, "needs_live_verification": false}],
  "total_annual_impact": 1500.0, "total_effort_minutes": 250
}
```
Top 5 plays, at most 2 per category. `action` is the first step of the play.

### GET /waterfall?amount=
`amount` > 0 and <= 1e9 (default 1000; 422 otherwise). Returns where the next dollars should go, in order: starter emergency fund, employer match, debt at 8%+, full emergency fund, HSA, IRA, debt at 4-8%, 401(k), taxable investing.
```json
{
  "amount": 10000.0,
  "allocations": [{"step": "debt-amex-gold-card", "label": "Pay off Amex Gold Card (22.0%)", "amount": 1284.32,
                   "cap": 1284.32, "expected_annual_value": 282.55, "annual_rate": 0.22, "why": "..."}],
  "unallocated": 0.0, "expected_annual_value": 900.0,
  "order": ["debt-amex-gold-card", "ira", "k401-max", "taxable"], "note": "Order: ...",
  "disclaimer": "...", "rates_as_of": "2026-12-11"
}
```
`cap` is `null` for the uncapped taxable step. `/plays` internally also computes presets for $1,000 and $10,000 (`advisor.advise(...)["waterfalls"]`) but the HTTP surface is this endpoint.

### GET /profile
```json
{"disclaimer": "...", "rates_as_of": "2026-12-11",
 "profile": {"annual_income": null, "age": 35, "risk_tolerance": "moderate", "side_hours_per_week": 5, "skills": [],
             "tax_bracket": 0.24, "goals": [], "monthly_expenses": null, "emergency_months": 6, "...": "..."},
 "stored_keys": ["age"], "defaults": {"...": "..."}}
```
`profile` is the effective profile (stored values over defaults). `stored_keys` are the keys the user has set.

### POST /profile and PUT /profile
Body is a JSON object of profile fields. POST merges into the stored profile; PUT replaces it (omitted fields revert to defaults). Both return the same shape as GET. Invalid values return 422 with `{"detail": "risk_tolerance must be one of ..."}` and persist nothing. Unknown keys are ignored. Percent-style fields accept either fractions or percents (`0.24` or `24`; values above 1 are treated as percents): `tax_bracket`, `card_apr`, `mortgage_rate`, `cashback_rate`, `savings_apy`. Percent-number fields (`employer_match_pct`, `k401_contrib_pct`, `espp_contrib_pct`, `espp_discount_pct`, `savings_target_pct`, `concentration_pct`) are plain percents (4 means 4%).

Profile fields: `annual_income` (gross; inferred from deposits when null), `age`, `risk_tolerance` (conservative, moderate, aggressive), `side_hours_per_week`, `skills` (list of: coding, design, writing, teaching, languages, finance, music, fitness, video, photography, handy, admin, sales, driving, consulting), `tax_bracket`, `goals`, `monthly_expenses`, `emergency_months`, `savings_target_pct`, `employer_match_pct`, `employer_match_rate`, `k401_contrib_pct`, `k401_contributed_ytd`, `ira_contributed_ytd`, `hsa_eligible`, `hsa_family`, `hsa_contributed_ytd`, `has_espp`, `espp_discount_pct`, `espp_contrib_pct`, `has_rsu`, `employer_stock_symbol`, `target_mix` (`{stocks, bonds, crypto}` percents), `concentration_pct`, `credit_limit`, `card_apr`, `cashback_rate`, `other_debts` (`[{name, balance, apr}]`), `mortgage_balance`, `mortgage_rate`, `insurance_premium_annual`, `savings_apy`, `realized_gains_ytd`, `skip_bonuses`.

## Rule catalogue
Rates and limits come from one constants block (`ASSUMPTIONS` in `hub/advisor.py`, as of 2026-12-11). They are placeholders to verify, not live quotes.

| Play id(s) | Category | Fires when | Key assumptions |
|---|---|---|---|
| idle-cash-checking | cash-yield | checking > max($1,000, 1 month expenses) + $500 | HYSA 4.0% vs checking 0.1% |
| idle-cash-brokerage | cash-yield | brokerage cash > max($500, 3% of invested) + $500 | MMF 4.0% vs sweep 0.5% |
| idle-cash-savings | cash-yield | profile `savings_apy` is 1+ point below HYSA | HYSA 4.0% |
| emergency-fund | safety-net | cash covers fewer months than `emergency_months` | months from profile or transactions; value = interest on gap, plus non-dollar weight |
| debt-payoff-N | debt | any debt APR >= 5% (hard payoff at >= 8%, hedged between) | card APR 22% unless profile; equity return 7% |
| credit-utilization | credit | `credit_limit` known and utilization > 10% | 30% and 10% score thresholds |
| k401-match / k401-match-check | employer | match known and under-captured / has 401(k) but no match recorded | match rate 1.0; generic check assumes 3% |
| ira-room | retirement | IRA room >= $500 | limit $7,500 (+$1,100 at 50), Roth phase-out $153k single |
| hsa-room | retirement | `hsa_eligible` and room >= $200 | limit $4,400 / $8,750, bracket + 7.65% FICA |
| tax-loss-harvest | tax | taxable position below cost by >= max($100, 5%) | $3,000 cap, 15% cap gains, no dates assumed |
| gain-holding-period | tax | taxable unrealized gains >= $2,000 | 20% of gains assumed short-term; no dates assumed |
| asset-location | tax | bonds or 3%+ yielders in taxable while sheltered accounts exist | yield table by ticker/class |
| rebalance | portfolio | any of stocks/bonds/crypto drifts >= 5 points from target (cash excluded) | default mix by risk tolerance; 0.4% benefit on dollars moved |
| concentration-SYM | portfolio | single stock/crypto > `concentration_pct` of invested | 1.5%/yr unrewarded-risk cost on excess |
| dividend-income | income | any invested assets | ticker yield table; informational, not alpha |
| covered-calls | income | 100+ shares and >= $3,000 in a stock | 6%/yr premium |
| fund-overlap-GROUP, fund-overlap-index-vs-total, fund-fees-SYM | portfolio | 2+ funds on one index; S&P 500 plus total market; expense ratio >= 0.20% | expense-ratio table |
| subscription-audit | spending | recurring charges total >= $50/yr (stable amount at monthly/weekly/yearly cadence or subscription category) | 30% cut |
| savings-rate | spending | savings rate below `savings_target_pct` | half the gap closed |
| spending-outlier-CAT | spending | category > 1.5x benchmark share and >= $100/month (fixed costs excluded) | benchmark share table; 40% of excess cut |
| signup-bonuses | bonus | not `skip_bonuses`; always `needs_live_verification` | $300 placeholder; no real offers known |
| side-IDEA (top 3) | income | `side_hours_per_week` > 0; ranked by skill match then rate | 46 weeks, 70% billable, mid rate |
| rate-shop-insurance / mortgage / cards | rates | always (insurance); mortgage 0.75+ pts above market; card balance > $500 | 10% insurance saving, 6.25% market mortgage rate |
| espp, rsu-diversify | employer | `has_espp` below 15% contribution; `has_rsu` | discount from profile (default 15%) |
| cash-back | spending | estimated gain >= $50/yr | 2% flat / 4% category, 60% realized |

## Wealth Score
Weighted 0-100: savings 20%, safety net 20%, debt 20%, diversification 15%, growth 15%, tax efficiency 10%. Grades: A 90+, B 80+, C 70+, D 60+, else F. `levers` ranks sub-scores by weighted points still available and attaches the best matching play.

## Frontend notes
Always show `disclaimer`. Show `rates_as_of` near any dollar figure. Display `est_low` to `est_high` as the range and `assumptions` on expand. Badge `needs_live_verification`. Prompt the user to fill `missing_inputs` in the profile. Re-fetch after any profile write.
