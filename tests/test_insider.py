import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_SECRETS_BACKEND"] = "file"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import config, insider, secrets  # noqa: E402
from hub.app import app  # noqa: E402

H = {"X-Hub": "1"}

FINVIZ_CSV = """﻿"Ticker","Owner","Relationship","Date","Transaction","Cost","#Shares","Value ($)","#Shares Total","SEC Form 4"
"NVDA","Huang Jen Hsun","CEO","Dec 03 '26","Sale","140.25","100,000","14,025,000","800,000,000","Dec 05 06:30 PM"
"AAPL","Doe Jane","Director","Dec 02 '26","Buy","210.00","1,000","210,000","5,000","Dec 04 04:10 PM"
"MSFT","Roe Rick","EVP","Dec 01 '26","Option Exercise","90.00","2,000","180,000","12,000","Dec 03 05:00 PM"
"""

OPENINSIDER_HTML = """<html><body><table class="tinytable"><thead><tr>
<th>X</th><th>Filing&nbsp;Date</th><th>Trade&nbsp;Date</th><th>Ticker</th><th>Company Name</th><th>Insider Name</th>
<th>Title</th><th>Trade&nbsp;Type</th><th>Price</th><th>Qty</th><th>Owned</th><th>&Delta;Own</th><th>Value</th></tr></thead>
<tbody><tr><td>M</td><td><a href="http://www.sec.gov/Archives/edgar/data/1/x.xml">2026-12-05 18:01:02</a></td><td>2026-12-03</td>
<td><b><a href="/AAPL">AAPL</a></b></td><td>Apple Inc</td><td>Doe Jane</td><td>Dir</td><td>P - Purchase</td><td>$210.00</td>
<td>+1,000</td><td>5,000</td><td>+25%</td><td>+$210,000</td></tr>
<tr><td></td><td>2026-12-04 16:00:00</td><td>2026-12-02</td><td>TSLA</td><td>Tesla</td><td>Smith Al</td><td>CFO</td>
<td>S - Sale+OE</td><td>$400.00</td><td>-500</td><td>1,000</td><td>-33%</td><td>-$200,000</td></tr></tbody></table></body></html>"""


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(secrets, "FILE", tmp_path / "secrets.json")
    monkeypatch.setattr(config, "MODE", "live")
    insider._cache.clear()
    yield
    insider._cache.clear()


def test_parse_finviz_csv():
    rows = insider.parse_finviz_csv(FINVIZ_CSV)
    assert [r["ticker"] for r in rows] == ["NVDA", "AAPL", "MSFT"]
    assert [r["kind"] for r in rows] == ["sell", "buy", "option"]
    assert rows[0]["value"] == 14_025_000 and rows[0]["shares"] == 100_000
    assert rows[0]["date"] == "2026-12-03" and rows[0]["filed"].endswith("-12-05")


def test_finviz_html_is_rejected():
    with pytest.raises(insider.InsiderError):
        insider.parse_finviz_csv("<!DOCTYPE html><html>login</html>")


def test_parse_openinsider():
    rows = insider.parse_openinsider(OPENINSIDER_HTML)
    assert [(r["ticker"], r["kind"]) for r in rows] == [("AAPL", "buy"), ("TSLA", "sell")]
    assert rows[0]["value"] == 210_000 and rows[1]["shares"] == 500
    assert rows[0]["filed"] == "2026-12-05" and rows[0]["link"].startswith("http://www.sec.gov/")


def test_export_input_accepts_link_or_token():
    tok, link = insider.parse_export_input("https://elite.finviz.com/export/insidertrading?tc=1&auth=abc123XYZ")
    assert tok == "abc123XYZ" and link == "https://elite.finviz.com/export/insidertrading?tc=1"
    assert insider.parse_export_input("abcdef1234567890") == ("abcdef1234567890", "")
    for bad in ("https://evil.example.com/export?auth=x", "http://elite.finviz.com/export?auth=x", "not a token!"):
        with pytest.raises(ValueError):
            insider.parse_export_input(bad)


def test_summary_flags_holdings(monkeypatch):
    monkeypatch.setattr(insider, "held_symbols", lambda: ["AAPL", "NVDA"])
    monkeypatch.setattr(config, "env", lambda n, d="": "" if n == "HUB_OFFLINE" else os.getenv(n, d))
    secrets.set("FINVIZ_AUTH", "tok12345678")
    monkeypatch.setattr(insider, "finviz_fetch", lambda: insider.parse_finviz_csv(FINVIZ_CSV))
    d = insider.feed()
    assert d["source"] == "Finviz Elite"
    assert {t["ticker"] for t in d["trades"] if t["held"]} == {"AAPL", "NVDA"}
    by = {h["ticker"]: h for h in d["holdings"]}
    assert by["AAPL"]["net"] == 210_000 and by["NVDA"]["net"] == -14_025_000


def test_finviz_failure_falls_back_to_free(monkeypatch):
    monkeypatch.setattr(insider, "held_symbols", lambda: [])
    monkeypatch.setattr(config, "env", lambda n, d="": "" if n == "HUB_OFFLINE" else os.getenv(n, d))
    secrets.set("FINVIZ_AUTH", "tok12345678")

    def boom():
        raise insider.InsiderError("Finviz refused the token")
    monkeypatch.setattr(insider, "finviz_fetch", boom)
    monkeypatch.setattr(insider, "openinsider_fetch", lambda t=(): insider.parse_openinsider(OPENINSIDER_HTML))
    d = insider.feed()
    assert d["source"].startswith("OpenInsider") and "refused" in d["note"] and len(d["trades"]) == 2


def test_connect_finviz_saves_token_and_never_returns_it(monkeypatch):
    monkeypatch.setattr(insider, "finviz_fetch", lambda: insider.parse_finviz_csv(FINVIZ_CSV))
    with TestClient(app) as c:
        r = c.post("/api/connect/finviz", headers=H,
                   json={"export": "https://elite.finviz.com/export/insidertrading?auth=SeCrEtToKeN99"})
        assert r.status_code == 200 and "3 recent insider trades" in r.json()["message"]
        assert "SeCrEtToKeN99" not in r.text
        st = c.get("/api/connect").json()
        assert st["finviz"]["state"] == "connected" and "SeCrEtToKeN99" not in c.get("/api/connect").text
        assert secrets.get("FINVIZ_AUTH") == "SeCrEtToKeN99"
        assert c.post("/api/connect/finviz", headers=H, json={"export": "https://bad.example/x?auth=1"}).status_code == 400
        assert c.delete("/api/connect/finviz", headers=H).json()["finviz"]["state"] == "idle"
        assert secrets.get("FINVIZ_AUTH") == ""


def test_insider_endpoint_offline_is_empty():
    with TestClient(app) as c:
        d = c.get("/api/insider").json()
        assert d["trades"] == [] and d["source"] == ""


def test_errors_never_echo_the_token():
    secrets.set("FINVIZ_AUTH", "tok_SECRET_123")
    assert "tok_SECRET_123" not in insider._redact("GET https://elite.finviz.com/x?auth=tok_SECRET_123 failed")
