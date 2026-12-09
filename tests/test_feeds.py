import os
import tempfile
import time

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_MODE"] = "demo"
os.environ["HUB_SECRETS_BACKEND"] = "file"

from fastapi.testclient import TestClient  # noqa: E402

from hub import db  # noqa: E402
from hub.app import app  # noqa: E402
from hub.feeds import alerts  # noqa: E402
from hub.feeds.stream import STREAM, PriceStream  # noqa: E402

H = {"X-Hub": "1"}


def _wait_for_ticks(seq=0, timeout=6.0):
    end = time.time() + timeout
    while time.time() < end:
        new_seq, rows = STREAM.changes_since(seq)
        if rows:
            return new_seq, rows
        time.sleep(0.2)
    raise AssertionError("no ticks arrived")


def test_demo_stream_ticks_offline():
    with TestClient(app) as c:
        snap = c.get("/api/feeds/snapshot").json()
        _, rows = _wait_for_ticks(snap["seq"])
        assert STREAM.source == "demo"
        syms = {r["symbol"] for r in c.get("/api/feeds/snapshot").json()["rows"]}
        assert {"SPY", "NVDA"} <= syms
        assert all(r["price"] > 0 for r in rows)


def test_rules_crud_and_validation():
    with TestClient(app) as c:
        assert any(r["symbol"] == "*" and r["kind"] == "move" for r in c.get("/api/feeds/rules").json())
        r = c.post("/api/feeds/rules", json={"symbol": "nvda", "kind": "above", "value": 200}, headers=H).json()
        assert r["symbol"] == "NVDA" and r["enabled"]
        assert c.post("/api/feeds/rules", json={"symbol": "*", "kind": "above", "value": 5}, headers=H).status_code == 400
        assert c.post("/api/feeds/rules", json={"symbol": "X", "kind": "nope", "value": 5}, headers=H).status_code == 400
        assert c.post("/api/feeds/rules", json={"symbol": "X", "kind": "move", "value": 1}).status_code == 403
        c.post(f"/api/feeds/rules/{r['id']}/enabled?enabled=false", headers=H)
        assert not next(x for x in c.get("/api/feeds/rules").json() if x["id"] == r["id"])["enabled"]
        c.delete(f"/api/feeds/rules/{r['id']}", headers=H)
        assert all(x["id"] != r["id"] for x in c.get("/api/feeds/rules").json())


def test_alert_rules_fire_once_and_rearm():
    db.init()
    rule = alerts.add_rule("ZZZT", "above", 100)
    alerts.add_rule("ZZZT", "spike", 2)
    s = PriceStream()
    fired = []
    s.listeners.append(lambda sym, row: fired.extend(alerts.check(sym, row)))
    s.update("ZZZT", 99.0)
    s.update("ZZZT", 101.0)   # crosses 100 (+2.0% in seconds -> spike too)
    s.update("ZZZT", 102.0)   # still above: no repeat
    kinds = [a["kind"] for a in fired if a["symbol"] == "ZZZT"]
    assert kinds.count("above") == 1 and kinds.count("spike") == 1
    s.update("ZZZT", 98.0)    # clears, re-arms
    s.update("ZZZT", 100.5)
    assert [a["kind"] for a in fired].count("above") == 2
    hist = alerts.history(10)
    assert hist[0]["symbol"] == "ZZZT" and not hist[0]["seen"]
    alerts.mark_seen()
    assert alerts.history(10, unseen_only=True) == []
    alerts.delete_rule(rule["id"])


def test_move_rule_fires_once_per_day():
    db.init()
    s = PriceStream()
    fired = []
    s.listeners.append(lambda sym, row: fired.extend(alerts.check(sym, row)))
    s.update("MOVR", 50.0)             # first tick sets prev_close = 50
    s.update("MOVR", 52.0)             # +4% crosses default 3% move rule
    s.update("MOVR", 53.0)
    assert [a["kind"] for a in fired if a["symbol"] == "MOVR"] == ["move"]


def test_calendar_offline_is_demo_and_sorted():
    with TestClient(app) as c:
        cal = c.get("/api/feeds/calendar").json()
    assert cal["earnings"] and cal["economic"]
    dates = [e["date"] for e in cal["earnings"]]
    assert dates == sorted(dates)
    assert all(e["source"] == "demo" for e in cal["earnings"] + cal["economic"])
    assert not any(e["symbol"] in ("SPY", "QQQ", "BTC-USD") for e in cal["earnings"])
