import subprocess

from hub import config, updater


def run(cwd, *args):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True)


def test_update_check_and_pull(tmp_path, monkeypatch):
    remote, a, b = tmp_path / "remote.git", tmp_path / "a", tmp_path / "b"
    run(tmp_path, "init", "-q", "--bare", str(remote))
    run(tmp_path, "clone", "-q", str(remote), str(a))
    for repo in (a,):
        run(repo, "config", "user.email", "t@t"); run(repo, "config", "user.name", "t")
    (a / "requirements.txt").write_text("x\n")
    (a / "run.sh").write_text("one\n")
    run(a, "add", "."); run(a, "commit", "-qm", "first"); run(a, "branch", "-M", "app"); run(a, "push", "-q", "origin", "app")
    run(tmp_path, "clone", "-q", "-b", "app", str(remote), str(b))
    run(b, "config", "user.email", "t@t"); run(b, "config", "user.name", "t")
    (b / "local.txt").write_text("untracked is fine\n")
    (b / "run.sh").write_text("one\nlocal tweak\n")  # a local edit, like a patched run.sh

    (a / "new.txt").write_text("new\n")
    run(a, "add", "."); run(a, "commit", "-qm", "Add new feature"); run(a, "push", "-q", "origin", "app")

    monkeypatch.setattr(config, "ROOT", b)
    st = updater.status(force=True)
    assert st["supported"] and st["behind"] == 1 and st["changes"] == ["Add new feature"]
    res = updater.apply()
    assert res["ok"] and (b / "new.txt").exists()
    assert "local tweak" in (b / "run.sh").read_text()  # kept through --autostash
    assert updater.status(force=True)["behind"] == 0


def test_not_a_checkout(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "ROOT", tmp_path)
    assert updater.status(force=True)["supported"] is False


def test_version_endpoint_and_stamped_assets():
    from fastapi.testclient import TestClient
    from hub.app import app
    c = TestClient(app)
    v = c.get("/api/version").json()
    assert v["running"] and v["stale"] is False
    r = c.get("/")
    assert "app.js?v=" in r.text and "ferminal.css?v=" in r.text and r.headers["cache-control"] == "no-store"
    assert c.get("/static/app.js").headers["cache-control"] == "no-cache"
    assert c.post("/api/shutdown").status_code == 403  # needs the X-Hub header like every write
