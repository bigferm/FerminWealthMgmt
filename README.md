# Fermin Terminal

A private, local finance hub: every account in one place, live market feeds, a screener and newswire, and an always-on research desk of Claude agents. It runs on your machine at `http://127.0.0.1:8777` and nothing leaves it except calls to the data sources you turn on.

![Nexus](docs/nexus.jpg)

The home screen, **Nexus**, is an immersive scene: a vast luminous tree rising out of a night-sky horizon. Each great branch is a stream of your financial life (portfolio, markets, newswire, research, side income, cash flow), each light at a branch tip is one live item (a holding, an index, a headline, an agent's note), and pulses of light flow down the branches into the trunk as information arrives. Hover a light to read it, click to open it. Every other screen is glass laid over the same living scene.

## Quick start (Git Bash on Windows)

```bash
git clone https://github.com/bigferm/FerminWealthMgmt.git
cd FerminWealthMgmt
./run.sh
```

Then open http://127.0.0.1:8777. The first run creates a `.venv`, installs packages and copies `.env.example` to `.env`. With no setup it runs on realistic demo data, so you can explore everything right away.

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
| 9 | Connections | Which sources are live and how to connect more |

## Connecting real accounts

Edit `.env` (it is git-ignored, never commit it), set `HUB_MODE=live`, then restart `./run.sh`.

- **Robinhood**: `pip install robin-stocks`, then fill `ROBINHOOD_USERNAME` / `ROBINHOOD_PASSWORD`. Robinhood has no official API; this uses the community `robin_stocks` library, read-only. The first start asks for your MFA code in the terminal and caches the session.
- **Schwab**: register a free app at developer.schwab.com (Trader API, Individual), fill `SCHWAB_APP_KEY` / `SCHWAB_APP_SECRET`, then run `pip install schwab-py` and `python -m hub.connectors.schwab` once to log in through the browser. Schwab requires this browser login again every 7 days.
- **Banks and cards via Plaid**: `pip install plaid-python`, fill `PLAID_CLIENT_ID` / `PLAID_SECRET`, link accounts with Plaid Link and put the access tokens in `PLAID_ACCESS_TOKENS`.
- **Banks via CSV (no signup)**: export transactions from your bank and drop the file in `data/imports/`, named `Institution__Account name__type.csv`, for example `Chase__Checking__checking.csv`.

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
web/                  dashboard (plain HTML/CSS/JS, no build step)
  world.js            the Nexus scene (canvas)
tests/                pytest suite, runs offline
```

Run the tests with `python -m pytest -q`.
