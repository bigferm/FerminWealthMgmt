---
tags: [fermin-terminal, decision, frontend]
---
# Navigation sections and colon commands
Back to [[Decisions/Index]]. Context: [[Projects/Fermin-Terminal/Frontend-Screens]], [[Decisions/2026-12-11 UI polish and command aliases]].

**Decision.** Group the rail into five labelled sections and make commands explicit with a leading colon (`:brief`). Bare words stay as commands only when they are long and are not plausible tickers; everything else is a quote.

**Why.** Fifteen screens in a flat list is too long to scan. Bare command words keep colliding with real tickers (RES, CASH, HOME, TREE, LINK, ADV, HELP are all tradeable symbols), and each new screen would add another collision. A prefix removes the ambiguity for good.

**Consequences.** `RES`, `CASH`, `HOME`, `TREE`, `LINK`, `ADV`, `HELP`, `MONEY`, `EQS`, `PF`, `WEI` open quotes unless typed as `:res` etc. Number keys map to the first ten rail items in the new order (Markets moved from 4 to 7). `A` toggles alerts. Shortcut overlay and README document the scheme.
