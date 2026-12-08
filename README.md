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

Keyboard: `1`-`9` switch screens, `/` focuses the command bar, type a ticker (`NVDA`) or a command (`NEWS`, `SCREEN`, `PORT`, `RES`, `TREE`) and press Enter. `Esc` closes the quote drawer.

## Screens

| # | Screen | What it shows |
|---|---|---|
| 1 | Nexus | The living tree of your finances, with an inflow feed of what just arrived |
| 2 | Overview | Net worth, today's move, allocation, net-worth history, markets, research and headlines |
| 3 | Portfolio | Every holding combined across brokers, plus each account and its positions |
| 4 | Markets | Indices, sector heatmap, watchlist |
| 5 | Screener | Filter large caps by sector, price and day change, with presets |
| 6 | Newswire | WSJ, CNBC, MarketWatch, Reuters, Yahoo, Seeking Alpha and Fed headlines |
| 7 | Research Desk | Notes from the three agents, filter, pin, or run an agent now |
| 8 | Cash Flow | 30-day income, spending by category, transactions |
| 9 | Connect accounts | Link Robinhood, Schwab, banks (Plaid) or upload a CSV, all in the app |
| 0 | Trading Feeds | Streaming prices with sparklines, alert rules with pop-ups, US economic calendar and upcoming earnings |

## Connecting real accounts

Open **Connect accounts** (press `9`, or click "connect" under DEMO data). Each card walks you through linking, step by step. As soon as one account is connected the hub switches from demo data to your real numbers; disconnect everything and it goes back to demo.

| Source | What you do in the app | Notes |
|---|---|---|
| Robinhood | Enter your email and password, then the 2FA code (or approve the login in the Robinhood app) | Robinhood has no official API for personal apps, so this uses the open-source `robin_stocks` library, read-only |
| Charles Schwab | One time: create a free app at developer.schwab.com with callback `https://127.0.0.1:8182`. Then enter its key and secret, log in at Schwab, and paste back the address you land on | Official Schwab API. Schwab makes you repeat the login every 7 days ("Manage" on the card) |
| Banks & credit cards | One time: paste free Plaid keys from dashboard.plaid.com. Then "Link a bank" opens Plaid's secure window for each bank | Your bank password goes to Plaid and your bank, never to this app. Try it first in Sandbox with `user_good` / `pass_good` |
| CSV statement | Upload a transactions export from any bank's website | No sign-up at all |

Where credentials go: Windows Credential Manager (or macOS Keychain) through `keyring`, falling back to `data/secrets.json` if no vault is available. They are never sent to the browser, and every connection is read-only. Nothing in the hub can place trades or move money.

The server only answers on `127.0.0.1`, rejects requests addressed to any other host name, and refuses write requests that don't come from its own page, so other websites you visit can't reach it.

`HUB_MODE` in `.env`: `auto` (default) uses demo data until something is connected, `demo` always shows demo data, `live` shows only real sources. Values in `.env` still work as a manual alternative to the in-app flow.

## Trading feeds

Press `0` (or type `FEED`, `ALERTS` or `CAL`) for the Trading Feeds screen.

- **Live prices** for your watchlist, your holdings and the main index ETFs, each with a two-minute sparkline. Rows flash green or red on every tick.
- **Alerts**: a rule for any ticker (or `*` for all of them) on day move %, price above, price below, or a fast move within 5 minutes. A fired alert pops up on whatever screen you're on, shows a count on the menu, and can raise a desktop notification while the tab is in the background. A default rule flags any 3% day move (`FEED_ALERT_MOVE_PCT`).
- **Calendar**: this week's US economic releases (CPI, jobs, FOMC and so on) with impact, forecast and prior, and earnings dates for what you own and watch over the next 45 days.

Where the prices come from, best first. The status line at the top of the screen says which one is running.

| Source | Set up | Freshness |
|---|---|---|
| Finnhub | Free key from finnhub.io, put it in `.env` as `FINNHUB_API_KEY` | Real time, trade by trade, for US stocks, ETFs and crypto. Index levels and mutual funds aren't on the free stream |
| Yahoo (yfinance) | Nothing | 1-minute bars, polled every `FEED_POLL_SECONDS` (15 by default) |
| Demo | Nothing | Simulated ticks, used only when no feed is reachable |

The economic calendar comes from the free ForexFactory weekly feed. Earnings come from Finnhub when the key is set, otherwise from Yahoo.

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
tests/                pytest suite, runs offline
```

Run the tests with `python -m pytest -q`.
