"""Local web server: JSON API + the dashboard. Binds to 127.0.0.1 so it never leaves your machine."""
import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
import hashlib
import os

from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from pydantic import BaseModel
from fastapi.staticfiles import StaticFiles

from . import advisor, config, connect, connectors, db, filings, forecast, picks, portfolio, rebalance, scheduler, updater, workflows
from .connectors import rh_snapshot
from .agents.researchers import AGENTS, DESK_CARD, DESK_KEY, PROFILE_KEY, status as agent_status
from .market import news, quotes

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
WEB = config.ROOT / "web"
RUNNING_VERSION = updater.code_version()  # the code this server process was started with


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init()
    if config.MODE != "demo":
        from .agents.researchers import SAMPLE_TITLES
        db.purge_sample_data(SAMPLE_TITLES)
    if config.SCHEDULER_ENABLED:
        runs = db.runs()

        # Warm everything the first screen asks for, side by side, while the window is still opening:
        # one Yahoo download for every quote, every news feed at once, and the accounts.
        def warm_market():
            quotes.prefetch()
            quotes.history("SPY", "3mo")  # the Nexus ribbon that is always there

        def warm_accounts():
            portfolio.snapshot()
            market.join(timeout=30)
            forecast.portfolio_forecast()  # pulls each holding's price history now, not when Forecast opens

        def warm_agents():
            market.join(timeout=30)  # agents read quotes and headlines: let the warm-up land first
            for key, agent in AGENTS.items():
                if key not in runs:  # first launch: fill the research desk right away
                    agent.run()

        market = threading.Thread(target=warm_market, daemon=True)
        for job in (market, threading.Thread(target=news.headlines, daemon=True),
                    threading.Thread(target=warm_accounts, daemon=True), threading.Thread(target=warm_agents, daemon=True)):
            job.start()
        scheduler.start()
    yield
    scheduler.stop()


app = FastAPI(title="Fermin Wealth Hub", lifespan=lifespan)
LOCAL_HOSTS = {"127.0.0.1", "localhost", "testserver"}


@app.middleware("http")
async def local_only(request: Request, call_next):
    """Block DNS-rebinding (foreign Host header) and cross-site writes: every POST/DELETE must carry
    the X-Hub header, which other websites can't send without a CORS preflight we never approve."""
    host = (request.headers.get("host") or "").rsplit(":", 1)[0].strip("[]")
    if host not in LOCAL_HOSTS:
        return JSONResponse({"detail": "forbidden host"}, status_code=403)
    if request.method not in ("GET", "HEAD", "OPTIONS") and request.headers.get("x-hub") != "1":
        return JSONResponse({"detail": "missing X-Hub header"}, status_code=403)
    response = await call_next(request)
    if request.url.path.startswith("/static/"):
        if request.query_params.get("v"):
            # index.html stamps scripts and styles with ?v=<hash of the web files>: a new stamp is a new
            # URL, so the window can keep these without asking again until the next update
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            response.headers["Cache-Control"] = "no-cache"  # always revalidate, so an update shows at once
    return response


def _changed():
    """Account set changed: drop caches so every screen and the Nexus pick it up."""
    portfolio.refresh()


@app.get("/api/summary")
def api_summary():
    return portfolio.summary()


@app.get("/api/moves")
def api_moves():
    """What to keep, trim, let go of and add: overlap, look-through exposure, fees and cash."""
    return advisor.analyze()


@app.post("/api/refresh")
def api_refresh():
    portfolio.refresh()
    quotes.quotes.cache_clear()
    news.headlines.cache_clear()
    portfolio.snapshot()
    return {"ok": True}


@app.get("/api/networth/history")
def api_networth_history():
    snaps = db.snapshots()
    if config.MODE == "demo" and len(snaps) < 5:
        return _demo_history(portfolio.summary()["net_worth"])
    return snaps


def _demo_history(end: float) -> list[dict]:
    """A year of plausible weekly net-worth points so demo mode has a real chart."""
    import math
    from datetime import date, timedelta
    today, out = date.today(), []
    for i in range(53):
        f = i / 52
        v = end * (0.78 + 0.22 * f) + end * 0.025 * math.sin(i / 3.1) - end * 0.04 * math.exp(-((i - 18) ** 2) / 20)
        out.append({"taken_at": (today - timedelta(weeks=52 - i)).isoformat(), "net_worth": round(v, 2)})
    out[-1]["net_worth"] = end
    return out


@app.get("/api/market/indices")
def api_indices():
    return quotes.indices()


@app.get("/api/market/watchlist")
def api_watchlist():
    return quotes.quotes(tuple(config.WATCHLIST))


@app.get("/api/market/quote/{symbol}")
def api_quote(symbol: str):
    sym = symbol.upper()[:15]
    return {"quote": quotes.quotes((sym,))[0], "history": quotes.history(sym, "6mo")}


@app.get("/api/market/history/{symbol}")
def api_history(symbol: str, period: str = "6mo"):
    if period not in ("1mo", "3mo", "6mo", "1y", "5y"):
        raise HTTPException(400, "bad period")
    return quotes.history(symbol.upper()[:15], period)


@app.get("/api/filings/{symbol}")
def api_filings(symbol: str):
    try:
        return filings.analyze(symbol)
    except filings.FilingError as exc:
        raise HTTPException(404, str(exc))


@app.get("/api/market/screener")
def api_screener(sector: str = "", min_change: float | None = None, max_change: float | None = None,
                 min_price: float | None = None, max_price: float | None = None,
                 sort: str = "change_pct", desc: bool = True):
    return quotes.screen(sector, min_change, max_change, min_price, max_price, sort, desc)


@app.get("/api/market/heatmap")
def api_heatmap():
    return quotes.heatmap()


@app.get("/api/news")
def api_news(limit: int = 60):
    return news.headlines(min(limit, 200))


@app.get("/api/research")
def api_research(agent: str | None = None, limit: int = 50):
    return {"agents": [*agent_status(), DESK_CARD], "notes": db.notes(agent, min(limit, 200)),
            "profile": db.get_meta(PROFILE_KEY) or ""}


class Profile(BaseModel):
    text: str


@app.post("/api/research/profile")
def api_profile(profile: Profile):
    """Who the side-income agent is looking for work for. Blank clears it."""
    text = profile.text.strip()
    if len(text) > 600:
        raise HTTPException(422, "600 characters at most")
    db.set_meta(PROFILE_KEY, text)
    return {"profile": text}


class DeskNote(BaseModel):
    title: str
    body: str
    tags: list[str] = []
    alert: bool = False


@app.post("/api/research/notes")
def api_post_note(note: DeskNote):
    """Where Claude Code (with the read-only Robinhood MCP) leaves research and alerts. Same-origin
    rules as every write: local host only, X-Hub header required."""
    title, body = note.title.strip(), note.body.strip()
    if not title or not body or len(title) > 200 or len(body) > 6000:
        raise HTTPException(422, "title 1-200 characters, body 1-6000")
    tags = [t.strip()[:30] for t in note.tags if t.strip()][:8]
    if note.alert and "alert" not in tags:
        tags.append("alert")
    return {"id": db.add_note(DESK_KEY, title, body, tags)}


@app.get("/api/alerts")
def api_alerts():
    return db.alerts()


@app.post("/api/alerts/seen")
def api_alerts_seen():
    db.mark_alerts_seen()
    return {"ok": True}


@app.post("/api/research/{agent}/run")
def api_run_agent(agent: str):
    if agent not in AGENTS:
        raise HTTPException(404, "unknown agent")
    threading.Thread(target=AGENTS[agent].run, daemon=True).start()
    return {"started": agent}


class Trades(BaseModel):
    trades: list[dict]


@app.get("/api/picks")
def api_picks():
    """The AI's picks against the same dollars in SPY (see hub/picks.py)."""
    return picks.score()


@app.post("/api/picks")
def api_add_picks(body: Trades):
    """Log paper picks, or real trades already filled at a broker. Append-only; places no orders."""
    try:
        return {"added": picks.add(body.trades)}
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc


class WorkflowRun(BaseModel):
    subject: str | None = None


@app.get("/api/workflows")
def api_workflows():
    return workflows.status()


@app.post("/api/workflows/{key}/run")
def api_run_workflow(key: str, body: WorkflowRun):
    if key not in workflows.WORKFLOWS:
        raise HTTPException(404, "unknown workflow")
    try:
        return {"started": key, "subject": workflows.start(key, body.subject)}
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/research/notes/{note_id}/pin")
def api_pin(note_id: int, pinned: bool = True):
    db.set_pinned(note_id, pinned)
    return {"ok": True}


# ---------- forecasts: the portfolio's future and the what-if bot ----------
@app.get("/api/forecast")
def api_forecast(monthly: float = 0.0, real: bool = False, start: float | None = None):
    if not 0 <= monthly <= 1_000_000:
        raise HTTPException(400, "monthly must be between 0 and 1,000,000")
    return forecast.portfolio_forecast(monthly, real, start)


class WhatIf(BaseModel):
    question: str
    real: bool = False


@app.post("/api/forecast/whatif")
def api_whatif(body: WhatIf):
    try:
        return forecast.whatif(body.question, body.real)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


class Rebalance(BaseModel):
    constraint: str
    portfolio: dict | None = None  # omit to use the linked accounts
    market: dict | None = None     # optional overrides for prices, betas, correlations


@app.post("/api/rebalance")
def api_rebalance(body: Rebalance):
    try:
        return rebalance.propose(body.constraint, body.portfolio, body.market)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from exc


# ---------- app updates from the project's GitHub branch ----------
@app.get("/api/update")
def api_update_status(force: bool = False):
    return updater.status(force)


@app.get("/api/version")
def api_version():
    on_disk = updater.code_version()
    return {"running": RUNNING_VERSION, "on_disk": on_disk, "stale": on_disk != RUNNING_VERSION}


@app.post("/api/shutdown")
def api_shutdown():
    """Lets a newer copy of the app replace this server (it only ever listens on this computer)."""
    threading.Timer(0.4, lambda: os._exit(0)).start()
    return {"ok": True}


@app.post("/api/update")
def api_update_apply():
    try:
        return updater.apply()
    except Exception as exc:
        raise HTTPException(400, f"Update failed: {exc}") from exc


# ---------- account connections ----------
def _guard(fn, *args):
    try:
        out = fn(*args)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(400, str(exc)) from exc
    _changed()
    return out


class RobinhoodLogin(BaseModel):
    username: str
    password: str
    mfa_code: str = ""


class Code(BaseModel):
    code: str


class SchwabBegin(BaseModel):
    app_key: str = ""
    app_secret: str = ""
    callback: str = ""


class SchwabFinish(BaseModel):
    received_url: str


class PlaidKeys(BaseModel):
    client_id: str
    secret: str
    env: str = "sandbox"


class PlaidExchange(BaseModel):
    public_token: str
    institution: str = ""


@app.get("/api/connect")
def api_connect_status():
    return connect.overview()


@app.post("/api/connect/robinhood")
def api_rh_start(body: RobinhoodLogin):
    return connect.robinhood.start(body.username, body.password, body.mfa_code)


@app.get("/api/connect/robinhood")
def api_rh_status():
    st = connect.robinhood.status()
    if st["state"] == "connected":
        _changed()
    return st


@app.post("/api/connect/robinhood/code")
def api_rh_code(body: Code):
    return connect.robinhood.submit_code(body.code)


@app.post("/api/connect/schwab/begin")
def api_schwab_begin(body: SchwabBegin):
    return _guard(connect.schwab_flow.begin, body.app_key, body.app_secret, body.callback)


@app.post("/api/connect/schwab/finish")
def api_schwab_finish(body: SchwabFinish):
    return _guard(connect.schwab_flow.finish, body.received_url)


@app.post("/api/connect/plaid/keys")
def api_plaid_keys(body: PlaidKeys):
    return _guard(connect.plaid_save_keys, body.client_id, body.secret, body.env)


@app.post("/api/connect/plaid/link-token")
def api_plaid_link_token():
    return {"link_token": _guard(connect.plaid_link_token)}


@app.post("/api/connect/plaid/exchange")
def api_plaid_exchange(body: PlaidExchange):
    return _guard(connect.plaid_exchange, body.public_token, body.institution)


@app.delete("/api/connect/plaid/bank/{item_id}")
def api_plaid_remove(item_id: str):
    return _guard(connect.plaid_remove, item_id)


@app.post("/api/connect/csv")
async def api_csv_upload(institution: str = Form(...), account: str = Form(...), kind: str = Form(...),
                         file: UploadFile = File(...)):
    return _guard(connect.csv_save, institution, account, kind, await file.read())


@app.delete("/api/connect/csv/{name}")
def api_csv_remove(name: str):
    return _guard(connect.csv_remove, name)


class RhSnapshot(BaseModel):
    accounts: list[dict]


@app.post("/api/robinhood/snapshot")
def api_rh_snapshot(body: RhSnapshot):
    """Balances from Claude's read-only Robinhood connector (see hub/connectors/rh_snapshot.py)."""
    snap = _guard(rh_snapshot.save, body.accounts)
    _changed()
    return {"as_of": snap["as_of"], "accounts": len(snap["accounts"])}


@app.post("/api/robinhood/sync")
def api_rh_sync():
    def run():
        rh_snapshot.sync()
        _changed()
    if not rh_snapshot.sync_status()["running"]:
        threading.Thread(target=run, daemon=True).start()
    return {**rh_snapshot.sync_status(), "running": True}


@app.get("/api/robinhood/sync")
def api_rh_sync_status():
    return rh_snapshot.sync_status()


@app.delete("/api/connect/{source}")
def api_disconnect(source: str):
    flows = {"robinhood": connect.robinhood.disconnect, "schwab": connect.schwab_flow.disconnect,
             "plaid": connect.plaid_disconnect}
    if source not in flows:
        raise HTTPException(404, "unknown source")
    _guard(flows[source])
    return connect.overview()


app.mount("/static", StaticFiles(directory=WEB), name="static")


def _asset_stamp() -> str:
    h = hashlib.sha1()
    for p in sorted(WEB.rglob("*.*")):  # every web file, sub-folders too, since stamped files are cached for good
        h.update(f"{p.name}{p.stat().st_mtime_ns}{p.stat().st_size}".encode())
    return h.hexdigest()[:10]


@app.get("/")
def index():
    # stamp every script and stylesheet so the app window never runs a cached copy after an update
    html = (WEB / "index.html").read_text(encoding="utf-8")
    stamp = _asset_stamp()
    for ext in (".js", ".css"):
        html = html.replace(ext + '"', f'{ext}?v={stamp}"')
    return HTMLResponse(html, headers={"Cache-Control": "no-store"})


def main():
    import uvicorn
    print(f"\n  Ferminal  ->  http://{config.HOST}:{config.PORT}\n")
    uvicorn.run(app, host=config.HOST, port=config.PORT, log_level="warning")


if __name__ == "__main__":
    main()
