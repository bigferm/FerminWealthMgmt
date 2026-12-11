"""Middleware coverage: every non-GET route needs X-Hub, every route needs a local Host header."""
import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ.setdefault("HUB_SCHEDULER", "0")
os.environ.setdefault("HUB_OFFLINE", "1")
os.environ.setdefault("HUB_MODE", "demo")
os.environ.setdefault("HUB_SECRETS_BACKEND", "file")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub.app import app  # noqa: E402

ROUTES = [(m.upper(), path) for path, ops in app.openapi()["paths"].items() for m in ops
          if m.upper() not in ("HEAD", "OPTIONS")]
WRITES = [(m, p) for m, p in ROUTES if m not in ("GET",)]


def _fill(path: str) -> str:
    import re
    return re.sub(r"\{[^}]+\}", "1", path)


def test_new_routers_are_registered():
    paths = {p for _, p in ROUTES}
    for prefix in ("/api/forecast", "/api/advisor", "/api/brief", "/api/alerts", "/api/rebalance", "/api/assets",
                   "/api/health", "/api/market/status"):
        assert any(p.startswith(prefix) for p in paths), prefix
    assert len(WRITES) >= 20


@pytest.mark.parametrize("method,path", WRITES)
def test_write_without_x_hub_is_403(method, path):
    with TestClient(app) as c:
        r = c.request(method, _fill(path), json={})
    assert r.status_code == 403, (method, path)


@pytest.mark.parametrize("method,path", ROUTES)
def test_foreign_host_is_403(method, path):
    with TestClient(app) as c:
        r = c.request(method, _fill(path), json={}, headers={"Host": "evil.example", "X-Hub": "1"})
    assert r.status_code == 403, (method, path)


@pytest.mark.parametrize("host", ["evil.example:8795", "127.0.0.1.evil.example", "localhost.evil.com", "10.0.0.5:8795"])
def test_host_variants_rejected(host):
    with TestClient(app) as c:
        assert c.get("/api/brief/history", headers={"Host": host}).status_code == 403
