import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_SECRETS_BACKEND"] = "file"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import config, connect, secrets  # noqa: E402
from hub.app import app  # noqa: E402
from hub.connectors import plaid_bank  # noqa: E402

H = {"X-Hub": "1"}


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(secrets, "FILE", tmp_path / "secrets.json")
    monkeypatch.setattr(config, "IMPORTS_DIR", tmp_path / "imports")
    monkeypatch.setattr(config, "MODE", "auto")
    from hub import portfolio
    portfolio.refresh()
    for k in ("PLAID_CLIENT_ID", "PLAID_SECRET", "PLAID_ACCESS_TOKENS", "ROBINHOOD_USERNAME"):
        monkeypatch.delenv(k, raising=False)
    yield


def test_secret_store_roundtrip():
    secrets.set("X_KEY", "abc")
    assert secrets.get("X_KEY") == "abc"
    secrets.delete("X_KEY")
    assert secrets.get("X_KEY") == ""


def test_writes_need_local_header_and_host():
    with TestClient(app) as c:
        assert c.post("/api/refresh").status_code == 403
        assert c.post("/api/refresh", headers=H).status_code == 200
        assert c.get("/api/summary", headers={"host": "evil.example.com"}).status_code == 403


def test_csv_upload_switches_to_live():
    with TestClient(app) as c:
        assert c.get("/api/connect").json()["live"] is False
        csv = b"Date,Description,Amount,Balance\n2026-12-01,Payroll,3000,4200.50\n"
        r = c.post("/api/connect/csv", headers=H, data={"institution": "Chase", "account": "Checking", "kind": "checking"},
                   files={"file": ("x.csv", csv, "text/csv")})
        assert r.status_code == 200 and r.json()["files"][0]["institution"] == "Chase"
        st = c.get("/api/connect").json()
        assert st["live"] is True and st["csv"]["state"] == "connected"
        s = c.get("/api/summary").json()
        assert s["net_worth"] == 4200.5 and s["accounts"][0]["source"] == "csv"
        c.delete("/api/connect/csv/Chase__Checking__checking.csv", headers=H)
        assert c.get("/api/connect").json()["live"] is False


def test_csv_upload_rejects_bad_type():
    with TestClient(app) as c:
        r = c.post("/api/connect/csv", headers=H, data={"institution": "Chase", "account": "X", "kind": "bogus"},
                   files={"file": ("x.csv", b"a", "text/csv")})
        assert r.status_code == 400


def test_plaid_link_flow(monkeypatch):
    calls = []

    def fake(path, body):
        calls.append(path)
        return {"/link/token/create": {"link_token": "link-sandbox-1"},
                "/item/public_token/exchange": {"access_token": "access-1", "item_id": "item-1"},
                "/item/remove": {}}[path]
    monkeypatch.setattr(plaid_bank, "call", fake)
    monkeypatch.setattr(connect, "plaid_call", fake)
    with TestClient(app) as c:
        r = c.post("/api/connect/plaid/keys", headers=H, json={"client_id": "cid", "secret": "sec", "env": "sandbox"})
        assert r.status_code == 200 and r.json()["state"] == "keys"
        assert c.post("/api/connect/plaid/link-token", headers=H).json()["link_token"] == "link-sandbox-1"
        r = c.post("/api/connect/plaid/exchange", headers=H, json={"public_token": "public-1", "institution": "Ally"})
        assert r.json()["banks"] == [{"institution": "Ally", "item_id": "item-1"}]
        status = c.get("/api/connect").json()
        assert "access-1" not in str(status) and "sec" not in str(status["plaid"])  # secrets never leave the server
        c.delete("/api/connect/plaid", headers=H)
        assert c.get("/api/connect").json()["plaid"]["state"] == "idle"
    assert "/item/remove" in calls


def test_robinhood_flow_routes_2fa_prompt(monkeypatch):
    import sys
    import time
    import types

    auth = types.ModuleType("robin_stocks.robinhood.authentication")
    rh = types.ModuleType("robin_stocks.robinhood")

    def login(username, password, mfa_code=None, store_session=True):
        code = auth.input("Enter the sms verification code sent to your device: ")
        return {"access_token": "t"} if code == "123456" else {"detail": "bad code"}
    rh.login, rh.authentication = login, auth
    pkg = types.ModuleType("robin_stocks")
    pkg.robinhood = rh
    monkeypatch.setitem(sys.modules, "robin_stocks", pkg)
    monkeypatch.setitem(sys.modules, "robin_stocks.robinhood", rh)
    monkeypatch.setitem(sys.modules, "robin_stocks.robinhood.authentication", auth)

    flow = connect.RobinhoodFlow()
    flow.start("me@example.com", "pw")
    for _ in range(50):
        if flow.state == "need_code":
            break
        time.sleep(0.02)
    assert flow.state == "need_code" and "sms" in flow.prompt
    flow.submit_code("123456")
    for _ in range(50):
        if flow.state == "connected":
            break
        time.sleep(0.02)
    assert flow.status()["state"] == "connected"
    assert flow.status()["account"] == "me…@example.com"
    assert secrets.get("ROBINHOOD_PASSWORD") == "pw"
