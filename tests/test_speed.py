"""Startup speed: shared caches, single downloads, saved copies for a cold start."""
import os
import tempfile
import threading
import time

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_SECRETS_BACKEND"] = "file"
os.environ.setdefault("HUB_OFFLINE", "1")

import pytest  # noqa: E402

from hub import config, connectors, db, portfolio  # noqa: E402
from hub.connectors.base import Account, Connector  # noqa: E402
from hub.market import news, quotes  # noqa: E402
from hub.market.cache import ttl_cache  # noqa: E402


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    db.init()
    quotes.quotes.cache_clear()
    news.headlines.cache_clear()
    portfolio.refresh()
    yield
    quotes.quotes.cache_clear()
    news.headlines.cache_clear()
    portfolio.refresh()


def _parallel(fn, n=6):
    out = []
    ts = [threading.Thread(target=lambda: out.append(fn())) for _ in range(n)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    return out


def test_ttl_cache_single_flight_and_stale_while_revalidate():
    calls = []

    @ttl_cache(1.0, stale=5)
    def slow():
        calls.append(1)
        time.sleep(0.2)
        return len(calls)

    assert set(_parallel(slow)) == {1} and len(calls) == 1  # six callers, one fetch
    time.sleep(1.1)  # expired, but inside the stale window
    t = time.time()
    assert slow() == 1 and time.time() - t < 0.1  # old answer at once...
    time.sleep(0.4)
    assert slow() == 2 and len(calls) == 2  # ...and the new one landed in the background


def test_cache_clear_drops_a_fetch_that_started_before_it():
    @ttl_cache(60)
    def f():
        time.sleep(0.2)
        return "old"
    th = threading.Thread(target=f)
    th.start()
    time.sleep(0.05)
    f.cache_clear()
    th.join()
    assert f.peek() is None


def test_quotes_share_one_download(monkeypatch):
    downloads = []

    def fake_download(symbols):
        downloads.append(list(symbols))
        time.sleep(0.1)
        return [quotes._demo_quote(s) for s in symbols]
    monkeypatch.setattr(quotes, "_download", fake_download)
    monkeypatch.setattr(quotes, "_loaded", True)
    quotes.prefetch()
    assert len(downloads) == 1
    quotes.indices()
    quotes.quotes(tuple(config.WATCHLIST))
    quotes.screen()
    quotes.heatmap()
    assert len(downloads) == 1  # every screen read from the one prefetch
    _parallel(lambda: quotes.quotes(("ZZZZ",)))
    assert downloads[1:] == [["ZZZZ"]]  # a new symbol is fetched once, however many ask at the same time


def test_news_fetched_once_for_every_limit_and_in_parallel(monkeypatch):
    monkeypatch.setenv("HUB_OFFLINE", "0")
    calls = []

    def feed(source, url):
        calls.append(source)
        time.sleep(0.3)
        return [{"source": source, "title": f"{source} {i}", "link": "", "ts": i} for i in range(3)]
    monkeypatch.setattr(news, "_fetch_feed", feed)
    monkeypatch.setattr(news.db, "get_meta", lambda key: None)
    t = time.time()
    assert len(news.headlines(8)) == 8
    assert time.time() - t < 1.0  # seven feeds side by side, not 7 x 0.3 s
    assert len(news.headlines(120)) == 3 * len(news.FEEDS)
    assert len(calls) == len(news.FEEDS)


def test_news_deadline_keeps_one_slow_feed_from_holding_up_the_wire(monkeypatch):
    monkeypatch.setenv("HUB_OFFLINE", "0")
    monkeypatch.setattr(news, "WIRE_DEADLINE", 0.3)
    monkeypatch.setattr(news.db, "get_meta", lambda key: None)
    slow = next(iter(news.FEEDS))

    def feed(source, url):
        time.sleep(1.0 if source == slow else 0.05)
        return [{"source": source, "title": source, "link": "", "ts": 1}]
    monkeypatch.setattr(news, "_fetch_feed", feed)
    t = time.time()
    got = news.headlines(100)
    assert time.time() - t < 0.8 and slow not in {x["source"] for x in got}
    time.sleep(1.0)
    assert slow in {x["source"] for x in news.headlines(100)}  # merged in once it arrived


class SlowBank(Connector):
    name = "Slow bank"

    def __init__(self, label="Slow", delay=0.3):
        self.label, self.delay = label, delay

    def available(self):
        return True

    def accounts(self):
        time.sleep(self.delay)
        return [Account(self.label, self.label, "Checking", "checking", balance_override=100.0, source="test")]

    def transactions(self, days=30):
        time.sleep(self.delay)
        return []


def test_sources_are_asked_at_the_same_time(monkeypatch):
    monkeypatch.setattr(connectors, "active_connectors", lambda: [SlowBank("A"), SlowBank("B"), SlowBank("C")])
    t = time.time()
    accounts, _, errors = connectors.gather()
    assert time.time() - t < 0.6  # 3 sources x (balances + transactions) x 0.3 s would be 1.8 s
    assert [a.id for a in accounts] == ["A", "B", "C"] and not errors


def test_cold_start_shows_the_saved_summary_then_refreshes(monkeypatch):
    monkeypatch.setattr(config, "MODE", "live")
    monkeypatch.setattr(connectors, "active_connectors", lambda: [SlowBank("A", 0.05)])
    first = portfolio.summary()
    assert first["net_worth"] == 100 and "cached_at" not in first
    # next launch: memory is empty, the disk copy answers at once
    portfolio._summary.cache_clear()
    monkeypatch.setattr(connectors, "active_connectors", lambda: [SlowBank("A", 0.5), SlowBank("B", 0.5)])
    t = time.time()
    s = portfolio.summary()
    assert time.time() - t < 0.2 and s["net_worth"] == 100 and s["cached_at"]
    time.sleep(1.0)
    assert portfolio.summary()["net_worth"] == 200  # the fresh numbers replaced it
    portfolio.refresh()  # an account change forgets the saved copy too
    assert db.get_meta(portfolio.DISK_KEY) is None


def test_robinhood_holdings_in_a_few_calls(monkeypatch):
    import types
    from hub.connectors.robinhood import RobinhoodConnector
    calls = []
    positions = [{"instrument": f"u{i}", "quantity": "2", "average_buy_price": "50"} for i in range(15)]

    def rec(name, value):
        def f(*a, **k):
            calls.append(name)
            return value(*a) if callable(value) else value
        return f
    rh = types.SimpleNamespace(
        account=types.SimpleNamespace(get_open_stock_positions=rec("positions", positions)),
        stocks=types.SimpleNamespace(
            get_instrument_by_url=rec("instrument", lambda u: {"symbol": u.upper(), "simple_name": "Co " + u, "type": "etp" if u == "u0" else "stock"}),
            get_quotes=rec("quotes", lambda syms: [{"symbol": s, "last_trade_price": "60", "last_extended_hours_trade_price": None,
                                                     "adjusted_previous_close": "50"} for s in syms])),
        crypto=types.SimpleNamespace(get_crypto_positions=rec("crypto", []), get_crypto_quote=rec("cq", {})),
        profiles=types.SimpleNamespace(load_account_profile=rec("profile", {"portfolio_cash": "10"})),
    )
    monkeypatch.setattr(RobinhoodConnector, "_login", lambda self: rh)
    db.delete_meta("robinhood_instruments")
    acct = RobinhoodConnector().accounts()[0]
    assert len(acct.holdings) == 15 and acct.cash == 10
    h = acct.holdings[0]
    assert (h.symbol, h.name, h.price, h.cost_basis, h.day_change_pct, h.asset_class) == ("U0", "Co u0", 60, 100, 20.0, "etf")
    assert calls.count("quotes") == 1 and calls.count("instrument") == 15
    calls.clear()
    RobinhoodConnector().accounts()
    assert "instrument" not in calls and len(calls) == 4  # instruments are remembered between launches
