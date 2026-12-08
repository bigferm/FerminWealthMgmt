"""HTTP endpoints for the Trading Feeds screen, including a server-sent event stream."""
import asyncio
import json
import queue

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from . import alerts, calendar
from .stream import STREAM

router = APIRouter(prefix="/api/feeds")
_alert_queues: list[queue.SimpleQueue] = []


def _start() -> None:
    alerts.init()
    if alerts.check not in STREAM.listeners:
        STREAM.listeners.append(alerts.check)
    if _broadcast not in alerts._listeners:
        alerts._listeners.append(_broadcast)
    STREAM.ensure_started()


def _broadcast(alert: dict) -> None:
    for q in list(_alert_queues):
        q.put(alert)


@router.get("/snapshot")
def snapshot():
    _start()
    return STREAM.snapshot()


@router.get("/stream")
async def stream(request: Request, since: int = 0):
    """Server-sent events: `ticks` every second with what changed, `alert` the moment a rule fires."""
    _start()
    q: queue.SimpleQueue = queue.SimpleQueue()
    _alert_queues.append(q)

    async def events():
        seq = since
        try:
            yield f"event: hello\ndata: {json.dumps({'source': STREAM.source, 'seq': STREAM.seq})}\n\n"
            beat = 0
            while not await request.is_disconnected():
                while not q.empty():
                    yield f"event: alert\ndata: {json.dumps(q.get())}\n\n"
                seq, rows = STREAM.changes_since(seq)
                if rows:
                    yield f"event: ticks\ndata: {json.dumps({'seq': seq, 'source': STREAM.source, 'rows': rows})}\n\n"
                beat += 1
                if beat % 15 == 0:
                    yield ": keep-alive\n\n"
                await asyncio.sleep(1)
        finally:
            if q in _alert_queues:
                _alert_queues.remove(q)

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


class Rule(BaseModel):
    symbol: str
    kind: str
    value: float
    note: str = ""


@router.get("/rules")
def get_rules():
    return alerts.rules()


@router.post("/rules")
def add_rule(body: Rule):
    try:
        return alerts.add_rule(body.symbol, body.kind, body.value, body.note)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/rules/{rule_id}/enabled")
def toggle_rule(rule_id: int, enabled: bool = True):
    alerts.set_enabled(rule_id, enabled)
    return {"ok": True}


@router.delete("/rules/{rule_id}")
def delete_rule(rule_id: int):
    alerts.delete_rule(rule_id)
    return {"ok": True}


@router.get("/alerts")
def get_alerts(limit: int = 100, unseen: bool = False):
    return alerts.history(min(limit, 500), unseen)


@router.post("/alerts/seen")
def alerts_seen():
    alerts.mark_seen()
    return {"ok": True}


@router.get("/calendar")
def get_calendar(days: int = 45):
    return {"earnings": calendar.earnings(max(1, min(days, 90))), "economic": calendar.economic()}
