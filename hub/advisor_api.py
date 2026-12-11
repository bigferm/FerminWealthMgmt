"""HTTP surface for the deterministic advisor. Register with `app.include_router(router)`."""
from fastapi import APIRouter, Body, HTTPException, Query

from . import advisor, advisor_store, portfolio

router = APIRouter(prefix="/api/advisor")


def _profile_raw() -> dict:
    return advisor_store.load_profile()


def _run() -> dict:
    return advisor.advise(portfolio.summary(), _profile_raw())


def _meta(r: dict) -> dict:
    return {"disclaimer": r["disclaimer"], "as_of": r["as_of"], "rates_as_of": r["rates_as_of"], "data_source": r["data_source"]}


@router.get("/plays")
def plays(category: str | None = None, limit: int = Query(0, ge=0, le=200), min_gain: float = Query(0, ge=0)):
    r = _run()
    items = [p for p in r["plays"] if (not category or p["category"] == category) and p["est_annual_gain"] >= min_gain]
    if limit:
        items = items[:limit]
    return {**_meta(r), "count": len(items), "plays": items, "totals": r["totals"], "inferred": r["inferred"],
            "missing_inputs": r["missing_inputs"], "assumptions": r["assumptions"],
            "categories": sorted({p["category"] for p in r["plays"]})}


@router.get("/score")
def score():
    r = _run()
    return {**_meta(r), **r["wealth_score"]}


@router.get("/plan")
def plan():
    r = _run()
    return {**_meta(r), **r["plan"]}


@router.get("/waterfall")
def waterfall(amount: float = Query(1000, gt=0, le=1e9)):
    return advisor.waterfall_for(portfolio.summary(), _profile_raw(), amount)


def _profile_payload() -> dict:
    raw = _profile_raw()
    return {"disclaimer": advisor.DISCLAIMER, "profile": advisor.normalize_profile(raw), "stored_keys": sorted(raw),
            "defaults": advisor.DEFAULT_PROFILE, "rates_as_of": advisor.RATES_AS_OF}


@router.get("/profile")
def get_profile():
    return _profile_payload()


def _save(body: dict, replace: bool) -> dict:
    if not isinstance(body, dict):
        raise HTTPException(422, "body must be a JSON object")
    base = {} if replace else _profile_raw()
    try:
        advisor.normalize_profile({**base, **body})  # validate only
    except ValueError as e:
        raise HTTPException(422, str(e))
    known = {k: v for k, v in {**base, **body}.items() if k in advisor.DEFAULT_PROFILE}
    advisor_store.save_profile(known)
    return _profile_payload()


@router.put("/profile")
def put_profile(body: dict = Body(...)):
    """Replace the stored profile (omitted fields revert to defaults)."""
    return _save(body, replace=True)


@router.post("/profile")
def post_profile(body: dict = Body(...)):
    """Merge the given fields into the stored profile."""
    return _save(body, replace=False)
