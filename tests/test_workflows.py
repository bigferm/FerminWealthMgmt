import os
import tempfile

os.environ.setdefault("HUB_DB_PATH", os.path.join(tempfile.mkdtemp(), "test.db"))
os.environ["HUB_SCHEDULER"] = "0"
os.environ["HUB_OFFLINE"] = "1"
os.environ["HUB_SECRETS_BACKEND"] = "file"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hub import db, workflows  # noqa: E402
from hub.agents import llm  # noqa: E402
from hub.app import app  # noqa: E402


def test_every_playbook_loads_without_front_matter():
    for key in workflows.WORKFLOWS:
        sp = workflows.system_prompt(key)
        assert "# Playbook" in sp and "\nname:" not in sp and "never ask" in sp


def test_subjects_are_checked():
    assert workflows.clean_subject("dcf", " $nvda ") == "NVDA"
    assert workflows.clean_subject("review", "ignored") is None
    assert workflows.clean_subject("sector", "  semis   and  memory ") == "semis and memory"
    for bad in ("", "not a ticker", "1ABC"):
        with pytest.raises(ValueError):
            workflows.clean_subject("thesis", bad)


def test_api_refuses_without_sign_in(monkeypatch):
    monkeypatch.setattr(llm, "has_credentials", lambda: False)
    with TestClient(app) as c:
        assert all(w["status"] == "needs setup" for w in c.get("/api/workflows").json())
        assert c.post("/api/workflows/dcf/run", json={"subject": "??"}, headers={"X-Hub": "1"}).status_code == 400
        assert c.post("/api/workflows/dcf/run", json={"subject": "AAPL"}, headers={"X-Hub": "1"}).status_code == 409
        assert c.post("/api/workflows/nope/run", json={}, headers={"X-Hub": "1"}).status_code == 404


def test_run_files_one_report(monkeypatch):
    seen = {}

    def fake(system, prompt, max_searches=8):
        seen["system"], seen["prompt"] = system, prompt
        return "NVDA looks fully priced.\n\n## Value\n| Case | Value |\n|---|---|\n| Base | $120 |\n\n## Next step\nWait."
    monkeypatch.setattr(llm, "research", fake)
    note = workflows.run("dcf", "NVDA")
    n = next(x for x in db.notes(workflows.AGENT) if x["id"] == note)
    assert n["title"] == "DCF valuation: NVDA" and "NVDA" in n["tags"] and "| Base |" in n["body"]
    assert "Value NVDA with a DCF" in seen["prompt"] and "Terminal Value" in seen["system"]
    assert next(w for w in workflows.status() if w["key"] == "dcf")["message"] == "NVDA"
