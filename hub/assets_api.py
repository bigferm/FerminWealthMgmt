"""Manual assets and liabilities CRUD. Register with `app.include_router(router)`."""
from fastapi import APIRouter, Body, HTTPException

from . import assets, disclaimers, portfolio

router = APIRouter(prefix="/api/assets")


def _changed():
    portfolio.refresh()  # net worth and accounts include manual items


@router.get("")
def list_assets():
    return {"items": assets.list_all(), "totals": assets.totals(), "kinds": assets.KINDS,
            **disclaimers.block("Manual values are estimates you entered; growth and amortization are editable assumptions.")}


@router.post("", status_code=201)
def create_asset(body: dict = Body(...)):
    try:
        item = assets.create(body)
    except ValueError as e:
        raise HTTPException(422, str(e))
    _changed()
    return item


@router.get("/{asset_id}")
def get_asset(asset_id: int):
    item = assets.get(asset_id)
    if not item:
        raise HTTPException(404, "asset not found")
    return item


@router.put("/{asset_id}")
def update_asset(asset_id: int, body: dict = Body(...)):
    try:
        item = assets.update(asset_id, body)
    except ValueError as e:
        raise HTTPException(422, str(e))
    if not item:
        raise HTTPException(404, "asset not found")
    _changed()
    return item


@router.delete("/{asset_id}")
def delete_asset(asset_id: int):
    if not assets.delete(asset_id):
        raise HTTPException(404, "asset not found")
    _changed()
    return {"deleted": asset_id}
