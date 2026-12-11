"""Sync-health endpoints. Register with `app.include_router(router)`."""
from fastapi import APIRouter

from . import disclaimers, health

router = APIRouter(prefix="/api/health")


@router.get("")
def get_health():
    return {**health.report(), **disclaimers.block()}


@router.get("/overall")
def get_overall():
    return health.overall()
