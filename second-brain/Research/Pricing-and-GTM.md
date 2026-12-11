---
tags: [research, fermin-terminal]
created: 2026-12-11
---
# Pricing and Go-To-Market

Back to [[Home]]. Siblings: [[Market-Positioning]], [[Legal-and-Compliance]], [[Feature-Priorities]].

## Price anchors

- Budget/net-worth apps: ~$95-$150/yr (Monarch, Copilot, Kubera). See [[Market-Positioning]].
- AI stock research: Fey ~$300/yr (unverified). Koyfin Plus ~$468/yr billed annually.
- Broker-embedded AI: Robinhood Gold $50/yr includes Cortex. Anything charging for "AI chat" competes with that.
- Self-host open source: Ghostfolio ~$40-48/yr hosted, free self-hosted.
- Willingness to pay data is thin. Only anecdotal evidence: a mobile-privacy study found most prefer a $1-5 one-time fee; a local-first indie finance app got traffic but no revenue; a grocery-budget survey showed 53% would pay, average $7.45. Treat all as directional.

## Packaging options

| Option | Price | Pros | Cons |
|---|---|---|---|
| Free core + paid Research | $0 / $12 mo ($99/yr) | Wide funnel, privacy story | Free users cost nothing (local), good |
| Bring-your-own-key (BYOK) Pro license | $99-149/yr or $199 lifetime | Zero inference COGS, fits local-first | Setup friction for non-technical |
| Managed AI add-on | +$10-15/mo, includes tokens | Easy, higher ARPU | Need server proxy, breaks pure local-first, COGS |
| Lifetime | $199-299 | Cash up front, loved by privacy crowd | No recurring revenue |

Recommendation: free tier (demo data, CSV, 1 account, no agents), **Pro $99/yr or $12/mo** (all connectors, 3 agents, alerts, exports) with BYOK Claude key; optional **Managed AI** at $19/mo later. Founder lifetime deal ($199, capped at 200) for the first cohort to fund development and gather testimonials. Cost point: agents spend API tokens, so managed tier margins depend on interval and effort settings in `.env` (see README).

## Distribution channels

- Reddit: r/selfhosted, r/Bogleheads, r/financialindependence, r/RobinHood, r/algotrading (follow each sub's self-promo rules).
- Hacker News Show HN with the Nexus demo video; Product Hunt later.
- YouTube/X finance-tech creators: offer a demo-data build (no real accounts needed) so reviewers can try without exposing data.
- Mint-refugee and "Monarch alternative" SEO pages; "privacy-first net worth tracker" content. Mint shutdown showed switching waves are real ([[Market-Positioning]] sources).
- Open-source core (AGPL or source-available) to earn trust in the Ghostfolio/Actual style, with paid Pro features. Licence choice is a decision to log in Decisions.

## 90-day plan

**Days 1-30: make it installable and safe.**
- Mac + Windows signed installers, one-click auto-update (Windows exists today per README).
- Replace the unofficial Robinhood path with an official-ish route (SnapTrade, see [[Legal-and-Compliance]]) or label it "experimental, use at own risk".
- Add disclaimer/onboarding consent, first-run wizard, crash/telemetry opt-in only.
- Landing page with 60-second Nexus video; waitlist. Recruit 20 design partners from Reddit.

**Days 31-60: private beta.**
- 50-100 beta users, weekly calls. Instrument activation: accounts connected within 24h, agent notes read.
- Ship top features from [[Feature-Priorities]] (weekly digest, alerts, rebalancing what-if).
- Add licence-key payments (Stripe or Paddle/Lemon Squeezy as merchant of record). Publish pricing.

**Days 61-90: public launch.**
- Show HN, Product Hunt, Reddit posts, 3 creator partnerships.
- Targets (my assumptions, not benchmarks): 2,000 installs, 5% paid conversion = 100 payers, ~$10k ARR. Kill/pivot criteria: under 2% conversion with at least 500 activated users.

## Sources

- https://www.costbench.com/compare/copilot-money-vs-monarch-money/
- https://toolradar.com/compare/kubera-vs-copilot-money
- https://alternativeto.net/software/fey/about
- https://robinhood.com/us/en/support/articles/cortex/
- https://www.koyfin.com/blog/best-bloomberg-terminal-alternatives
- https://arxiv.org/pdf/2008.08973
- https://www.indiehackers.com/product/plika
- https://snaptrade.com/pricing
- https://techcrunch.com/2023/11/02/personal-finance-monarch-intuit-mint
