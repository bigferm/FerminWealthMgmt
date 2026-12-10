"""Write research agents' notes into an Obsidian vault as one Markdown file per day.

The hub only ever appends to Research/Daily briefs/YYYY-MM-DD.md and never reads the vault.
Off unless VAULT_PATH is set or a vault exists at ~/Documents/Fermin Vault.
"""
import logging
import os
import re
import tempfile
import threading
from datetime import datetime
from pathlib import Path

from . import config

log = logging.getLogger(__name__)
_lock = threading.Lock()
BRIEFS = Path("Research") / "Daily briefs"
DEFAULT = Path.home() / "Documents" / "Fermin Vault"

# Long digit runs look like account, routing or card numbers: never let them into the vault.
_ACCOUNTISH = re.compile(r"(?<!\d)(?:\d[ -]?){8,}\d(?!\d)")


def vault_dir() -> Path | None:
    if config.VAULT_PATH:
        p = Path(os.path.expanduser(config.VAULT_PATH))
        return p if p.is_dir() else None
    return DEFAULT if (DEFAULT / ".obsidian").is_dir() else None


def _redact(text: str) -> str:
    return _ACCOUNTISH.sub("[redacted]", text)


def _tag(t: str) -> str:
    t = re.sub(r"[^\w/-]", "", t.strip().replace(" ", "-"))
    return f"#{t}" if t and not t.isdigit() else ""


def _link_tickers(text: str, symbols: list[str]) -> str:
    for s in symbols:
        if s.isalpha() and len(s) >= 2:
            text = re.sub(rf"(?<![\w/\[$.-]){s}(?![\w/\]-])", f"[[{s}]]", text)
    return text


def _header(day: str) -> str:
    return (f"---\ntags: [brief]\ndate: {day}\n---\n# Daily brief {day}\n\n"
            "%% Written by Fermin Terminal's research agents. Don't edit; promote good items to Research notes. %%\n")


def write_notes(label: str, notes: list[tuple[str, str, list[str]]], when: datetime | None = None) -> Path | None:
    """Append one agent run to today's brief. Returns the file written, or None if the vault is off."""
    root = vault_dir()
    if root is None or not notes:
        return None
    when = when or datetime.now()
    day = when.strftime("%Y-%m-%d")
    path = root / BRIEFS / f"{day}.md"
    parts = [f"\n## {label} · {when:%H:%M}\n"]
    for title, body, tags in notes:
        body = _link_tickers(_redact(body.strip()), config.WATCHLIST)
        tag_line = " ".join(filter(None, (_tag(t) for t in tags)))
        parts.append(f"\n### {_redact(title.strip())}\n{body}\n" + (f"{tag_line}\n" if tag_line else ""))
    with _lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        old = path.read_text(encoding="utf-8") if path.exists() else _header(day)
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".brief-", suffix=".tmp")
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(old + "".join(parts))
        os.replace(tmp, path)  # atomic, so a sync never sees half a file
    return path
