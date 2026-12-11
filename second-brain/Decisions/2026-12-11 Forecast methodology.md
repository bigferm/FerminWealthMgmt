---
tags: [decision, forecasting]
---
# Forecast methodology
Back to [[Decisions/Index]].

**Context:** Forecasts must work offline and on demo data, be deterministic under a seed, and not need numpy.
**Decisions:**
- Pure stdlib (`random`, `math`, `statistics`); numpy not added. Portfolio is simulated as one correlation-aware lognormal (monthly steps) instead of per-asset paths, which keeps 1000 paths x 20 years well under a second.
- Per-asset return and volatility are blended with asset-class priors (30% weight on in-sample drift, 50% on in-sample volatility), and sample correlations are shrunk 50% toward class priors. Short or synthetic histories would otherwise give absurd drift.
- Goal odds use value = S0*A + c*B per path, so the contribution needed for a target probability is an exact quantile rather than a search.
- Outlook labels cap confidence at 70% and always carry a "not a prediction" caveat.
- Stress scenarios are fixed, documented shock tables applied to actual holdings, with sector overrides.
**Consequence:** Numbers are scenario analysis, not forecasts of record. Revisit with real multi-year history and per-asset simulation if needed.
