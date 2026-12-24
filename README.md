# Ferminal

A private finance hub that runs on your own computer: Robinhood, Schwab and your banks in one place, market quotes, a screener and newswire, and three Claude research agents that write notes on a schedule. It serves `http://127.0.0.1:8777`, and nothing leaves the machine except calls to the data sources you turn on.

![Ferminal](docs/ferminal.jpg)

The app is seven chapters on a reel at the foot of the screen, numbered I to VII, and every one of them ends in a money move. Behind every chapter stands the same scene: a body drawn like Obsidian's 3D graph, small nodes joined by hairline spindles, floating in violet-black space, with a heart of spindle fibres beating in its chest. Each region is one stream (money moves in the chest, research in the head, portfolio and markets in the arms, cash flow and side income in the legs, the newswire in the gut) and each light is one live item. New items arrive as comets and run along the spindles into the heart, which answers with a harder beat; every beat sends a wave of light back out through the body. Drag to turn it, scroll to move closer, click a light to open it.

## Install the desktop app (Windows)

New here? [SETUP.md](SETUP.md) walks through everything, from what to install first to connecting each account. The short version, in Git Bash:

```bash
git clone -b desktop https://github.com/bigferm/FerminWealthMgmt.git
cd FerminWealthMgmt
./install-windows.sh
```

This installs the packages and puts **Ferminal** on your Desktop and in the Start menu. It opens in its own window (the Edge WebView2 engine built into Windows) with no tabs or address bar. To start it at sign-in as well, so the research agents keep running, use `./install-windows.sh -Autostart`.

Updates: the app runs straight from this folder, which tracks the `desktop` branch on GitHub. When that branch has new commits, an **Update ready** button appears in the top bar; clicking it pulls them, installs any new packages and restarts the app.

To use a browser instead, `./run.sh` starts the same server at http://127.0.0.1:8777. Ferminal opens empty until you connect an account; set `HUB_MODE=demo` in `.env` to see sample data.

Keyboard: `1` to `7` jump to a chapter, `[` and `]` step back and forward, `8` opens Accounts, `/` focuses the command box. There you can type a ticker (`NVDA`), a command (`MOVES`, `NEWS`, `SCREEN`, `PORT`, `CASH`, `FC`, `RES`, `NOW`) or a question (`what if I put $1,000 in NVDA in 2018?`) and press Enter. `Esc` closes the quote drawer.

## Chapters

| # | Chapter | What it shows |
|---|---|---|
| I | Now | A workspace of glass panels: net worth with its chart and the next money move, an **Advice** list ranked from your alerts, moves and notes, your positions, and a watchlist |
| II | Moves | What to keep, trim, let go of and add, ranked by the dollars they touch: fund overlap, every fund looked through to the companies inside, exposure against a world-weight mix, sectors, fees, cash cushion and Roth IRA, each with its tax catch |
| III | Holdings | Net worth over time, every position combined across brokers with its verdict, allocation, and each account |
| IV | Cash | The last 30 days: money in and out, savings rate, spending by day and category, transactions, and any cash move |
| V | Future | Where your money could be in 1 to 50 years, what fund fees cost over 30, a monthly-contribution control and the **What if** box |
| VI | Markets | Today (indices, sector heatmap, watchlist, and quotes for the funds that fill your gaps), Screener and Wire |
| VII | Research | Workflows (nine analyst playbooks run on demand), notes from the three agents (the Investing agent reviews Ferminal's moves); filter, pin, or run an agent now |
| 8 | Accounts | Link Robinhood, Schwab, banks (Plaid) or upload a CSV, all inside the app |

## Forecast and the What if bot

**Forecast** projects your net worth forward. Each holding gets an expected yearly return that is mostly a long-run average for its kind of asset (about 8% for a single stock, 7.5% for a broad fund, 3.5% for cash), nudged a little by its own last five years, plus a volatility measured from its price history. The app simulates 2,000 paths year by year with whatever you add each month and shows the median outcome with a shaded band from the 10th to the 90th percentile. Switch to today's dollars to take out 2.5% inflation a year.

**What if** answers plain-English questions: "what if I put $1,000 in NVDA in 2018?", "$500 a month in VOO for 30 years", "$10k in AAPL vs MSFT for 10 years". A past start date is replayed on real closing prices first, then projected forward. "Show on the chart" lays a scenario over your own forecast. You can also type the question straight into the command bar. If Claude is signed in, it reads questions the built-in parser can't. These are estimates, not promises or advice.

## Connecting real accounts

Step-by-step instructions are in [SETUP.md](SETUP.md#4-connect-your-accounts). Open **Accounts** (press `8`, or click Accounts in the top bar). Each card walks you through linking. Holdings start coming in as soon as the first account connects.

| Source | What you do in the app | Notes |
|---|---|---|
| Robinhood | Enter your email and password, then the 2FA code (or approve the login in the Robinhood app) | Robinhood has no official API for personal apps, so this uses the open-source `robin_stocks` library, read-only |
| Charles Schwab | One time: create a free app at developer.schwab.com with callback `https://127.0.0.1:8182`. Then enter its key and secret, log in at Schwab, and paste back the address you land on | Official Schwab API. Schwab makes you repeat the login every 7 days ("Manage" on the card) |
| Banks & credit cards | One time: paste free Plaid keys from dashboard.plaid.com. Then "Link a bank" opens Plaid's own window for each bank | Your bank password goes to Plaid and your bank, never to this app. Try it first in Sandbox with `user_good` / `pass_good` |
| CSV statement | Upload a transactions export from any bank's website | No sign-up at all |

Where credentials go: Windows Credential Manager (or macOS Keychain) through `keyring`, falling back to `data/secrets.json` if no vault is available. They are never sent to the browser, and every connection is read-only. Nothing in the hub can place trades or move money.

The server only answers on `127.0.0.1`, rejects requests addressed to any other host name, and refuses write requests that don't come from its own page, so other websites you visit can't reach it.

`HUB_MODE` in `.env`: `live` (default) shows only your real sources, `demo` shows sample data. Values in `.env` still work as a manual alternative to the in-app flow.

## The research desk

Three agents run on a schedule while the app is open, using Claude with live web search:

| Agent | Default interval | Job |
|---|---|---|
| Investing | 12 h | One or two 3-10 year ideas with valuation and what would break the thesis, concentration and rebalancing flags from your actual allocation, and one tax-advantaged or index angle |
| Side income | 24 h | Four ways to earn extra this month (a live sign-up bonus, a freelance angle, a small online business, a cash-yield move), each with dollar upside, time cost and the catch. Fill in "About you" on its card in Research to fit the ideas to you |
| Market brief | 2 h | What drove the indexes, news touching your watchlist, and the week's earnings, Fed and data dates |

To turn the agents on, set `ANTHROPIC_API_KEY` in `.env` (on macOS and Linux, `ant auth login` works too). This is billed to your Anthropic Console account, separately from a Claude plan. Without credentials they stay off and Research says so; only `HUB_MODE=demo` fills the desk with sample notes. Model, effort and intervals are in `.env`; each run costs API tokens, so longer intervals or `AGENT_EFFORT=low` keep it cheap. Agents only read and write notes. Nothing in this app can place trades.

**Workflows** are analyst playbooks from Anthropic's Claude for Financial Services (Apache 2.0, in `hub/playbooks/`): portfolio review, thesis check, earnings preview and review, DCF, competitors, catalyst calendar, idea screen and sector overview. Run one from Research, or from a stock's quote drawer. Claude follows the playbook with web search, your portfolio in percentages and, for a company, its 10-K figures from EDGAR; the report lands in Research under Workflows. Each run is one Claude call with up to 12 searches.

For research around the clock, leave the app open, or install with `-Autostart` so it starts at sign-in.

### The Robinhood desk (Claude Code bridge)

Claude Code, with its read-only Robinhood connection, can leave notes in Research. It reads `GET /api/moves` as knowledge, researches with Robinhood quotes, fundamentals, analyst ratings and earnings dates, then posts to `POST /api/research/notes` (JSON `title`, `body`, optional `tags`, and `alert: true` for something that needs a look). The note shows under **Robinhood desk** in Research, and alerts put an unread count beside Research in the reel until you open it. Same local-only rules as every write (127.0.0.1, `X-Hub: 1` header). Nothing here places trades.

### AI vs SPY

Research has a second tab that scores every pick the AI makes against the same dollars put in SPY at the same moment, dividends included. Picks can't be edited or removed. The Investing agent logs its own paper picks; a Claude Code session logs one with `POST /api/picks` (header `X-Hub: 1`):

```json
{"trades": [{"symbol": "MSFT", "side": "buy", "reason": "Why it should beat SPY"}]}
```

A paper pick is $100, filled at the first market open after it is logged; `"side": "sell"` closes it. Trades the AI really placed go in with `"paper": false` plus the broker's order id as `ref`, `at` (ISO time with zone), `quantity`, `price` and `spy_price` (SPY at that minute). Nothing here places trades.

## Market data

Quotes, history and the screener come from Yahoo Finance via `yfinance` (free, delayed). If it can't be reached, Ferminal falls back to sample prices and labels them as sample. Edit `WATCHLIST` in `.env`.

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
web/                  front end (plain HTML/CSS/JS, no build step)
  app.js              the seven chapters, the command box and the account forms
  (hub/advisor.py     the money moves: overlap, look-through exposure, fees, keep or let go)
  cosmos.js           the WebGL sky behind every chapter: orb sheets and a galaxy that feel the day's mood
  advice.js           ranks alerts, moves and notes into the Advice list
  ferminal.css        the one stylesheet
tests/                pytest suite, runs offline
```

The sky is drawn with WebGL. Where WebGL is missing, the page falls back to a still gradient and opaque panels, and it honours the system's reduced-motion setting by drawing one still frame.

Run the tests with `python -m pytest -q`.
