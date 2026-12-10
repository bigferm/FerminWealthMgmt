import os
import tempfile
from datetime import datetime

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"

from hub import config, db, vault  # noqa: E402
from hub.agents import llm, researchers  # noqa: E402

db.init()


def test_off_without_vault(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "VAULT_PATH", str(tmp_path / "missing"))
    assert vault.write_notes("Market Briefing", [("t", "b", [])]) is None


def test_appends_one_file_per_day(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "VAULT_PATH", str(tmp_path))
    monkeypatch.setattr(config, "WATCHLIST", ["NVDA", "BTC-USD"])
    when = datetime(2026, 12, 10, 9, 30)
    p = vault.write_notes("Market Briefing", [("Tape", "NVDA led; see https://x.com/NVDA. Acct 1234-5678-9012", ["macro", "big tech", "2026"])], when)
    vault.write_notes("Side-Income Scout", [("Bonus", "Body", [])], when.replace(hour=11))
    text = p.read_text(encoding="utf-8")
    assert p == tmp_path / "Research" / "Daily briefs" / "2026-12-10.md"
    assert text.startswith("---\ntags: [brief]\ndate: 2026-12-10")
    assert text.count("# Daily brief") == 1
    assert "## Market Briefing · 09:30" in text and "## Side-Income Scout · 11:30" in text
    assert "[[NVDA]] led" in text and "x.com/NVDA" in text
    assert "1234" not in text and "[redacted]" in text
    assert "#macro #big-tech" in text and "#2026" not in text
    assert not [f for f in p.parent.iterdir() if f.suffix == ".tmp"]


def test_live_agent_run_writes_to_vault(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "VAULT_PATH", str(tmp_path))
    monkeypatch.setattr(llm, "has_credentials", lambda: True)
    monkeypatch.setattr(llm, "research", lambda s, p: "## Idea\nBuy the index.\nTags: idea")
    monkeypatch.setattr(researchers, "_portfolio_context", lambda: "")
    assert researchers.AGENTS["investing"].run() == 1
    files = list((tmp_path / "Research" / "Daily briefs").glob("*.md"))
    assert len(files) == 1 and "### Idea\nBuy the index.\n#idea" in files[0].read_text(encoding="utf-8")


def test_demo_notes_stay_out_of_vault(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "VAULT_PATH", str(tmp_path))
    monkeypatch.setattr(config, "MODE", "demo")
    monkeypatch.setattr(llm, "has_credentials", lambda: False)
    assert researchers.AGENTS["hustle"].run() > 0
    assert not (tmp_path / "Research").exists()
