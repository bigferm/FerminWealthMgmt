# Idea backlog
Back to [[Home]].

## Top 10 features to make people pay (see [[Feature-Priorities]])
- [x] Weekly Portfolio Brief (email/PDF) from the research agents (backend done: /api/brief with markdown export; email/PDF delivery and UI pending)
- [x] Reliable connectors and sync-health badges (SnapTrade for Robinhood, Schwab re-auth reminders) (backend done: /api/health with Schwab countdown; SnapTrade pending)
- [x] Alerts and watch-triggers (price, concentration drift, earnings, agent flags) (backend done: /api/alerts; earnings, agent flags and push/email delivery pending)
- [x] Concentration, risk and rebalancing what-if (no trading) (backend done: /api/rebalance)
- [ ] Ask-your-portfolio chat with citations and redaction toggle
- [ ] Tax-lot, cost basis and dividend/income tracking (lite done: unrealized gain/loss and harvest candidates in /api/rebalance/lots; real lots and dividends pending)
- [x] Manual assets, liabilities and FIRE/goal projections (backend done: /api/assets; FIRE/goal UI pending, /api/forecast/goal exists)
- [ ] Encrypted backup/sync and mobile read-only companion
- [ ] Per-holding thesis tracker checked against new filings
- [ ] Frictionless onboarding (demo data, CSV import) plus shareable Nexus video export
