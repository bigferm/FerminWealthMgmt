---
tags: [fermin-terminal, overview]
---
# Fermin Terminal: project overview
Back to [[Home]].

**What it is:** a private, local finance hub (FastAPI + plain JS, no build step). Aggregates Robinhood, Schwab, Plaid banks and CSVs into one net-worth picture, with live market data (yfinance), a newswire, a screener, a 3D "Nexus" home screen, and three scheduled Claude research agents.

**Stack:** `hub/` (Python, FastAPI, SQLite at `data/hub.db`) and `web/` (index.html, app.js, world.js, charts.js, styles.css). Windows desktop shell via pywebview. Tests: `python -m pytest -q` (18 passing at 2026-12-11 baseline).

**Hard rules the code already follows:** read-only to accounts (no trades), localhost only, credentials in the OS keyring, demo data until something is connected.

**Current push (2026-12-11):** make it a marketable product, deeper forecasting, more money-making advice, front-end and art polish. See [[Projects/Fermin-Terminal/Build Log]].
