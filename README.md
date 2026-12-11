# Fermin Terminal

A private, local finance hub: every account in one place, live market feeds, a screener and newswire, and an always-on research desk of Claude agents. It runs on your machine at `http://127.0.0.1:8777` and nothing leaves it except calls to the data sources you turn on.

![Nexus](docs/nexus.jpg)

The home screen, **Nexus**, is an immersive 3D scene: a vast luminous tree standing on a dark mirror-flat plain under a star sphere, with the camera slowly orbiting it (drag to turn it yourself). Each great branch is a stream of your financial life (portfolio, markets, newswire, research, side income, cash flow), each light at a branch tip is one live item (a holding, an index, a headline, an agent's note), new information arrives as comets that streak in from deep space to a branch and race down into the trunk, sending a shockwave across the plain, and the price histories of your top holdings orbit the tree as ribbons of light with fast-running heads. Hover a light to read it, click to open it. Every other screen is glass laid over the same living scene.

## Install the desktop app (Windows)

In Git Bash:

```bash
git clone https://github.com/bigferm/FerminWealthMgmt.git
cd FerminWealthMgmt
./install-windows.sh
```

This sets everything up and puts **Fermin Terminal** on your Desktop and in the Start menu. It opens in its own window (Windows' built-in Edge WebView2 engine), with no browser, tabs or address bar. To also start it when you sign in, so the research agents keep running, use `./install-windows.sh -Autostart`.

Updates: the app runs straight from this folder, which tracks the project's GitHub branch. When new changes are pushed, an **Update ready** button appears in the top bar. Click it and the app pulls the changes, installs any new packages and restarts itself.

If you'd rather use a browser, `./run.sh` starts the same hub at http://127.0.0.1:8777. With no accounts connected it runs on realistic demo data.

Keyboard: `1`-`9` and `0` open the first ten screens in rail order (`C` opens Connect accounts, `A` opens the alerts panel), `/` focuses the command bar. Type a ticker (`NVDA`) to open a quote, or put a colon in front for a command: `:brief`, `:alerts`, `:rebal`, `:assets`, `:news`, `:screen`, `:port`, `:mkt`, `:res`, `:cash`, `:fcst`, `:plays`, `:connect`, `:tree`, `:help`. Long unambiguous commands (`NEWS`, `BRIEF`, `REBAL`, `ASSETS`, `ALERTS`, `PLAYS`, `FCST`) also work bare; words that are real tickers (`RES`, `CASH`, `HOME`, `TREE`, `LINK`) need the colon, and `$` forces a quote (`$CASH`). `?` lists every shortcut, `Esc` closes the quote drawer and the alerts panel.

## Screens

The left menu is grouped into sections. Keys apply to the first ten.

| Key | Section | Screen | What it shows |
|---|---|---|---|
| 1 | Home | Nexus | The living tree of your finances, with an inflow feed of what just arrived |
| 2 | Home | Overview | Net worth, today's move, allocation, net-worth history, markets, research and headlines |
| 3 | Money | Portfolio | Every holding combined across brokers, plus each account (including manual ones) and its positions |
| 4 | Money | Cash Flow | 30-day income, spending by category, transactions |
| 5 | Money | Assets | Homes, vehicles, private holdings, wallets and loans you enter by hand, with growth assumptions, counted in net worth |
| 6 | Money | Rebalance | Target allocation, drift table, what-if builder with estimated tax, suggested trades (educational, nothing is placed) |
| 7 | Markets | Markets | Indices, sector heatmap, watchlist |
| 8 | Markets | Screener | Filter large caps by sector, price and day change, with presets |
| 9 | Markets | Newswire | WSJ, CNBC, MarketWatch, Reuters, Yahoo, Seeking Alpha and Fed headlines |
| 0 | Intelligence | Research Desk | Notes from the three agents, filter, pin, or run an agent now |
| | Intelligence | Forecast | Monte Carlo fan chart, goal odds, stress tests, risk, 90-day cash and net-worth outlook |
| | Intelligence | Money Plays | Wealth Score, this month's plan, ranked plays, next-best-dollar tool, profile |
| | Intelligence | Brief | The weekly portfolio brief as a one-page read; generate now, history, copy or download as markdown |
| | System | Alerts | Active alerts by severity and the rules editor (the bell in the top bar opens the same list) |
| C | System | Connect accounts | Link Robinhood, Schwab, banks (Plaid) or upload a CSV, plus per-account sync status |

The dot next to the bell is the overall sync health (ok, stale, error); hover it for the reason and the fix.

## Connecting real accounts

Open **Connect accounts** (press `C`, or click "connect" under DEMO data). Each card walks you through linking, step by step. As soon as one account is connected the hub switches from demo data to your real numbers; disconnect everything and it goes back to demo.

| Source | What you do in the app | Notes |
|---|---|---|
| Robinhood | Enter your email and password, then the 2FA code (or approve the login in the Robinhood app) | Robinhood has no official API for personal apps, so this uses the open-source `robin_stocks` library, read-only |
| Charles Schwab | One time: create a free app at developer.schwab.com with callback `https://127.0.0.1:8182`. Then enter its key and secret, log in at Schwab, and paste back the address you land on | Official Schwab API. Schwab makes you repeat the login every 7 days ("Manage" on the card) |
| Banks & credit cards | One time: paste free Plaid keys from dashboard.plaid.com. Then "Link a bank" opens Plaid's secure window for each bank | Your bank password goes to Plaid and your bank, never to this app. Try it first in Sandbox with `user_good` / `pass_good` |
| CSV statement | Upload a transactions export from any bank's website | No sign-up at all |

Where credentials go: Windows Credential Manager (or macOS Keychain) through `keyring`, falling back to `data/secrets.json` if no vault is available. They are never sent to the browser, and every connection is read-only. Nothing in the hub can place trades or move money.

The server only answers on `127.0.0.1`, rejects requests addressed to any other host name, and refuses write requests that don't come from its own page, so other websites you visit can't reach it.

`HUB_MODE` in `.env`: `auto` (default) uses demo data until something is connected, `demo` always shows demo data, `live` shows only real sources. Values in `.env` still work as a manual alternative to the in-app flow.

## The research desk

Three agents run on a schedule whenever the hub is running, using Claude with live web search:

| Agent | Default interval | Job |
|---|---|---|
| Long-Term Investing Desk | 12 h | Durable 3-10 year ideas, thesis and risks, concentration and rebalancing flags based on your actual allocation |
| Side-Income Scout | 24 h | Live sign-up bonuses, freelance angles, small online businesses and cash-yield moves, with realistic upside and the catch |
| Market Briefing | 2 h | What moved, why, and catalysts to watch for your watchlist |

To turn on live research, run `ant auth login` once (or set `ANTHROPIC_API_KEY` in `.env`). Without credentials the agents file sample notes so the desk isn't empty. Model, effort and intervals are in `.env`; each run costs API tokens, so longer intervals or `AGENT_EFFORT=low` keep it cheap. Agents only read and write notes. Nothing in this app can place trades.

For 24/7 research, leave the hub running (or start it at login with Windows Task Scheduler pointing at `run.sh` through Git Bash).

## Market data

Quotes, history and the screener come from Yahoo Finance via `yfinance` (free, delayed). If it can't be reached, the hub falls back to demo prices and marks them `demo`. Edit `WATCHLIST` in `.env`.

## Project layout

```
hub/
  app.py              FastAPI server and JSON API
  portfolio.py        rolls all accounts into one net-worth picture
  connectors/         robinhood, schwab, plaid_bank, csv_import, mock (demo)
  market/             quotes, screener, heatmap (yfinance), news (RSS)
  agents/             Claude research agents and the web-search client
  scheduler.py        background jobs: agents + net-worth snapshots
  db.py               SQLite at data/hub.db
  desktop.py          the desktop app window (pywebview), starts the hub itself
  updater.py          checks GitHub for new commits, pulls and restarts
windows/              installer helpers (shortcuts, finding the real Python)
web/                  dashboard (plain HTML/CSS/JS, no build step)
  world.js            the Nexus scene (canvas)
  forecast.js         Forecast screen + quote-drawer forecast
  plays.js            Money Plays screen + Overview teasers
  brief.js            Brief screen
  alerts.js           bell, alerts panel and screen, rules editor, sync-health dot and panel
  rebalance.js        Rebalance screen
  assets.js           Assets screen (manual assets and liabilities)
  screens.css         styles for the screens above
tests/                pytest suite, runs offline
```

Run the tests with `python -m pytest -q`.
