"""Local web server: JSON API + the dashboard. Binds to 127.0.0.1 so it never leaves your machine."""
import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import config, connectors, db, portfolio, scheduler
from .agents.researchers import AGENTS, status as agent_status
from .market import news, quotes

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
WEB = config.ROOT / "web"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init()
    if config.SCHEDULER_ENABLED:
        scheduler.start()
        runs = db.runs()

        def warm():
            portfolio.snapshot()
            for key, agent in AGENTS.items():
                if key not in runs:  # first launch: fill the research desk right away
                    agent.run()
        threading.Thread(target=warm, daemon=True).start()
    yield
    scheduler.stop()


app = FastAPI(title="Fermin Wealth Hub", lifespan=lifespan)


@app.get("/api/summary")
def api_summary():
    return portfolio.summary()


@app.post("/api/refresh")
def api_refresh():
    portfolio.refresh()
    quotes.quotes.cache_clear()
    news.headlines.cache_clear()
    quotes.screener_rows.cache_clear()
    portfolio.snapshot()
    return {"ok": True}


@app.get("/api/networth/history")
def api_networth_history():
    snaps = db.snapshots()
    if config.MODE != "live" and len(snaps) < 5:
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
    return {"agents": agent_status(), "notes": db.notes(agent, min(limit, 200))}


@app.post("/api/research/{agent}/run")
def api_run_agent(agent: str):
    if agent not in AGENTS:
        raise HTTPException(404, "unknown agent")
    threading.Thread(target=AGENTS[agent].run, daemon=True).start()
    return {"started": agent}


@app.post("/api/research/notes/{note_id}/pin")
def api_pin(note_id: int, pinned: bool = True):
    db.set_pinned(note_id, pinned)
    return {"ok": True}


@app.get("/api/connectors")
def api_connectors():
    return {"mode": config.MODE, "connectors": connectors.status()}


app.mount("/static", StaticFiles(directory=WEB), name="static")


@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


def main():
    import uvicorn
    print(f"\n  Fermin Wealth Hub  ->  http://{config.HOST}:{config.PORT}\n")
    uvicorn.run(app, host=config.HOST, port=config.PORT, log_level="warning")


if __name__ == "__main__":
    main()
