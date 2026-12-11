---
tags: [decision, tooling]
---
# Use built-in agents instead of ruflo
Back to [[Decisions/Index]].

**Context:** User asked to install ruflo from their Downloads and run the terminal through ruflo agents. The session runs in a cloud container with no access to the user's PC Downloads, and installs here would not persist to the user's Claude.
**Decision:** Run the same workstreams (market research, forecasting, advice engine, UI, art) with this session's parallel agents. Revisit ruflo locally later.
**To do on the PC:** extract ruflo, install it into local Claude Code, then run a pass over this repo.
