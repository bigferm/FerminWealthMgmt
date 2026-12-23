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
    monkeypatch.setattr(config, "MODE", "live")
    from hub.connectors import rh_snapshot
    monkeypatch.setattr(rh_snapshot, "FILE", tmp_path / "robinhood_snapshot.json")  # never read the real snapshot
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


def test_starts_empty_then_csv_upload_fills_in():
    with TestClient(app) as c:
        s = c.get("/api/summary").json()
        assert s["accounts"] == [] and s["net_worth"] == 0  # no sample money in a fresh hub
        assert c.get("/api/networth/history").json() == []
        csv = b"Date,Description,Amount,Balance\n2026-12-01,Payroll,3000,4200.50\n"
        r = c.post("/api/connect/csv", headers=H, data={"institution": "Chase", "account": "Checking", "kind": "checking"},
                   files={"file": ("x.csv", csv, "text/csv")})
        assert r.status_code == 200 and r.json()["files"][0]["institution"] == "Chase"
        st = c.get("/api/connect").json()
        assert st["live"] is True and st["csv"]["state"] == "connected"
        s = c.get("/api/summary").json()
        assert s["net_worth"] == 4200.5 and s["accounts"][0]["source"] == "csv"
        c.delete("/api/connect/csv/Chase__Checking__checking.csv", headers=H)
        assert c.get("/api/summary").json()["accounts"] == []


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


def test_agents_ask_for_setup_instead_of_sample_notes(monkeypatch):
    from hub import db
    from hub.agents import llm
    from hub.agents.researchers import AGENTS
    monkeypatch.setattr(llm, "has_credentials", lambda: False)
    db.init()
    before = len(db.notes(limit=500))
    assert AGENTS["hustle"].run() == 0
    assert len(db.notes(limit=500)) == before
    assert db.runs()["hustle"]["status"] == "needs setup"


def test_purge_sample_data_runs_once():
    from hub import db
    from hub.agents.researchers import SAMPLE_TITLES
    db.init()
    with db.connect() as c:
        c.execute("DELETE FROM meta")
    db.add_note("hustle", SAMPLE_TITLES[0], "sample")
    db.save_snapshot(200679.0, {})
    db.purge_sample_data(SAMPLE_TITLES)
    assert not [n for n in db.notes(limit=500) if n["title"] == SAMPLE_TITLES[0]]
    assert db.snapshots() == []
    db.save_snapshot(5000.0, {})
    db.purge_sample_data(SAMPLE_TITLES)  # second call is a no-op
    assert len(db.snapshots()) == 1


def test_agents_report_needs_setup_before_first_run(monkeypatch):
    from hub.agents import researchers, llm
    monkeypatch.setattr(llm, "has_credentials", lambda: False)
    assert {a["status"] for a in researchers.status()} == {"needs setup"}


def test_robinhood_snapshot_shows_every_account(tmp_path, monkeypatch):
    from hub.connectors import rh_snapshot
    monkeypatch.setattr(rh_snapshot, "FILE", tmp_path / "rh.json")
    snap = {"accounts": [
        {"number": "809081813", "name": "Individual", "default": True, "cash": 0,
         "holdings": [{"symbol": "NVDA", "quantity": 1.5, "price": 120, "cost_basis": 150}]},
        {"number": "449777879", "name": "MCP", "cash": 100,
         "holdings": [{"symbol": "VOO", "quantity": 1, "price": 600, "cost_basis": 550, "asset_class": "etf"}]}]}
    with TestClient(app) as c:
        assert c.post("/api/robinhood/snapshot", json=snap).status_code == 403  # needs X-Hub
        assert c.post("/api/robinhood/snapshot", json={"accounts": [{"name": "x"}]}, headers=H).status_code == 400
        assert c.post("/api/robinhood/snapshot", json=snap, headers=H).json()["accounts"] == 2
        accts = {a["id"]: a for a in c.get("/api/summary").json()["accounts"]}
        assert accts["rh-7879"]["balance"] == 700 and accts["rh-1813"]["balance"] == 180
        assert c.get("/api/connect").json()["robinhood_mcp"]["accounts"] == 2


def test_plaid_uses_cached_balances_when_bank_not_responding(monkeypatch):
    def fake(path, body, timeout=30):
        if path == "/accounts/balance/get":
            raise RuntimeError("this institution is not currently responding to this request")
        if path == "/transactions/get":
            raise RuntimeError("institution down")
        return {"accounts": [{"account_id": "a1", "name": "Checking", "type": "depository", "subtype": "checking",
                              "balances": {"current": 450.99}}]}
    monkeypatch.setattr(plaid_bank, "call", fake)
    monkeypatch.setattr(plaid_bank, "items", lambda: [{"token": "t", "institution": "LMCU"}])
    c = plaid_bank.PlaidConnector()
    assert c.accounts()[0].balance == 450.99 and c.transactions() == []


def test_plaid_one_bank_needing_login_does_not_blank_the_others(monkeypatch):
    calls = []

    def fake(path, body, timeout=30):
        calls.append((path, body["access_token"]))
        if body["access_token"] == "bad":
            raise plaid_bank.PlaidError("login details changed", "ITEM_LOGIN_REQUIRED")
        if path == "/transactions/get":
            return {"transactions": []}
        return {"accounts": [{"account_id": "a1", "name": "Checking", "type": "depository", "subtype": "checking",
                              "balances": {"current": 100.0}}]}
    monkeypatch.setattr(plaid_bank, "call", fake)
    monkeypatch.setattr(plaid_bank, "items", lambda: [{"token": "bad", "institution": "OldBank"},
                                                      {"token": "good", "institution": "GoodBank"}])
    c = plaid_bank.PlaidConnector()
    out = c.accounts()
    assert [a.institution for a in out] == ["GoodBank"]
    assert len(c.problems) == 1 and "OldBank" in c.problems[0] and "sign in again" in c.problems[0]
    assert ("/accounts/get", "bad") not in calls  # no wasted second call for a login problem
    from hub import connectors
    _, _, err = connectors._pull(c)
    assert err and "OldBank" in err


def test_robinhood_failed_login_is_not_remembered_as_logged_in(monkeypatch):
    import robin_stocks.robinhood as rh
    from hub.connectors import robinhood as rhc
    monkeypatch.setattr(rhc.RobinhoodConnector, "_logged_in", False)
    monkeypatch.setattr(rhc.RobinhoodConnector, "_failed_at", 0.0)
    tries = []
    monkeypatch.setattr(rh, "login", lambda *a, **k: tries.append(1))  # robin_stocks returns None on failure
    conn = rhc.RobinhoodConnector()
    with pytest.raises(RuntimeError, match="didn't sign in"):
        conn._login()
    assert rhc.RobinhoodConnector._logged_in is False
    with pytest.raises(RuntimeError, match="isn't approved yet"):  # backs off instead of re-prompting the phone
        conn._login()
    assert len(tries) == 1
    monkeypatch.setattr(rhc.RobinhoodConnector, "_failed_at", 0.0)
    monkeypatch.setattr(rh, "login", lambda *a, **k: {"access_token": "x"})
    assert conn._login() is rh and rhc.RobinhoodConnector._logged_in is True
    monkeypatch.setattr(rhc.RobinhoodConnector, "_logged_in", False)


def test_schwab_expired_refresh_token_says_to_reconnect(monkeypatch):
    from hub.connectors import schwab

    class OAuthError(Exception):
        pass

    def boom(self, interactive=False):
        raise OAuthError("unsupported_token_type: Refresh token is invalid, expired or revoked")
    monkeypatch.setattr(schwab.SchwabConnector, "client", boom)
    with pytest.raises(RuntimeError, match="Reconnect it in Connect accounts"):
        schwab.SchwabConnector().accounts()


def test_side_income_profile_is_per_user():
    from hub import db
    from hub.agents.researchers import AGENTS
    from hub.app import app
    with TestClient(app) as c:
        assert c.post("/api/research/profile", headers=H, json={"text": ""}).status_code == 200
        assert "Who I am" not in AGENTS["hustle"].prompt()
        c.post("/api/research/profile", headers=H, json={"text": " a nurse with 5 hours a week "})
        assert c.get("/api/research").json()["profile"] == "a nurse with 5 hours a week"
        assert "Who I am: a nurse with 5 hours a week. Mix" in AGENTS["hustle"].prompt()
        assert c.post("/api/research/profile", headers=H, json={"text": "x" * 601}).status_code == 422
        db.delete_meta("side_income_profile")
