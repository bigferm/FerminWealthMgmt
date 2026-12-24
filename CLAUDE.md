# Fermin Terminal

Personal finance hub: FastAPI + SQLite in `hub/`, plain HTML/CSS/JS in `web/` (no build step), tests in `tests/` (`HUB_SCHEDULER=0 HUB_OFFLINE=1 python -m pytest -q`).

## Ship every change to GitHub AND the desktop app

Luke's rule: all changes go to the GitHub repo **and** to his installed desktop app, so he can open the app and test them locally.

- The app runs straight from the git checkout on his PC. After pushing, bring that checkout up to date with the change, run `./install-windows.sh` when shortcuts or packages changed, and restart the app.
- Before switching or updating that checkout, check `git status` there and stash anything uncommitted rather than discarding it.
- If his PC can't be reached, say so plainly instead of reporting the change as delivered.
- `.claude/hooks/desktop-sync.sh` reminds you of this after every `git push`.

## Log every AI pick on the scoreboard

When you recommend a stock to buy, or place a trade the user approved, log it with `POST /api/picks` on the running app (see "AI vs SPY" in README.md). Recommendations go in as paper picks. Log real sells too, or the board keeps scoring shares that are gone.
