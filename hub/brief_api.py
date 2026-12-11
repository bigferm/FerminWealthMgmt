"""Weekly Portfolio Brief endpoints. Register with `app.include_router(router)`."""
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import PlainTextResponse

from . import brief

router = APIRouter(prefix="/api/brief")


@router.get("/latest")
def get_latest():
    b = brief.latest()
    if not b:
        raise HTTPException(404, "no brief yet; POST /api/brief/generate")
    return b


@router.get("/history")
def get_history(limit: int = Query(20, ge=1, le=200)):
    return {"briefs": brief.history(limit)}


@router.post("/generate")
def post_generate(narrative: bool = True):
    """Builds, stores and returns a new brief. `narrative=false` skips the LLM even if credentials exist."""
    return brief.generate(narrative=narrative)


@router.get("/{brief_id}/markdown", response_class=PlainTextResponse)
def get_markdown(brief_id: int):
    b = brief.get(brief_id)
    if not b:
        raise HTTPException(404, "brief not found")
    return PlainTextResponse(brief.to_markdown(b), media_type="text/markdown; charset=utf-8")
