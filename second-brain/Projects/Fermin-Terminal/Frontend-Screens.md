---
tags: [fermin-terminal, frontend]
---
# Frontend screens (Forecast, Money Plays, Brief, Alerts, Rebalance, Assets)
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

## 2026-12-11 Brief, Alerts, Rebalance, Assets and sync health
![[brief-screen-2026-12-11.png]]
![[rebalance-whatif-2026-12-11.png]]
![[alerts-panel-2026-12-11.png]]
APIs: [[Projects/Fermin-Terminal/Product-APIs]]. Decision: [[Decisions/2026-12-11 Navigation sections and colon commands]].

- **Navigation**: the rail has five sections (Home: Nexus, Overview. Money: Portfolio, Cash Flow, Assets, Rebalance. Markets: Markets, Screener, Newswire. Intelligence: Research Desk, Forecast, Money Plays, Brief. System: Alerts, Connect accounts). `VIEW_ORDER` follows the rail; keys `1`-`9`,`0` open the first ten, `C` Connect, `A` the alerts panel. On phones the section labels hide and the tab strip shows a divider between groups.
- **Commands**: `:name` always runs a command (`:brief :alerts :rebal :assets :news :screen :port :mkt :res :cash :fcst :plays :connect :tree :help`). Bare words work only for long, non-ticker names (`BRIEF ALERTS REBAL ASSETS NEWS SCREEN PORT MKT NEXUS FCST FORECAST PLAYS OVERVIEW CONNECT`); `RES CASH HOME TREE LINK ADV HELP` now open quotes unless prefixed. `$TICKER` still forces a quote. Documented in the `?` overlay and README.
- **Brief** (`web/brief.js`): editorial page (headline, what changed, top movers with week bars, risk flags plus six risk stats, top plays, catalysts, next actions as saved checkboxes). Generate now shows an indeterminate progress strip with phases and elapsed time; optional written summary toggle. History list; older briefs render from `/api/brief/{id}/markdown` (no JSON-by-id endpoint). Copy as markdown and Download .md use the markdown endpoint.
- **Alerts** (`web/alerts.js`): bell with unread badge (colour and number, top severity), drawer-style panel grouped Critical/Warning/Info with Dismiss, Evaluate now, link to rules. Alerts screen: same list (+ Show dismissed) and a rules editor (switch, threshold, default, Save/Discard, 422 messages inline). Polls every 2 minutes and reconciles the list by key, so nothing flashes and focus survives. `A` toggles the panel, Esc closes it.
- **Sync health**: top-bar dot (circle ok, ring stale, diamond error, plus label) with a tooltip on hover/focus, click goes to Connect accounts. That screen gained a Sync status panel (per-account badge, last sync, fix hint, Schwab login countdown, Refresh now).
- **Rebalance** (`web/rebalance.js`): persistent educational banner; target editor with slider + number per class and live sum-to-100 validation (Save disabled otherwise; Use my current mix, Scale to 100%, Clear); drift table with a diverging bar, band shading (3/5/10 pts), status chip and dollars to target; what-if builder (sell by dollars or shares, invest $N into a symbol or into underweight classes) with before/after allocation bars, concentration table, estimated tax range and its assumptions, flags; suggested trades (by class or by holding, new-money input), labelled educational. No control anywhere executes anything.
- **Assets** (`web/assets.js`): KPIs, a connected + manual = net worth bar, assets and liabilities tables, add/edit modal (kind, value, as-of, growth or APR and payment, notes), delete confirmation. Saving clears the summary cache, so Portfolio, Overview, Nexus and the mode label update.
- **Manual accounts elsewhere**: Portfolio shows the "Manual" group (liabilities in red), the allocation donut gives "Manual assets" a neutral slate, empty holdings tables show an empty state, the duplicate "manual manual" tag is gone, `isDemo` ignores manual accounts (so the DEMO pill and welcome card stay), and the connected-account count excludes them.
- **Refresh without flashing**: Overview and Markets refresh every 2 minutes via `render(false, true)`: the new screen builds off-screen, waits until every panel has loaded (max 50 s), swaps once, skips count-ups, keeps the old screen if the refresh fails and skips while a field has focus.

| File | Role |
|---|---|
| `web/brief.js` | Brief view |
| `web/alerts.js` | `Alerts` (bell, panel, screen, rules), `Health` (dot, tooltip, panel) |
| `web/rebalance.js` | Rebalance view |
| `web/assets.js` | Assets view and modal |
| `web/screens.css` | `al-`, `hl-`, `br-`, `rb-`, `as-` classes, rail sections, top-bar tools |
