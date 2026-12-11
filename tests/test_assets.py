import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_MODE"] = "demo"
os.environ["HUB_SECRETS_BACKEND"] = "file"
os.environ["ANTHROPIC_API_KEY"] = ""

import pytest  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import config, db, portfolio  # noqa: E402


@pytest.fixture(autouse=True)
def env(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "t.db")
    monkeypatch.setattr(config, "MODE", "demo")
    db.init()
    portfolio.refresh()
    yield
    portfolio.refresh()


def client(router):
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)

from datetime import date

from hub import assets  # noqa: E402
from hub.assets_api import router  # noqa: E402


def test_summary_unchanged_without_manual_items():
    s = portfolio.summary()
    assert not any(a["type"] == "manual" for a in s["accounts"])
    assert all(a["key"] != "manual" for a in s["allocation"])


def test_crud_and_rollup():
    base = portfolio.summary()["net_worth"]
    with client(router) as c:
        r = c.post("/api/assets", json={"name": "House", "kind": "home", "value": 400000, "growth_pct": 3,
                                        "as_of": "2025-12-11"})
        assert r.status_code == 201
        house = r.json()
        assert house["category"] == "asset" and house["current_value"] > 400000
        loan = c.post("/api/assets", json={"name": "Mortgage", "kind": "mortgage", "value": 300000, "apr_pct": 6,
                                           "monthly_payment": 2000, "as_of": "2025-12-11"}).json()
        assert loan["signed_value"] < 0 and loan["current_value"] < 300000 + 1  # amortizes only if payment > interest
        listing = c.get("/api/assets").json()
        assert len(listing["items"]) == 2 and listing["totals"]["net"] == round(house["current_value"] - loan["current_value"], 2)
        assert "disclaimer" in listing
        s = portfolio.summary()
        manual = [a for a in s["accounts"] if a["type"] == "manual"]
        assert {a["name"] for a in manual} == {"House", "Mortgage"}
        assert s["net_worth"] == round(base + house["signed_value"] + loan["signed_value"], 2)
        assert any(a["key"] == "manual" for a in s["allocation"])
        assert abs(sum(a["pct"] for a in s["allocation"]) - 100) < 0.01
        assert c.put(f"/api/assets/{house['id']}", json={"value": 500000}).json()["value"] == 500000
        assert c.delete(f"/api/assets/{house['id']}").status_code == 200
        assert c.get(f"/api/assets/{house['id']}").status_code == 404
        assert c.delete("/api/assets/999").status_code == 404


def test_validation():
    with client(router) as c:
        assert c.post("/api/assets", json={"name": "x", "kind": "boat", "value": 1}).status_code == 422
        assert c.post("/api/assets", json={"name": "x", "kind": "home", "value": -5}).status_code == 422
        assert c.post("/api/assets", json={"name": "x", "kind": "home"}).status_code == 422
        assert c.put("/api/assets/1", json={"as_of": "nope"}).status_code in (404, 422)


def test_value_models():
    row = {"kind": "loan", "value": 10000.0, "apr_pct": 6.0, "monthly_payment": 500.0, "as_of": "2026-01-01", "growth_pct": None}
    assert 8000 < assets.current_value(row, date(2026, 3, 1)) < 9100
    assert assets.current_value(row, date(2030, 1, 1)) == 0.0  # paid off, floored at zero
    asset = {"kind": "vehicle", "value": 20000.0, "growth_pct": -10.0, "apr_pct": None, "monthly_payment": None, "as_of": "2025-01-01"}
    assert 17900 < assets.current_value(asset, date(2026, 1, 1)) < 18100
    plain = {**asset, "growth_pct": None}
    assert assets.current_value(plain, date(2030, 1, 1)) == 20000.0
