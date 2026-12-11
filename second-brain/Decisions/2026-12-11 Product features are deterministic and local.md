---
tags: [decision, product]
---
# Product features are deterministic and local
Back to [[Decisions/Index]].

**Context:** [[Research/Feature-Priorities]] ranks the weekly brief, sync health, alerts, rebalance what-if, tax lots and manual assets as the paid wedge. [[Research/Legal-and-Compliance]] warns that personalised output is where the publisher exclusion weakens.
**Decision:**
- Every feature is a pure function over `portfolio.summary()` plus a small lazily-created SQLite table (same pattern as `advisor_store`, `hub/db.py` untouched). They run offline and are tested on demo data.
- The brief is deterministic; the LLM narrative is optional garnish that degrades to null without credentials or on any error.
- One `hub/disclaimers.py` supplies educational / not advice / delayed data / forecasts-are-not-predictions text to all responses. Rebalance responses also say they never execute trades, and wording avoids "you should buy/sell".
- Tax estimates are ranges (long-term vs short-term rate) because purchase dates are not in the data; the unknown is flagged, not guessed.
**Consequence:** Numbers are traceable to stated, editable assumptions. Real lot dates, earnings calendars and delivery channels (email, push) are future work.
