---
tags: [decision, frontend]
---
# UI polish and command aliases
Back to [[Decisions/Index]].

**Context:** The command bar treated `F` as Forecast, so the ticker F (Ford) could not be quoted. Cold market calls take 16 to 49 s in blocked networks, past the old 20 s timeout. The Nexus needed a phone layout without touching `world.js`.
**Decisions:**
- Commands are whole words only. Removed `F`, `N` and `AI`; kept `RES`, `CASH`, `HOME`, `PF` (documented). `$` before any symbol forces a quote, so any ticker stays reachable. Trade-off: muscle memory for `F` breaks; the README and help dialog say so.
- Market and forecast reads wait 45 s, everything else 20 s. A toast after 6 s says it is still working. Background refreshes are quiet. Slow panels (heatmap, Overview side panels) load independently rather than raising the limit for whole screens.
- One flat token set in `:root` using font shorthands for the type scale, so a style change is a one-line edit. Cost: a long `:root` block and a single stylesheet to keep tidy.
- Phones use a labelled top tab strip instead of a bottom bar or drawer: no new interaction pattern, all 11 screens reachable in one swipe. Tables scroll sideways rather than becoming cards, so numbers stay comparable.
- Welcome card and tour are plain DOM with a `localStorage` flag; nothing is sent anywhere.
**Consequence:** Heatmap can still take about 49 s cold (backend), longer than the 45 s limit; it shows an error with Retry and the rest of the screen works.
