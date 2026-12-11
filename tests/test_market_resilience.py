import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "mr.db"))
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_MODE"] = "demo"
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_SECRETS_BACKEND"] = "file"

import threading  # noqa: E402
import time  # noqa: E402

import pandas as pd  # noqa: E402
import pytest  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import config  # noqa: E402
from hub.market import cache, news, quotes, status_api  # noqa: E402
from hub.market.resilience import CircuitBreaker, call_with_timeout, run_parallel  # noqa: E402


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def frame(symbols):
    idx = pd.date_range("2026-12-01", periods=3)
    cols = {}
    for n, s in enumerate(symbols):
        cols[(s, "Close")] = [100.0 + n, 101.0 + n, 102.0 + n]
        cols[(s, "Volume")] = [1000, 2000, 3000]
    return pd.DataFrame(cols, index=idx, columns=pd.MultiIndex.from_tuples(list(cols)))


class FakeYF:
    """Stand-in for yfinance. `mode`: ok | fail | empty; `delay` per call; `slow` = symbols whose chunk sleeps."""

    def __init__(self, mode="ok", delay=0.0, slow=()):
        self.mode, self.delay, self.slow, self.calls = mode, delay, set(slow), 0

    def download(self, symbols, **kw):
        self.calls += 1
        if self.delay:
            time.sleep(self.delay)
        if self.slow & set(symbols):
            time.sleep(0.3)
        if self.mode == "fail":
            raise ConnectionError("blocked")
        if self.mode == "empty":
            return pd.DataFrame()
        return frame(symbols)

    def Ticker(self, sym):  # noqa: N802
        fake = self

        class T:
            def history(self, **kw):
                fake.calls += 1
                if fake.delay:
                    time.sleep(fake.delay)
                if fake.mode == "fail":
                    raise ConnectionError("blocked")
                if fake.mode == "empty":
                    return pd.DataFrame()
                return pd.DataFrame({"Close": [1.0, 2.0], "Volume": [10, 20]},
                                    index=pd.date_range("2026-12-01", periods=2))
        return T()


@pytest.fixture
def yf(monkeypatch):
    fake = FakeYF()
    clock = Clock()
    monkeypatch.setattr(quotes, "_yf", lambda: fake)
    monkeypatch.setattr(quotes, "yahoo", CircuitBreaker("yahoo", 3, 60, 600, clock))
    monkeypatch.setattr(config, "YF_BUDGET", 0.1)
    monkeypatch.setattr(config, "YF_TIMEOUT", 0.1)
    monkeypatch.setattr(quotes, "_last_good", {})
    for c in (quotes.quotes, quotes.history, quotes.screener_rows):
        c.cache_clear()
    fake.clock = clock
    yield fake
    for c in (quotes.quotes, quotes.history, quotes.screener_rows):
        c.cache_clear()
    cache.wait_refreshes()


# ---- breaker ----
def test_breaker_open_half_open_close_and_backoff():
    clk = Clock()
    b = CircuitBreaker("t", threshold=2, cooldown=10, cooldown_max=25, clock=clk)
    assert b.allow() and b.state == "closed"
    b.record_failure("x")
    assert b.allow()
    b.record_failure("x")
    assert b.state == "open" and not b.allow()
    clk.t += 9
    assert not b.allow()
    clk.t += 1
    assert b.state == "half_open"
    assert b.allow() and not b.allow()          # exactly one probe
    b.record_failure("still down")               # probe fails: reopen, cooldown doubles
    assert b.state == "open" and b.snapshot()["cooldown_s"] == 20
    clk.t += 20
    assert b.allow()
    b.record_failure("down")
    assert b.snapshot()["cooldown_s"] == 25      # capped
    clk.t += 25
    assert b.allow()
    b.record_success()
    snap = b.snapshot()
    assert snap["state"] == "closed" and snap["consecutive_failures"] == 0 and snap["cooldown_s"] == 10


def test_breaker_release_allows_next_probe():
    clk = Clock()
    b = CircuitBreaker("t", 1, 5, 5, clk)
    b.record_failure()
    clk.t += 5
    assert b.allow() and not b.allow()
    b.release()
    assert b.allow()


def test_breaker_thread_safe_single_probe():
    clk = Clock()
    b = CircuitBreaker("t", 1, 5, 5, clk)
    b.record_failure()
    clk.t += 5
    allowed = []
    ts = [threading.Thread(target=lambda: allowed.append(b.allow())) for _ in range(20)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert allowed.count(True) == 1


def test_call_with_timeout_and_parallel():
    t0 = time.monotonic()
    with pytest.raises(TimeoutError):
        call_with_timeout(lambda: time.sleep(0.3), 0.05)
    assert time.monotonic() - t0 < 0.25
    res, err, late = run_parallel({"a": lambda: 1, "b": lambda: 1 / 0, "c": lambda: time.sleep(0.3)}, 0.05)
    assert res == {"a": 1} and "b" in err and late == {"c"}


# ---- quotes ----
def test_quotes_live_batch_single_download(yf):
    rows = quotes.quotes(("AAPL", "MSFT"))
    assert [r["source"] for r in rows] == ["yfinance"] * 2
    assert rows[0]["price"] == 102.0 and rows[0]["change"] == 1.0 and yf.calls == 1
    assert quotes.yahoo.state == "closed"


def test_breaker_opens_then_fails_fast_to_demo_and_recovers(yf):
    yf.mode = "fail"
    for _ in range(3):
        quotes.quotes.cache_clear()
        rows = quotes.quotes(("AAPL", "MSFT"))
        assert {r["source"] for r in rows} == {"demo"}
    assert quotes.yahoo.state == "open" and yf.calls == 3
    quotes.quotes.cache_clear()
    t0 = time.monotonic()
    quotes.quotes(("AAPL", "MSFT"))
    assert yf.calls == 3 and time.monotonic() - t0 < 0.05   # no upstream call while open
    assert quotes.history("AAPL")                             # demo history, no call either
    assert yf.calls == 3
    yf.clock.t += 61                                          # half-open probe
    yf.mode = "ok"
    quotes.quotes.cache_clear()
    rows = quotes.quotes(("AAPL", "MSFT"))
    assert rows[0]["source"] == "yfinance" and quotes.yahoo.state == "closed"


def test_budget_enforced_partial_results_flagged(yf, monkeypatch):
    yf.slow = {quotes.UNIVERSE[-1]}                # second chunk of 25 hangs 0.3s
    t0 = time.monotonic()
    rows = quotes.quotes(tuple(quotes.UNIVERSE))
    assert time.monotonic() - t0 < 0.25            # returned at the 0.1s budget, not 0.3s
    live = [r for r in rows if r["source"] == "yfinance"]
    demo = [r for r in rows if r["source"] == "demo"]
    assert len(live) == 25 and len(demo) == 25
    assert quotes.yahoo.state == "closed"           # partial success counts as success


def test_timeout_uses_last_good_marked_stale_then_demo(yf):
    quotes.quotes(("AAPL", "MSFT"))                 # primes last-good
    yf.delay = 0.3
    quotes.quotes.cache_clear()
    rows = quotes.quotes(("AAPL", "ZZZ"))
    assert rows[0]["source"] == "yfinance" and rows[0]["stale"] is True and rows[0]["price"] == 102.0
    assert rows[1]["source"] == "demo" and "stale" not in rows[1]
    assert quotes.yahoo.snapshot()["consecutive_failures"] == 1


def test_single_empty_symbol_is_not_an_outage(yf):
    yf.mode = "empty"
    for _ in range(5):
        quotes.quotes.cache_clear()
        assert quotes.quotes(("NOPE",))[0]["source"] == "demo"
    assert quotes.yahoo.state == "closed"


def test_history_timeout_trips_breaker_and_falls_back(yf):
    yf.delay = 0.3
    for s in ("A", "B", "C"):
        t0 = time.monotonic()
        rows = quotes.history(s, "1mo")
        assert len(rows) == 22 and time.monotonic() - t0 < 0.25
    assert quotes.yahoo.state == "open"
    yf.delay, yf.mode = 0, "ok"
    yf.clock.t += 61
    rows = quotes.history("D", "1mo")
    assert len(rows) == 2 and quotes.yahoo.state == "closed"


def test_screener_and_heatmap_use_batches_and_flag_sources(yf):
    hm = quotes.heatmap()
    assert yf.calls == 2                              # 50 symbols -> 2 batched downloads, not 50
    assert all(t["source"] == "yfinance" for g in hm for t in g["tickers"])
    assert quotes.screen(sector="Energy")


def test_indices_do_not_mutate_cache(yf):
    first = quotes.indices()
    assert first[0]["name"] == "S&P 500"
    assert quotes.quotes(tuple(s for s, _ in quotes.INDICES))[0]["name"] == "^GSPC"


# ---- stale-while-revalidate ----
def test_swr_serves_stale_instantly_and_refreshes_in_background():
    calls = {"n": 0}
    gate = threading.Event()

    @cache.ttl_cache(0.05, max_stale=100)
    def f(x):
        calls["n"] += 1
        if calls["n"] > 1:
            gate.wait(1)
        return {"v": calls["n"]}

    assert f(1) == {"v": 1}
    time.sleep(0.08)
    t0 = time.monotonic()
    got = f(1)                                         # refresh blocked on gate; must not wait
    assert time.monotonic() - t0 < 0.1
    assert got == {"v": 1, "stale": True}
    assert f(1) == {"v": 1, "stale": True} and calls["n"] == 2   # only one refresh in flight
    gate.set()
    cache.wait_refreshes()
    assert f(1) == {"v": 2}


def test_swr_list_rows_flagged_and_failed_refresh_keeps_good_value():
    state = {"ok": True}

    @cache.ttl_cache(0.05, good=lambda r: r[0]["ok"], fail_ttl=0.05, max_stale=100)
    def f():
        return [{"ok": state["ok"], "n": 1 if state["ok"] else 0}]

    assert f()[0]["n"] == 1
    state["ok"] = False
    time.sleep(0.08)
    assert f()[0]["stale"] is True
    cache.wait_refreshes()
    assert f()[0]["n"] == 1                            # fallback did not replace the good value


def test_swr_cold_call_blocks_and_max_stale_expires():
    @cache.ttl_cache(0.02, max_stale=0.02)
    def f():
        return [{"t": time.time()}]

    first = f()
    time.sleep(0.1)                                    # past seconds + max_stale: recompute inline
    second = f()
    assert second[0]["t"] > first[0]["t"] and "stale" not in second[0]


def test_failed_results_cached_only_briefly():
    n = {"c": 0}

    @cache.ttl_cache(60, good=lambda v: False, fail_ttl=0.05)
    def f():
        n["c"] += 1
        return n["c"]

    f(), f()
    assert n["c"] == 1
    time.sleep(0.08)
    f()
    assert n["c"] == 2


# ---- status ----
def _client():
    app = FastAPI()
    app.include_router(status_api.router)
    return TestClient(app)


def test_status_endpoint_states(yf):
    c = _client()
    body = c.get("/api/market/status").json()
    assert body["status"] == "live" and body["badge"] == "" and body["breaker"]["state"] == "closed"
    yf.mode = "fail"
    for _ in range(3):
        quotes.quotes.cache_clear()
        quotes.quotes(("AAPL", "MSFT"))
    body = c.get("/api/market/status").json()
    assert body["status"] == "demo" and body["badge"] == "DEMO DATA" and body["breaker"]["state"] == "open"
    assert body["breaker"]["retry_in_s"] > 0 and body["last_failure_ts"]


def test_status_degraded_when_open_but_recent_success(yf):
    quotes.quotes(("AAPL", "MSFT"))
    yf.mode = "fail"
    for _ in range(3):
        quotes.quotes.cache_clear()
        quotes.quotes(("AAPL", "MSFT"))
    body = _client().get("/api/market/status").json()
    assert body["status"] == "degraded" and body["badge"] == "DELAYED DATA"


def test_status_demo_when_offline():
    body = _client().get("/api/market/status").json()   # HUB_OFFLINE=1
    assert body["status"] == "demo" and body["offline"] is True


# ---- news ----
def test_news_slow_and_broken_feeds_do_not_block(monkeypatch):
    monkeypatch.setenv("HUB_OFFLINE", "0")
    monkeypatch.setattr(config, "NEWS_TIMEOUT", 0.1)
    monkeypatch.setattr(news, "FEEDS", {"Good": "g", "Slow": "s", "Bad": "b"})

    def fake(source, url, timeout):
        if source == "Slow":
            time.sleep(0.3)
        if source == "Bad":
            raise OSError("dns")
        return [{"source": source, "title": "hi", "link": "http://x", "ts": 5}]

    monkeypatch.setattr(news, "_fetch_feed", fake)
    news.headlines.cache_clear()
    t0 = time.monotonic()
    items = news.headlines()
    assert time.monotonic() - t0 < 1.5
    assert [i["source"] for i in items] == ["Good"] and not items[0].get("demo")
    assert news.feed_status["Bad"]["ok"] is False and news.feed_status["Slow"]["error"] == "timeout"
    news.headlines.cache_clear()


def test_news_all_feeds_down_falls_back_to_demo(monkeypatch):
    monkeypatch.setenv("HUB_OFFLINE", "0")
    monkeypatch.setattr(news, "FEEDS", {"A": "a"})
    monkeypatch.setattr(news, "_fetch_feed", lambda *a: (_ for _ in ()).throw(OSError("x")))
    news.headlines.cache_clear()
    items = news.headlines(3)
    assert len(items) == 3 and all(i["demo"] for i in items)
    news.headlines.cache_clear()
