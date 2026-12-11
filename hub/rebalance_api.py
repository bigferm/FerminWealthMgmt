"""Rebalancing what-if endpoints (educational; never executes trades). Register with `app.include_router(router)`."""
from fastapi import APIRouter, Body, HTTPException, Query

from . import rebalance

router = APIRouter(prefix="/api/rebalance")


@router.get("/targets")
def get_targets():
    return rebalance._wrap({"targets": rebalance.get_targets()})


@router.put("/targets")
def put_targets(body: dict = Body(...)):
    """Body: {"asset_class": {"equity": 60, "etf": 25, "cash": 15}, "symbol": {"VOO": 20}}; each key optional,
    {} clears that kind."""
    try:
        t = rebalance.set_targets(body.get("asset_class"), body.get("symbol"))
    except ValueError as e:
        raise HTTPException(422, str(e))
    return rebalance._wrap({"targets": t})


@router.get("/drift")
def get_drift(band: float = Query(rebalance.DEFAULT_BAND_PTS, ge=0, le=50)):
    return rebalance.drift(band=band)


@router.post("/whatif")
def post_whatif(body: dict = Body(...)):
    try:
        return rebalance.what_if(None, body)
    except ValueError as e:
        raise HTTPException(422, str(e))


@router.get("/plan")
def get_plan(band: float = Query(rebalance.DEFAULT_BAND_PTS, ge=0, le=50), contribution: float = Query(0.0, ge=0, le=1e9)):
    return rebalance.plan(band=band, contribution=contribution)


@router.get("/lots")
def get_lots():
    return rebalance.lots()
