---
tags: [research, fermin-terminal]
created: 2026-12-11
---
# Market Positioning

Back to [[Home]]. Siblings: [[Pricing-and-GTM]], [[Legal-and-Compliance]], [[Feature-Priorities]].

> [!note] Confidence
> Competitor prices come mostly from affiliate comparison sites, so they are marked (unverified) until checked on each vendor's pricing page. Searches were standard mode only.

## Competitor landscape

| Product | Positioning | Price (as found) | Notes |
|---|---|---|---|
| Monarch Money | All-in-one budgeting + net worth, cloud | $14.99/mo or $99.99/yr; Plus $199.99/yr (unverified) | Big Mint-refugee beneficiary |
| Copilot Money | Design-led, iOS-first | ~$95-$109/yr (sources conflict) | Raised $6M Series A after Mint shutdown |
| Empower | Free dashboard, monetised by advisory upsell | Free | Shows you are the lead for wealth management |
| Kubera | Broad asset coverage (crypto, property, private) | $150/yr individual, $225/yr family | Closest "net worth for HNW" analog |
| Sharesight | Tax/dividend reporting | Free to ~$31/mo (low-authority source; unverified) | AU/NZ/CA/UK tax strength |
| Ghostfolio | Open source, self-host, privacy | Free self-host; hosted ~$40-48/yr (sources conflict) | No brokerage sync; needs Postgres + Redis |
| Fey | AI-assisted stock research, polished UI | ~$30/mo or $300/yr (older listings $25) | Closest "research" competitor on design |
| Robinhood Gold + Cortex | Broker-embedded AI copilot | Gold $5/mo or $50/yr, Cortex included | Free-ish AI inside the broker is a price anchor |
| Koyfin | Retail Bloomberg-lite | Plus ~$39/mo, Pro ~$79/mo annual (sources conflict) | Strong for fundamentals/charts |
| Bloomberg Terminal | Pro terminal | ~$27.7k/user/yr (competitor estimate) | Aesthetic reference only |
| OpenBB | Open-source terminal/data platform | Pro pricing not found | Developer audience |
| Rocket Money | Subscription cancel + budgeting | Free; Premium $7-14/mo | Mass-market |

Not researched in this pass: Wealthfront/Betterment (robo-advisers, roughly 0.25% AUM fee, from memory, verify), Public.com, Stockanalysis.com Pro, Wealthfolio.

## Structural gaps

1. Cloud aggregators (Monarch, Copilot, Kubera) hold your bank credentials/tokens server-side. Fermin keeps everything on the user's machine.
2. Robinhood users are weakly served: no official retail API, so most trackers skip it. See the risk in [[Legal-and-Compliance]].
3. Research tools (Fey, Koyfin) do not know your holdings. Budget apps do not research. Fermin's agents combine both, grounded in the real allocation.
4. Nothing in the category has Fermin's "living" Nexus screen. Differentiating but not a purchase driver by itself.

## Segments

- **A. Self-directed investor with 2-4 accounts ($50k-$1M), tech-comfortable.** Wants one view plus research. Sharpest fit.
- **B. Privacy-first / FIRE / r/selfhosted crowd.** Vocal, reaches by word of mouth, low willingness to pay (see [[Pricing-and-GTM]]).
- **C. Robinhood-heavy younger investors.** Large, underserved, but ToS risk.
- **D. Side-income hunters.** The Side-Income Scout is unique, but regulatory and quality risk (affiliate bonus churn) is real.

## Recommended wedge

"The private AI research desk that knows your actual portfolio." Lead with local-first trust (no cloud copy of credentials, read-only, never trades) and the agents that flag concentration and catalysts in your own holdings. Treat the Nexus 3D screen as the demo/viral asset, not the pitch. Avoid competing head-on with Monarch on budgeting.

Uncertainty: no source showed a clear willingness to pay for privacy alone. One indie founder reported 7.5k visitors and $0 revenue on a local-first finance app (see Sources), so privacy is a qualifier, not the product.

## Sources

- https://www.costbench.com/compare/copilot-money-vs-monarch-money/
- https://toolradar.com/compare/kubera-vs-copilot-money
- https://x1wealth.com/compare/copilot-vs-monarch
- https://github.com/ghostfolio/ghostfolio
- https://usegreenline.com/articles/wealthfolio-vs-ghostfolio
- https://alternativeto.net/software/fey/about
- https://robinhood.com/us/en/support/articles/cortex/
- https://www.koyfin.com/blog/best-bloomberg-terminal-alternatives
- https://techcrunch.com/2023/11/02/personal-finance-monarch-intuit-mint
- https://www.indiehackers.com/product/plika
