---
tags: [fermin-terminal, design]
---
# Fermin Terminal: design system proposal
Back to [[Home]]. Related: [[Decisions/2026-12-11 Art direction and Nexus performance policy]], [[Projects/Fermin-Terminal/Build Log]].

Status: proposal for the CSS unification pass. Values marked (current) are what `web/styles.css` uses today; (new) are improvements. Contrast ratios are WCAG 2.x, computed against the three surfaces text actually sits on. Brand assets: `web/brand.svg`, `web/icon.png`, `web/icon.ico`.

## Material
The product is a night scene seen through glass. Surfaces are deep navy glass over a living world (stars, aurora, dark sea, a luminous tree). Light is cool ice-white; amber is the single warm accent and means "you, now" (focus, primary action, live node). Green and red mean gain and loss only. Violet and blue are chart and stream tints, never status.

## Color tokens
| Token | Hex | Role | on bg | on panel | on panel-2 |
|---|---|---|---|---|---|
| `--bg` (current) | `#07090c` | page floor | | | |
| `--panel` (current) | `#0e1217` | cards, glass base | | | |
| `--panel-2` (current) | `#131921` | raised, hover, active rail | | | |
| `--line` (current) | `#1d252f` | hairlines inside panels | | | |
| `--line-2` (current) | `#2a3441` | control borders | | 1.49 | |
| `--line-3` (new) | `#3a4756` | focus-adjacent borders, input edges (meets 3:1 only with `--amber` focus ring) | | 1.98 | |
| `--text` (current) | `#d8dee6` | body, numbers | 14.72 | 13.88 | 13.05 |
| `--text-2` (new) | `#aab6c5` | secondary copy, table cells | 9.69 | 9.13 | 8.59 |
| `--dim` (current) | `#7d8a99` | labels, captions | 5.66 | 5.34 | 5.02 |
| `--faint` (current, overridden in styles.css) | `#7a8696` | tertiary, placeholders | 5.39 | 5.08 | 4.78 |
| `--faint-old` (retire) | `#4b5664` | fails AA, remove | 2.67 | 2.52 | 2.37 |
| `--ice` (new) | `#cfe6ff` | display numerals, tree light | 15.58 | 14.69 | 13.81 |
| `--amber` (current) | `#ffb224` | accent, primary button, focus | 11.06 | 10.42 | 9.80 |
| `--amber-dim` (new) | `#b27a1a` | amber text on tinted fills, pressed | 5.40 | 5.09 | 4.79 |
| `--green` (current) | `#2bd486` | gain | 10.31 | 9.72 | 9.14 |
| `--red` (current) | `#ff5468` | loss, error | 6.38 | 6.01 | 5.65 |
| `--blue` (current) | `#5aa9ff` | links, stream tint | 8.12 | 7.65 | 7.20 |
| `--violet` (current) | `#a78bfa` | stream tint | 7.33 | 6.90 | 6.49 |

Rules: black text on `--amber` is 11.65:1 (buttons, kbd). Never put `--dim` on a glass panel lighter than `--panel-2` without checking. Gain and loss are never the only signal; pair color with a sign or arrow (already done).
World palette, shared with `web/world.js`: gain `#86f0be`, loss `#ff8696` (soft variants for glow, 14.45 and 8.64 on bg); aurora teal `#58e2c4`, aurora blue `#8096ff`, aurora violet `#b078f0`; sea `#050c1e`, `#0a1836`, `#102246`, foam `#bedeff`.

## Glass
Glass is the elevation system. Four layers, strongest blur at the front:
| Layer | Fill | Blur | Use |
|---|---|---|---|
| chrome | `rgba(4,9,18,.55)` | 14px, saturate 140% | topbar, tape, rail |
| content wash | `linear-gradient(90deg, rgba(3,7,14,.8), rgba(3,7,14,.42))` | 3px | `main` |
| panel | `--panel` at 88% | 14px, saturate 130% | cards |
| overlay | `rgba(5,11,22,.86)` | 18px | drawer, tooltip |
The Nexus now adds its own veil under non-Nexus screens (up to 50% navy on the content side), so the wash in `main` can be lightened by about 0.1 without losing legibility.

## Type
Three families, three jobs.
- Display: `"Segoe UI Variable Display", "Inter Display", "SF Pro Display", "Segoe UI", system-ui` (current `--display`), weight 300, tracking -0.03em, for screen titles and the hero net worth. Light weight at huge size is the editorial signature.
- Text: `"Inter", "Segoe UI", system-ui` (current `--sans`), weights 400 and 600.
- Data: `"JetBrains Mono", "IBM Plex Mono", "Cascadia Mono", Consolas` (current `--mono`), tabular numerals, for every number, symbol, label and table header.

Scale (new, replaces 12 ad-hoc sizes; ratio about 1.25 with a 13px base):
| Token | Size/line | Weight | Face | Use |
|---|---|---|---|---|
| `--t-hero` | 88/84 clamp(56px, 8vw, 96px) | 300 | display | Nexus net worth |
| `--t-title` | 56/56 clamp(40px, 5vw, 64px) | 300 | display | screen title |
| `--t-h2` | 20/26 | 600 | sans | panel and empty-state headings |
| `--t-kpi` | 26/30 (34 hero) | 600 | mono | KPI values |
| `--t-body` | 13/19 | 400 | sans | default |
| `--t-data` | 12/18 | 400 | mono | tables, tape |
| `--t-label` | 10/14, tracking .12em, uppercase | 600 | mono | panel and column labels |
| `--t-caption` | 11/16 | 400 | sans | meta, hints |
Minimum text size 10px, reserved for uppercase tracked labels; nothing running text below 11px. Line length 52 to 72ch.

## Spacing and radii
- Spacing (4px base): 4, 8, 12, 16, 24, 32, 48, 64. Panel padding 14/16 (current) becomes 16/20; grid gap 14 (current) becomes 16.
- Radii (consolidate 7 values to 4): `--r-xs` 4 (tags, kbd, rail index chip), `--r-sm` 6 (controls, rail items), `--r-md` 12 (panels, was 10), `--r-pill` 99 (chips, status). Brand tile uses 22.7% of its side (116 of 512).
- Hairlines 1px, `--line`. Focus ring: 2px `--amber`, offset 2px (current).

## Elevation
| Level | Shadow | Use |
|---|---|---|
| 0 | none | rows, rail |
| 1 | `0 0 0 1px rgba(160,210,255,.03) inset, 0 20px 50px rgba(0,0,0,.25)` (current) | panels |
| 2 | `0 12px 32px rgba(0,0,0,.45), 0 0 0 1px rgba(160,210,255,.08)` | menus, tooltips |
| 3 | `-20px 0 40px rgba(0,0,0,.55)` (current) | drawer |
Glow, not shadow, marks live things: `0 0 8px <stream color>` on dots, amber `0 0 24px rgba(255,210,122,.06)` on the rail glider.

## Motion
One easing family. `--ease-out: cubic-bezier(.16,1,.3,1)` (current) for entrances and camera-like moves; `--ease-in-out: cubic-bezier(.65,0,.35,1)` (new) for state swaps; `--ease-spring: cubic-bezier(.34,1.4,.64,1)` (new) only for the rail glider.
| Token | Duration | Use |
|---|---|---|
| `--d-fast` | 120ms | hover color, focus ring |
| `--d-base` | 200ms | button, chip, screen leave (current 180) |
| `--d-slow` | 350ms | glider, drawer (current .35s) |
| `--d-enter` | 850ms | panel rise, staggered 65ms (current) |
| `--d-count` | 1100ms | number count-up (current) |
| `--d-camera` | ~1.6s (520ms time constant, critically damped) | Nexus camera between screens |
Rules: ambient motion lives only in the world canvas; DOM motion answers an action. `prefers-reduced-motion` already disables DOM entrances; the world now also freezes (static frame, no comets) and shows arrivals without animation.

## World (Nexus) performance contract
Quality 2/1/0 selects DPR cap 2/1.5/1, star count 960/640/380, aurora and mist on/on-off/off, fewer foam and ripple lines, 60/60/30fps. Backdrop screens run at 30fps, an unfocused window at about 10fps, a hidden tab at 0. A frame governor steps down (never up) below ~40fps. `?quality=0|1|2` pins it.

## Brand
Mark: an F grown as a branch. Ice stem and two arms with amber nodes (live items arriving) on a navy tile. Holds at 16px (stem plus two nodes). Clear space: one stem width (46/512 of the tile) around the tile. Lockup: mark, `FERMIN//TERMINAL` in the data face with amber slashes, tagline in the text face. Favicon set: `icon.ico` 16 to 256, `icon.png` 512.

## Migration notes
1. Introduce tokens in `:root`, then replace literals; start with colors, then radii, then the type scale.
2. Retire `#4b5664` text and the second `--faint` definition.
3. Add `--text-2` for table body to reduce brightness fatigue on dense screens.
4. Reduce the number of font-size declarations from 12 to the 8 above.
