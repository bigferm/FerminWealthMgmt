---
tags: [decision, advisor]
---
# Advisor is rules-based and deterministic
Back to [[Decisions/Index]].

**Context:** The user wants many ways to make money and build wealth surfaced from their own portfolio. The research agents already use an LLM, which needs a key, the network and time.
**Decision:** The advisor is a pure-Python rules engine (`hub/advisor.py`) over `portfolio.summary()`. Same input gives the same output, it works offline and instantly, and every dollar figure can be traced to a stated assumption. Plays are ranked by risk-adjusted expected dollars per hour of effort. The LLM agents stay separate and can explain or extend plays later.
**Consequences:** Estimates are coarse and generic; they are educational, not advice, and every response carries a disclaimer. Adding a rule means adding a function and tests, not a prompt. See [[Projects/Fermin-Terminal/Advisor-API]].
