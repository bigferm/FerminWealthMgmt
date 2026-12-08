"""Where account credentials live: your OS credential vault (Windows Credential Manager,
macOS Keychain) when available, otherwise data/secrets.json readable only by you.
Values from .env still work and act as defaults. Nothing here is ever sent to the browser."""
import json
import logging
import os
import threading

from . import config

log = logging.getLogger(__name__)
SERVICE = "fermin-wealth-hub"
FILE = config.DATA_DIR / "secrets.json"
_lock = threading.Lock()


_kr_checked, _kr = False, None


def _keyring():
    """The keyring module if this machine has a real credential vault, else None (checked once)."""
    global _kr_checked, _kr
    if not _kr_checked:
        _kr_checked = True
        if config.env("HUB_SECRETS_BACKEND", "auto") != "file":
            try:
                import keyring
                keyring.get_password(SERVICE, "__probe__")  # raises NoKeyringError without a backend
                _kr = keyring
            except Exception:
                _kr = None
    return _kr


def _index() -> dict:
    try:
        return json.loads(FILE.read_text())
    except Exception:
        return {}


def _write_index(data: dict) -> None:
    FILE.write_text(json.dumps(data, indent=1))
    try:
        os.chmod(FILE, 0o600)
    except OSError:
        pass


def get(name: str) -> str:
    kr = _keyring()
    if kr:
        try:
            v = kr.get_password(SERVICE, name)
            if v:
                return v
        except Exception:
            pass
    v = _index().get(name)
    if v and v != "__keyring__":
        return v
    return config.env(name)


def set(name: str, value: str) -> None:  # noqa: A001 - mirrors keyring's API
    with _lock:
        idx = _index()
        kr = _keyring()
        if kr:
            try:
                kr.set_password(SERVICE, name, value)
                idx[name] = "__keyring__"  # remember the name so delete/list work
                _write_index(idx)
                return
            except Exception as exc:
                log.warning("keyring unavailable (%s), using data/secrets.json", exc)
        idx[name] = value
        _write_index(idx)


def delete(*names: str) -> None:
    with _lock:
        idx = _index()
        kr = _keyring()
        for n in names:
            idx.pop(n, None)
            if kr:
                try:
                    kr.delete_password(SERVICE, n)
                except Exception:
                    pass
        _write_index(idx)


def backend() -> str:
    return "OS credential vault" if _keyring() else "data/secrets.json"
