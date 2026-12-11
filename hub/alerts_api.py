"""Alerts endpoints. Register with `app.include_router(router)`."""
from fastapi import APIRouter, Body, HTTPException, Query

from . import alerts

router = APIRouter(prefix="/api/alerts")


@router.get("")
def get_alerts(include_dismissed: bool = False, severity: str | None = Query(None, pattern="^(info|warn|critical)$"),
               limit: int = Query(100, ge=1, le=500)):
    items = alerts.list_alerts(include_dismissed, severity, limit)
    counts = {s: sum(1 for a in items if a["severity"] == s and not a["dismissed"]) for s in alerts.SEVERITIES}
    return {"alerts": items, "counts": counts, **alerts.response_meta()}


@router.get("/rules")
def get_rules():
    return {"rules": alerts.get_rules(), **alerts.response_meta()}


@router.put("/rules")
def put_rules(body: dict = Body(...)):
    """Body: {"concentration": {"enabled": true, "threshold": 30}, ...} (a {"rules": {...}} wrapper is accepted)."""
    try:
        return {"rules": alerts.set_rules(body.get("rules", body)), **alerts.response_meta()}
    except ValueError as e:
        raise HTTPException(422, str(e))


@router.post("/evaluate")
def post_evaluate():
    return {**alerts.evaluate(), **alerts.response_meta()}


@router.post("/{alert_id}/dismiss")
def post_dismiss(alert_id: int):
    if not alerts.dismiss(alert_id):
        raise HTTPException(404, "alert not found")
    return {"dismissed": alert_id}
