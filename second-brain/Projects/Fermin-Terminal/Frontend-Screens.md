---
tags: [fermin-terminal, frontend]
---
# Frontend screens: Forecast and Money Plays
Back to [[Home]]. APIs: [[Projects/Fermin-Terminal/Forecast-API]], [[Projects/Fermin-Terminal/Advisor-API]]. Log: [[Projects/Fermin-Terminal/Build Log]].

![[forecast-screen.png]]
![[money-plays-screen.png]]

## Forecast (key `9`, commands `FCST`, `FORECAST`)
- **Controls**: horizon (1/5/10/20y), monthly contribution slider ($0 to $10,000), "Today's dollars" inflation switch (2.5%/yr). Choices persist in `localStorage` (`fermin.forecast`). Changes update the fan, goal card and net-worth panel in place after a short debounce.
- **Portfolio outlook**: Monte Carlo fan (median line, middle 50% and 90% bands, dashed money-put-in baseline), headline median, likely range, chance of ending below what you put in, and a by-horizon table. Hover or use Left/Right/Home/End on the focused chart.
- **Will you hit your goal?**: editable target and years, probability with an on track / borderline / behind chip, the monthly amount needed for 85%, weak/median/strong outcomes, and chance-by-contribution bars.
- **Stress tests**: five scenarios on your real holdings with dollar and percent impact, a diverging bar, and the three hardest-hit (or best) positions.
- **Risk**: diversification gauge with a plain-English reading, volatility, beta, 1-in-20 bad month, top-3 concentration, largest positions, warnings.
- **Cash, next 90 days** (balance with 10th-90th percentile band, upcoming items) and **Net worth trajectory** (history plus projected bands).
- The not-a-prediction disclaimer shows under the fan and in the page footer. Every panel has its own loading and error state with Retry.
- **Quote drawer**: type a ticker (or click a row) and the drawer gets a Forecast section: outlook label, confidence, 30/90/180-day cone chart and table, trend, momentum, volatility regime, drawdown.

## Money Plays (key `0`, commands `PLAYS`, `MONEY`, `ADV`)
- **Wealth Score**: gauge, grade, six sub-score bars, top 3 levers (click one to open its play).
- **This month's plan**: top actions with monthly dollar impact, effort, risk.
- **Ranked plays**: category filter chips, expandable cards (range low to high, effort, risk chip, time to cash, steps, "the catch", assumptions, "Verify live" badge). The top 8 show first; "Show all" reveals the rest. Chips from `missing_inputs` jump to the matching profile field.
- **Next best dollar**: amount input and presets, ordered allocation list with expected yearly value.
- **Your profile**: income, spending, age, side-hustle hours, employer match, emergency months, tax bracket, goals, risk tolerance, skills, HSA/ESPP/RSU/hide-bonuses. Saved with `POST /api/advisor/profile` (merge, so stored fields not on the form survive); score, plan, plays and the waterfall refresh afterwards.
- Disclaimer and "rates as of" date sit at the bottom.

## Overview teasers
Three cards under the KPI row: Wealth Score (links to `#plays`), best play, and the 10-year median projection (links to `#forecast`). Each loads on its own and degrades to "not available" without blocking the Overview.

## Keyboard
`1`-`9`, `0` switch screens in rail order (Nexus, Overview, Portfolio, Markets, Screener, Newswire, Research, Cash Flow, Forecast, Money Plays); `C` opens Connect accounts (always last). `/` focuses the command bar. `F`, `N` and `AI` are no longer commands, so those tickers open a quote. Prefix `$` to force a quote for any ticker that is also a command (`$CASH`). `?` opens the shortcut help.

## File map
| File | Role |
|---|---|
| `web/forecast.js` | `FC` helpers (`bandChart`, `gauge`, `load` with Retry), Forecast view, `window.Forecast.quote/teaser` |
| `web/plays.js` | Money Plays view, `window.Teasers.mount` |
| `web/screens.css` | styles (`fx-` forecast, `mp-` plays) |
| `web/app.js` | `registerView` hook, VIEW_ORDER, COMMANDS, key handling, drawer section, Overview teaser slot |
| `web/index.html` | nav items, script and stylesheet tags (forecast.js, plays.js before app.js) |

New scripts publish views through `window.EXTRA_VIEWS`; `app.js` registers them with `registerView(key, title, fn)` right after `TITLES`.

## Known issues
- In offline or blocked-network environments the first history fetch can take about 16 seconds and the first sector heatmap close to 50 seconds (backend retries Yahoo). Reads to `/api/market/*` and `/api/forecast/*` now wait 45 s (others 20 s) and show a "still working" toast after 6 s; the heatmap and the Overview side panels load independently so they never block their screen.
- Charts are SVG; the fan's x axis is by year, the cash chart's by day.

## 2026-12-11 UI polish pass
- **Chrome**: skip link, `DEMO DATA` pill and rail note when every account is demo, tape pause button, footer with "Educational information, not financial advice. Data may be delayed." and a Keyboard shortcuts button on every screen. Under 760px the rail is a horizontal labelled strip.
- **First run**: dismissible welcome card (Nexus bottom-left, top of Overview) while data is demo, remembered in `localStorage` key `fermin.welcome`. CTAs: Connect an account, Upload a CSV (opens the Connect screen and the CSV drawer), Take the tour (six-step non-modal tour through Nexus, Overview, command bar, Forecast, Money Plays, Connect).
- **Help**: `?` or the footer button opens the shortcut dialog (focus trapped, Esc closes). Typing an unknown word shows a toast instead of opening an empty quote.
- **States**: skeletons replace "Loading…" everywhere (screen, panel, drawer, chart); empty states carry a next step (Connect, Upload a CSV, Run the Market Briefing, Clear filters, Open profile); errors say what happened in plain words with Retry. Market, forecast and quote reads wait up to 45 s.
- **Tables**: scroll sideways inside the panel on phones, sticky header on desktop, sortable headers and rows are keyboard operable, per-account position tables gained headers.
- **Charts**: line charts are focusable and read with arrow keys, donut and bar charts have text alternatives, the heatmap cells are buttons.
