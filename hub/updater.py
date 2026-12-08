"""Keeps the app in step with the project's GitHub branch: check for new commits, pull, reinstall
packages if requirements changed. The desktop app restarts itself afterwards."""
import hashlib
import logging
import os
import shutil
import subprocess
import sys
import time

from . import config

log = logging.getLogger(__name__)
_cache: dict = {"t": 0, "data": None}
NO_WINDOW = 0x08000000 if os.name == "nt" else 0  # don't flash console windows on Windows


def _git_exe() -> str | None:
    found = shutil.which("git")
    if found:
        return found
    for p in (r"C:\Program Files\Git\cmd\git.exe", r"C:\Program Files (x86)\Git\cmd\git.exe"):
        if os.path.exists(p):
            return p
    return None


def git(*args: str, timeout: int = 60) -> str:
    exe = _git_exe()
    if not exe:
        raise RuntimeError("Git isn't installed, so updates can't be checked")
    r = subprocess.run([exe, *args], cwd=config.ROOT, capture_output=True, text=True, timeout=timeout,
                       creationflags=NO_WINDOW)
    if r.returncode:
        raise RuntimeError((r.stderr or r.stdout).strip().splitlines()[-1] if (r.stderr or r.stdout).strip() else "git failed")
    return r.stdout.strip()


def code_version() -> str:
    """The commit the code on disk is at (short hash), or a stamp of the web files without git."""
    try:
        return git("rev-parse", "--short", "HEAD", timeout=10)
    except Exception:
        web = config.ROOT / "web"
        return "files-" + hashlib.sha1("".join(f"{p.name}{p.stat().st_mtime_ns}" for p in sorted(web.glob("*.*"))).encode()).hexdigest()[:7]


def _req_hash() -> str:
    h = hashlib.sha1()
    for name in ("requirements.txt", "requirements-desktop.txt"):
        p = config.ROOT / name
        if p.exists():
            h.update(p.read_bytes())
    return h.hexdigest()


def status(force: bool = False) -> dict:
    if not force and _cache["data"] and time.time() - _cache["t"] < 600:
        return _cache["data"]
    try:
        if not (config.ROOT / ".git").exists():
            data = {"supported": False, "message": "Not a git checkout"}
        else:
            branch = git("rev-parse", "--abbrev-ref", "HEAD")
            git("fetch", "--quiet", "origin", branch, timeout=45)
            behind = int(git("rev-list", "--count", f"HEAD..origin/{branch}") or 0)
            changes = git("log", "--format=%s", "-n", "8", f"HEAD..origin/{branch}").splitlines() if behind else []
            data = {"supported": True, "branch": branch, "behind": behind, "changes": changes,
                    "current": git("rev-parse", "--short", "HEAD")}
    except Exception as exc:
        log.info("update check failed: %s", exc)
        data = {"supported": False, "message": str(exc)}
    _cache.update(t=time.time(), data=data)
    return data


def apply() -> dict:
    branch = git("rev-parse", "--abbrev-ref", "HEAD")
    before = _req_hash()
    # --autostash keeps any local tweaks (like a patched run.sh) instead of refusing to update
    git("pull", "--ff-only", "--autostash", "origin", branch, timeout=120)
    if _req_hash() != before:
        args = [sys.executable, "-m", "pip", "install", "-q", "-r", "requirements.txt"]
        if (config.ROOT / "requirements-desktop.txt").exists():
            args += ["-r", "requirements-desktop.txt"]
        subprocess.run(args, cwd=config.ROOT, capture_output=True, timeout=600, creationflags=NO_WINDOW)
    _cache.update(t=0, data=None)
    return {"ok": True, "current": git("rev-parse", "--short", "HEAD"), "restart": True}
