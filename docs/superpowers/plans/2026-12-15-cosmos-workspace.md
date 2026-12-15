# Cosmos Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Ferminal's quiet serif look and spindle-body scene with a WebGL cosmos behind a Legend-style glass workspace that ends in an Advice panel.

**Architecture:** A new `web/cosmos.js` draws layered orb sheets and a particle galaxy in one WebGL canvas and exposes a small mood/pulse API. A new `web/advice.js` ranks moves, alerts and notes into one list. `app.js` keeps its seven chapters, but "Now" becomes a panel workspace and the other chapters render inside the same glass shell. `world.js` and its two 2D canvases are deleted. No backend change.

**Tech Stack:** Plain JS and CSS served from `web/` (no build step, no framework), raw WebGL 1, FastAPI static mount, pytest. No Node is installed, so there are no JS unit tests: logic is checked in the real app through the browser tools, and markup/asset contracts are checked in pytest.

**Spec:** `docs/superpowers/specs/2026-12-15-cosmos-workspace-design.md`

## Global Constraints

- Every change ships to GitHub AND the desktop app (`CLAUDE.md`: push, update `C:\Users\lukef\Documents\FerminWealthMgmt`, run `./install-windows.sh` only if shortcuts or packages changed, restart the app). If the PC can't be reached, say so.
- Front end stays plain HTML/CSS/JS in `web/`, no build step. No new runtime dependencies.
- Tests run with `HUB_SCHEDULER=0 HUB_OFFLINE=1 python -m pytest -q`. All 36+ existing tests keep passing.
- The cosmos honours `prefers-reduced-motion` (static frame, no drift).
- Numbers stay legible: tabular figures, text contrast at least 4.5:1 on glass over the brightest part of the cosmos.
- No backend API changes; `/api/research/notes` posting from the Robinhood desk keeps working.
- No secrets, account numbers or real balances in code, fixtures, commit messages or notes.
- Type: a sleek sans-serif with `font-variant-numeric: tabular-nums` replaces the Times-style serif (`--serif` in `web/ferminal.css`).

## Review Focus

- Browser or Windows WebView2 gives no WebGL (software rendering, remote desktop): the app must still be usable on a plain gradient.
- WebGL context lost then restored (sleep, GPU reset): the cosmos must come back without a reload.
- Window hidden or minimized: the render loop must stop, not burn the GPU.
- Zero accounts or sample data: mood is neutral, Advice shows an empty state with a Connect link, nothing throws.
- Window resize and a monitor with a different pixel ratio: no stretched orbs, no blank canvas.

---

### Task 1: WebGL cosmos

**Files:**
- Create: `web/cosmos.js`
- Create: `tests/test_web_shell.py`

**Interfaces:**
- Produces: global `Cosmos` with
  - `Cosmos.init(canvas: HTMLCanvasElement): boolean` (false when WebGL is unavailable; also sets `document.documentElement.dataset.cosmos = "on" | "off"`)
  - `Cosmos.setMood(m: number): void` (m clamped to -1..1; +1 brightens and warms the galaxy toward gain green-teal, -1 dims it and shifts toward loss rose; eased over about 2 s)
  - `Cosmos.pulse(strength?: number): void` (strength 0..1, default 0.6; a brightness ripple through the orb sheets, decays in about 1.5 s)
  - `Cosmos.setQuality(q: "high" | "low"): void` ("low" halves particle count and drops one orb layer)
  - `Cosmos.destroy(): void`

- [ ] **Step 1: Write the failing test** in `tests/test_web_shell.py`, using the same `TestClient` setup as `tests/test_hub.py`:

```python
def test_cosmos_script_is_served_and_declares_its_api(client):
    r = client.get("/static/cosmos.js")
    assert r.status_code == 200
    body = r.text
    for name in ("init", "setMood", "pulse", "setQuality", "destroy"):
        assert name in body
    assert "prefers-reduced-motion" in body
    assert "webglcontextlost" in body and "webglcontextrestored" in body
    assert "visibilitychange" in body
```

- [ ] **Step 2: Run** `HUB_SCHEDULER=0 HUB_OFFLINE=1 python -m pytest tests/test_web_shell.py -q`. Expected: FAIL (404 for `/static/cosmos.js`).

- [ ] **Step 3: Implement `web/cosmos.js`** as an IIFE returning the API above. One fragment shader draws three drifting orb layers (soft-edged glowing discs on a flow field, parallax by layer, gain/loss tint from mood) over a deep blue-black gradient; a second point-sprite pass draws the particle galaxy (a few thousand points in a slow spiral, additive blending). Respect `devicePixelRatio` capped at 2, and re-fit on `resize`. Pause the loop on `document.hidden` (`visibilitychange`). Handle `webglcontextlost` (`preventDefault`, stop loop) and `webglcontextrestored` (rebuild programs and buffers, resume). Under `prefers-reduced-motion`, render one static frame and re-render only on mood change or resize. Start at "high" quality and call `setQuality("low")` automatically if the average frame time over the first 90 frames exceeds 24 ms.

- [ ] **Step 4: Run the test again.** Expected: PASS.

- [ ] **Step 5: Verify visually.** Serve the app (`python -m hub`), open it with the Chrome tools, and in the console run `Cosmos.init(document.querySelector("canvas"))` on a scratch canvas appended to the page. Confirm orbs drift and `Cosmos.setMood(1)` then `Cosmos.setMood(-1)` visibly change tint. Confirm `Cosmos.init` returns false with WebGL disabled (`chrome://flags` software mode or by stubbing `HTMLCanvasElement.prototype.getContext` to return null).

- [ ] **Step 6: Commit** `web/cosmos.js` and `tests/test_web_shell.py` with message "Add the WebGL cosmos".

### Task 2: Glass theme and sans type

**Files:**
- Modify: `web/ferminal.css` (replace `:root` tokens, the ground, grain, vignette and world sections; add glass tokens)
- Modify: `web/index.html` (swap the two `world` canvases for `<canvas id="cosmos" class="cosmos" aria-hidden="true"></canvas>`; load `cosmos.js` and `advice.js` instead of `world.js`)
- Test: `tests/test_web_shell.py`

**Interfaces:**
- Consumes: `Cosmos` from Task 1.
- Produces: CSS custom properties `--glass` (panel fill, translucent), `--glass-edge` (1px highlight border), `--glass-blur` (backdrop blur radius), `--sans`; class `.panel` (glass surface with title row `.panel-h`), used by Tasks 3 and 4. `<html data-cosmos="off">` swaps `--glass` for an opaque fill and paints a static gradient on `body`.

- [ ] **Step 1: Write the failing tests:**

```python
def test_index_uses_the_cosmos_canvas_and_not_the_body_scene(client):
    html = client.get("/").text
    assert 'id="cosmos"' in html
    assert "world-bg" not in html and "world-fx" not in html
    assert "/static/world.js" not in html
    assert "/static/cosmos.js" in html and "/static/advice.js" in html

def test_styles_are_sans_and_define_glass(client):
    css = client.get("/static/ferminal.css").text
    assert "Times New Roman" not in css
    for token in ("--glass:", "--glass-edge:", "--glass-blur:", "--sans:", ".panel"):
        assert token in css
    assert 'data-cosmos="off"' in css
```

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.** Pick one system sans stack (`"Inter", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif`) as `--sans` and set `body` to it. Keep the existing colour roles (`--moon` violet, `--gain`, `--loss`) but retune `--smoke` and `--ash` if glass over the cosmos fails 4.5:1. Remove film grain and the print vignette. Re-skin buttons, tabs, tables and the drawer onto glass without changing their markup. Keep the chapter cut and the reel; restyle them to match.

- [ ] **Step 4: Run the tests.** Expected: PASS. Then run the full suite. Expected: all pass.

- [ ] **Step 5: Verify visually** that every existing chapter (I to VII, Accounts) is readable on the new theme before any layout changes. Screenshot each with the Chrome tools; fix contrast and overflow problems in `ferminal.css`.

- [ ] **Step 6: Commit** "Glass theme and sans type".

### Task 3: Advice ranking

**Files:**
- Create: `web/advice.js`

**Interfaces:**
- Produces: global `Advice` with `Advice.rank(input: { moves: Move[], notes: Note[], alerts: Alert[] }): AdviceItem[]`, where `Move` is an element of `/api/moves` `.moves` (`id, kind, title, amount`), `Note` an element of `/api/research` `.notes` (`id, agent, title, pinned?`), `Alert` an element of `/api/alerts` (`id, title, read?`), and `AdviceItem = { id: string, kind: "alert" | "move" | "note", title: string, sub: string, urgency: number, action: { view?: string, agent?: string } }`. Output is sorted by `urgency` descending, stable, at most 12 items.
- Urgency rules: unread alert = 100; move = 60 + min(30, `amount` / 1000), so larger dollar moves rank higher; pinned note = 50; any other note = 20. `sub` is the same wording the Moves chapter already uses for the verdict (reuse `VERDICT` from `app.js` by passing the label in a `label` field on the move, so `advice.js` stays free of app globals).

- [ ] **Step 1: Write fixtures** as a `<script type="application/json" id="advice-fixture">` in a scratch HTML file under the scratchpad (not in the repo): two unread alerts, three moves with amounts 500, 20000 and 0, one pinned note, five plain notes, one read alert.

- [ ] **Step 2: Check the failing state.** In the browser console, `typeof Advice` is `"undefined"`.

- [ ] **Step 3: Implement `Advice.rank`** exactly per the rules above. Dedupe by `id`. Ignore read alerts. Treat missing arrays as empty.

- [ ] **Step 4: Verify in the browser** with the Chrome JavaScript tool against the fixtures. Pass criteria: unread alerts come first; the 20000 move outranks the 500 move; the pinned note outranks plain notes; the read alert is absent; `Advice.rank({})` returns `[]`; the result length never exceeds 12.

- [ ] **Step 5: Add to `tests/test_web_shell.py`** `test_advice_script_is_served` asserting `/static/advice.js` returns 200 and contains `rank`. Run it. Expected: PASS.

- [ ] **Step 6: Commit** "Rank advice from moves, alerts and notes".

### Task 4: Legend-style Now workspace

**Files:**
- Modify: `web/app.js` (`views.nexus`, `updateWorthHud`, `feedWorld`, `go`)
- Modify: `web/ferminal.css` (workspace grid, panels)
- Test: `tests/test_web_shell.py`

**Interfaces:**
- Consumes: `.panel`, `--glass*` from Task 2; `Advice.rank` from Task 3; `Cosmos.setMood` and `Cosmos.pulse` from Task 1; existing helpers `summary()`, `moves()`, `api()`, `money()`, `spct()`, `Charts` (see `web/charts.js`).
- Produces: `views.nexus` renders a CSS grid with four panels: **Net worth** (headline figure, day change, a main line chart with a range tab bar), **Watchlist** (indices and watchlist quotes, clicking a row opens the existing quote drawer), **Positions** (top holdings with weight, day change, gain on cost) and **Advice** (the ranked list; each row links to its `action`; empty state links to `#accounts`). `feedWorld()` keeps its fetches but drops the `World.setData` build-up; instead it calls `Cosmos.setMood(clamp(s.day_change_pct / 2, -1, 1))` and `Cosmos.pulse(0.7)` when something new arrived since the last check (reuse the existing `seen` set).

- [ ] **Step 1: Add a markup contract test:**

```python
def test_now_workspace_panels_are_declared(client):
    js = client.get("/static/app.js").text
    for panel in ("panel-networth", "panel-watchlist", "panel-positions", "panel-advice"):
        assert panel in js
```

- [ ] **Step 2: Run it.** Expected: FAIL.

- [ ] **Step 3: Implement the four panels** in `views.nexus`, reusing the chart helper and the quote drawer that already exist. The grid is two columns of unequal width on wide screens (chart and positions left, watchlist and advice right) and one column below 900 px. Positions and Watchlist scroll inside their panel; the page itself does not scroll on the Now workspace. Show `blockError(...)` inside a panel when its data fails, so one slow feed never blanks the rest.

- [ ] **Step 4: Run the tests and the full suite.** Expected: PASS.

- [ ] **Step 5: Verify in the app** with sample data (offline mode) and with zero accounts. Pass criteria: all four panels show; Advice lists items in rank order; zero accounts shows the Connect link and a neutral cosmos; clicking an Advice row opens its chapter; clicking a watchlist row opens the quote drawer; no console errors (`read_console_messages`).

- [ ] **Step 6: Commit** "Now becomes a Legend-style workspace".

### Task 5: Chapters as modes, and remove the body

**Files:**
- Modify: `web/app.js` (remove every `World.*` call, the `onPick`/`onArrive`/`onParallax` wiring, `SHOT`, ribbon fetching in `feedWorld`, and `setFocus`)
- Modify: `web/ferminal.css` (chapter pages sit in the same glass shell; restyle the chapter head, `.next-move`, and `.onward` links)
- Delete: `web/world.js`
- Test: `tests/test_web_shell.py`

**Interfaces:**
- Consumes: `Cosmos`, `.panel`, as above.
- Produces: `go(view)` still cuts between chapters with the title card; each non-Now chapter renders its sections as `.panel`s in a single scrolling column. Digit keys 1 to 7 and `[` / `]` behave as before.

- [ ] **Step 1: Add the test:**

```python
def test_no_references_to_the_old_world_remain(client):
    app = client.get("/static/app.js").text
    assert "World." not in app and "world-bg" not in app and "world-fx" not in app
    assert client.get("/static/world.js").status_code == 404
```

- [ ] **Step 2: Run it.** Expected: FAIL.

- [ ] **Step 3: Delete `web/world.js`** and remove each reference found by `grep -n "World\.\|world-" web/app.js web/ferminal.css`. Keep the inflow list ("Just arrived") by moving it into the Advice panel's secondary section if it still has data; otherwise drop it.

- [ ] **Step 4: Run the full suite.** Expected: PASS.

- [ ] **Step 5: Verify every chapter** (I to VII plus Accounts) in the browser: renders without console errors, keyboard shortcuts still work, the cut animation still plays and respects reduced motion.

- [ ] **Step 6: Commit** "Remove the body scene; chapters sit in the glass shell".

### Task 6: Performance, fallback and reduced motion

**Files:**
- Modify: `web/cosmos.js`, `web/ferminal.css`
- Test: `tests/test_web_shell.py`

**Interfaces:**
- Consumes: `Cosmos.setQuality`, `data-cosmos` attribute from Task 1.

- [ ] **Step 1: Add the test:**

```python
def test_cosmos_off_fallback_has_an_opaque_surface(client):
    css = client.get("/static/ferminal.css").text
    off = css.split('data-cosmos="off"', 1)[1][:400]
    assert "--glass" in off
```

- [ ] **Step 2: Run it.** Expected: FAIL until the fallback block sets an opaque `--glass`.

- [ ] **Step 3: Implement and verify each Review Focus item in the browser:** with WebGL disabled the app is usable on a static gradient; losing the context (`WEBGL_lose_context.loseContext()` then `restoreContext()` in the console) recovers the cosmos; hiding the tab stops the loop (check with a frame counter exposed as `Cosmos._frames` while testing, removed afterwards); resizing the window and moving it between monitors keeps orbs round; with `prefers-reduced-motion` emulated, nothing drifts. Record frame time on Luke's machine; if the average is above 16 ms at "high", lower default particle count until it is under.

- [ ] **Step 4: Run the full suite.** Expected: PASS.

- [ ] **Step 5: Commit** "Cosmos: fallback, context recovery and frame budget".

### Task 7: Ship to GitHub and the desktop app

**Files:**
- Modify: `README.md` (one short paragraph: the new look and that WebGL is used, with the fallback)
- Create: `Projects/Fermin Terminal/` vault updates (see step 4)

- [ ] **Step 1: Run** `HUB_SCHEDULER=0 HUB_OFFLINE=1 python -m pytest -q`. Expected: all pass.
- [ ] **Step 2: Push** the `desktop` branch to origin.
- [ ] **Step 3: Update the desktop checkout** `C:\Users\lukef\Documents\FerminWealthMgmt`: check `git status` first and stash anything uncommitted, pull, restart the app, and confirm the running version matches (`/api/version`). If the PC can't be reached, say so instead of reporting delivery.
- [ ] **Step 4: Update the vault:** the Fermin Terminal Handoff (Current state, Next steps, "Last updated by") and one Log line, per `AGENTS.md`. Link the new decision note.
