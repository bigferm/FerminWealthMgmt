"""Forecast endpoints. Register with ``app.include_router(forecast_api.router)``."""
import threading

from fastapi import APIRouter, Depends, HTTPException, Query

from . import config, db, forecast as fc, portfolio
from .market import quotes

router = APIRouter(prefix="/api/forecast")
_SIM_SLOTS = threading.BoundedSemaphore(3)  # Monte Carlo is CPU-bound: never let requests pile up behind each other


def _sim_slot():
    if not _SIM_SLOTS.acquire(blocking=False):
        raise HTTPException(429, "Too many simulations running; try again in a few seconds")
    try:
        yield
    finally:
        _SIM_SLOTS.release()


def _inputs() -> dict:
    return fc.load_inputs()


@router.get("/portfolio", dependencies=[Depends(_sim_slot)])
def forecast_portfolio(years: int = Query(20, ge=1, le=50), monthly_contribution: float = Query(0.0, ge=0, le=1e7),
                       inflation: float = Query(0.0, ge=0, le=0.25), paths: int = Query(1000, ge=100, le=5000),
                       method: str = Query("gbm", pattern="^(gbm|bootstrap)$"), seed: int = 42):
    d = _inputs()
    m = fc.portfolio_model(d["positions"], d["histories"])
    out = fc.project_portfolio(d["start_value"], m["mu"], m["sigma"], years, monthly_contribution, inflation,
                               paths, seed, m["returns"], method)
    out["history_source"] = d["history_source"]
    return out


@router.get("/goal", dependencies=[Depends(_sim_slot)])
def forecast_goal(target: float = Query(..., gt=0, le=1e13), years: float = Query(..., gt=0, le=60),
                  monthly: float = Query(0.0, ge=0, le=1e7), inflation: float = Query(0.025, ge=0, le=0.25),
                  paths: int = Query(2000, ge=100, le=5000), desired: float = Query(0.85, gt=0, lt=1),
                  method: str = Query("gbm", pattern="^(gbm|bootstrap)$"), seed: int = 42):
    d = _inputs()
    m = fc.portfolio_model(d["positions"], d["histories"])
    return fc.goal_probability(d["start_value"], target, years, monthly, m["mu"], m["sigma"], inflation,
                               paths, seed, desired, m["returns"], method)


@router.get("/symbol/{symbol}")
def forecast_symbol(symbol: str):
    sym = symbol.upper()[:15]
    held = {p["symbol"]: p["asset_class"] for p in _inputs()["positions"]}
    cls = held.get(sym) or ("crypto" if sym.endswith("-USD") else "equity")
    if cls == "crypto" and "-" not in sym:
        sym_q = f"{sym}-USD"
    else:
        sym_q = sym
    return fc.symbol_forecast(sym, quotes.history(sym_q, "1y"), cls)


@router.get("/scenarios")
def forecast_scenarios():
    return fc.stress_test(_inputs()["positions"])


@router.get("/risk")
def forecast_risk():
    d = _inputs()
    out = fc.risk_metrics(d["positions"], d["histories"], d["benchmark"])
    out["history_source"] = d["history_source"]
    return out


@router.get("/cashflow")
def forecast_cashflow(days: int = Query(90, ge=7, le=366)):
    d = _inputs()
    return fc.cashflow_forecast(d["transactions"], d["liquid_balance"], days)


@router.get("/networth")
def forecast_networth(years: int = Query(5, ge=1, le=40), monthly_contribution: float = Query(0.0, ge=0, le=1e7)):
    current = portfolio.summary()["net_worth"]
    try:
        hist = db.snapshots()
    except Exception:  # database not initialised yet
        hist = []
    if config.MODE == "demo" and len(hist) < 5:
        hist = fc.demo_networth_history(current)
    return fc.networth_forecast(hist, years, monthly_contribution, current)
