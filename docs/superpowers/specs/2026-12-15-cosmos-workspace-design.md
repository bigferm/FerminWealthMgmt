# Ferminal cosmos workspace: design

Status: approved by Luke, 2026-12-15 (Claude). Not yet planned or built.

## Intent
Make Ferminal the one place Luke opens daily to see his money and be told what to do with it. It should feel like a film (Spider-Verse, Interstellar) and work like Robinhood Legend.

## Goals
- A WebGL cosmos behind everything: slow layered sheets of glowing orbs, a particle galaxy that reacts to the portfolio (gains brighten it, drawdowns dim it).
- A Legend-style workspace on translucent glass panels: main chart, watchlist, positions, and an **Advice** panel.
- Advice panel ranks what to do next from the Moves verdicts plus notes and alerts posted by the Robinhood desk (`POST /api/research/notes`).
- A sleek sans-serif with tabular numbers replaces the Times-style serif.
- The seven chapters stay, as full-screen modes of the same workspace.

## Non-goals
- No new data sources, brokers or trading features.
- No change to the backend API, agents or the Robinhood desk bridge.

## Anti-goals (failure even if it works)
- Janky or hot: the cosmos must hold smooth frame rates on Luke's machine.
- Effects that hurt legibility of numbers.
- Ignoring `prefers-reduced-motion`.

## Constraints
- Recorded decision [[Every change ships to GitHub and the desktop app]]: every change ships to both.
- Front end today is plain JS: `web/app.js`, `charts.js`, `world.js`, `ferminal.css`. Background is Canvas 2D; orb sheets need WebGL.
- Replacing the body reopens [[2026-12-12 Body with spindle heart replaces the tree]]. Luke approved this on 2026-12-15; see the new decision note.
- No secrets, account numbers or real balances in code samples, fixtures or notes.

## Approaches
1. **WebGL cosmos (`world.js` rewritten) plus a Legend-style layout in the existing front end.** Picked. Matches the look, keeps the stack, no framework migration.
2. Keep Canvas 2D and fake the orbs. Rejected: cannot reach Interstellar quality at a steady frame rate.
3. Rewrite the front end in a framework first. Rejected: large cost, no benefit to the look.

## Decided by Luke
- Legend-style workspace of live panels over the cosmos (his "go ahead" to the proposal).
- The body figure goes.

## Left to the builder
- Orb and particle shader details, layer count, frame-rate budget and a low-power fallback.
- Panel arrangement and sizes, sans-serif choice, colour tuning.
- How the chapter transitions work inside the new workspace.
- Whether to use a small WebGL helper library or raw WebGL.
