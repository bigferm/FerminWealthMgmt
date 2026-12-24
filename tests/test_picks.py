import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_SECRETS_BACKEND"] = "file"

import pandas as pd  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import db, picks  # noqa: E402
from hub.agents import llm  # noqa: E402
from hub.agents.researchers import InvestingAgent  # noqa: E402
from hub.app import app  # noqa: E402
from hub.market import quotes  # noqa: E402

H = {"X-Hub": "1"}
REAL_DAILY = quotes.daily.__wrapped__  # the fixture below replaces quotes.daily


def bar(open_, close, div=0.0, split=0.0):
    return {"open": open_, "close": close, "div": div, "split": split}


SPY = {"2026-12-15": bar(700, 700), "2026-12-16": bar(700, 707), "2026-12-17": bar(707, 712, div=2), "2026-12-18": bar(714, 721)}


@pytest.fixture(autouse=True)
def ledger(monkeypatch):
    db.init()
    with db.connect() as c:
        c.execute("DELETE FROM ai_picks")
    bars = {"SPY": SPY}
    monkeypatch.setattr(quotes, "daily", lambda symbols, start: {s: bars[s] for s in symbols if s in bars})
    return bars


def real(ref, side, sym, qty, price, spy, at):
    return {"ref": ref, "side": side, "symbol": sym, "quantity": qty, "price": price, "spy_price": spy, "at": at, "paper": False}


def test_real_trades_match_the_same_dollars_in_spy(ledger):
    ledger["AAA"] = {d: bar(50, c) for d, c in zip(SPY, (50, 52, 55, 60))}
    trades = [real("1", "buy", "AAA", 4, 50, 700, "2026-12-15T16:00:00Z"), real("2", "sell", "AAA", 1, 54, 714, "2026-12-17T16:00:00Z")]
    assert picks.add(trades) == 2 and picks.add(trades) == 0  # logging twice changes nothing
    b = picks.score()["real"]
    p = b["picks"][0]
    # sold 1 share for +4, still hold 3 for +30; SPY: 50/700 share sold at +16, 150/700 still held at +23
    assert p["status"] == "trimmed" and p["gain"] == pytest.approx(34) and p["dollars"] == pytest.approx(200)
    assert p["spy_gain"] == pytest.approx(50 / 700 * 16 + 150 / 700 * 23)
    assert [h["ai"] for h in b["history"]] == [0, 8, 19, 34] and b["ahead"] == b["scored"] == 1


def test_a_split_after_the_trade_changes_nothing(ledger):
    ledger["AAA"] = {"2026-12-15": bar(50, 50), "2026-12-16": bar(50, 50, split=2), "2026-12-17": bar(50, 50), "2026-12-18": bar(50, 55)}
    picks.add([real("1", "buy", "AAA", 1, 100, 700, "2026-12-15T16:00:00Z")])
    assert picks.score()["real"]["picks"][0]["gain"] == pytest.approx(10)


@pytest.mark.parametrize("logged, day, price", [("2026-12-16T13:00:00+00:00", "2026-12-16", 10), ("2026-12-16T15:00:00+00:00", "2026-12-17", 20)])
def test_paper_fills_at_the_next_open(ledger, monkeypatch, logged, day, price):
    ledger["AAA"] = {"2026-12-15": bar(5, 5), "2026-12-16": bar(10, 20), "2026-12-17": bar(20, 22), "2026-12-18": bar(22, 25)}
    monkeypatch.setattr(db, "now_iso", lambda: logged)
    picks.add([{"symbol": "aaa", "side": "buy", "reason": "cheap", "at": "2026-12-01T00:00:00Z"}])  # a caller's date is ignored
    p = picks.score()["paper"]["picks"][0]
    assert (p["day"], p["price"]) == (day, price) and p["dollars"] == pytest.approx(100)


def test_pending_and_unpriced_picks_stay_on_the_board_unscored(ledger, monkeypatch):
    ledger["AAA"] = {"2026-12-18": bar(10, 10)}
    monkeypatch.setattr(db, "now_iso", lambda: "2026-12-18T20:00:00+00:00")
    picks.add([{"symbol": s, "side": "buy", "reason": "r"} for s in ("AAA", "GONE")])
    b = picks.score()["paper"]
    assert {p["symbol"]: p["status"] for p in b["picks"]} == {"AAA": "pending", "GONE": "no price"} and b["scored"] == 0


def test_api_checks_what_it_logs():
    with TestClient(app) as c:
        def log(**t):
            return c.post("/api/picks", json={"trades": [t]}, headers=H).status_code
        assert log(symbol="AAA", side="buy", reason="r") == 200
        assert log(symbol="AAA", side="buy", reason="again") == 422
        assert log(symbol="AAA", side="sell", reason="broken thesis") == 200
        assert log(symbol="BBB", side="sell", reason="r") == 422
        assert log(symbol="BBB", side="buy") == 422 and log(side="buy") == 422 and log(symbol="SPY", side="buy", reason="r") == 422
        assert log(symbol="BBB", side="buy", paper=False, quantity=1, price=1, spy_price=1, ref="x", at="2026-12-15") == 422
        assert c.get("/api/picks").json()["real"]["picks"] == []


def test_investing_agent_logs_its_pick(monkeypatch):
    monkeypatch.setattr(llm, "has_credentials", lambda: True)
    monkeypatch.setattr(llm, "research", lambda *a, **k: "## MSFT is cheap\n22 times earnings.\n**Pick: MSFT**\nTags: idea\n\n## Other\nNo pick here.")
    assert InvestingAgent().run() == 2
    assert picks.open_paper() == {"MSFT"}


def test_daily_reads_yahoo_and_never_invents_prices(monkeypatch):
    with pytest.raises(RuntimeError):
        REAL_DAILY(("SPY",), "2026-12-15")
    cols = pd.MultiIndex.from_product([["SPY", "GONE"], ["Open", "Close", "Dividends", "Stock Splits"]])
    df = pd.DataFrame([[1, 2, 0.5, 0] + [float("nan")] * 4], index=pd.to_datetime(["2026-12-15"]), columns=cols)
    monkeypatch.setattr(quotes, "_yf", lambda: type("yf", (), {"download": staticmethod(lambda *a, **k: df)}))
    assert REAL_DAILY(("SPY", "GONE"), "2026-12-15") == {"SPY": {"2026-12-15": bar(1, 2, 0.5)}}
