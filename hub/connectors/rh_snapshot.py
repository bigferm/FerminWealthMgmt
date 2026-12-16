"""Robinhood through Claude's Robinhood connector (the official, read-only Robinhood MCP).

Ferminal can't talk to that connector itself, so balances arrive as a snapshot in
data/robinhood_snapshot.json, written two ways:
  * POST /api/robinhood/snapshot, by a Claude session that has the connector, or
  * sync(): Ferminal runs Claude Code on this PC (`claude -p`), which may only use the
    connector's read tools, and saves what it returns. Runs on a timer while the app is open.
Every account is shown, with the time it was taken. Nothing here can trade.
"""
import json
import logging
import os
import re
import shutil
import subprocess
import threading
from datetime import datetime, timezone
from pathlib import Path

from .. import config
from .base import Account, Connector, Holding

log = logging.getLogger(__name__)
FILE = config.DATA_DIR / "robinhood_snapshot.json"
NO_WINDOW = 0x08000000 if os.name == "nt" else 0
_SERVER = config.env("RH_MCP_SERVER", "claude_ai_Robinhood_MCP")  # how Claude Code names the connector
READ_TOOLS = ["get_accounts", "get_portfolio", "get_equity_positions", "get_crypto_positions",
              "get_equity_quotes", "get_crypto_quotes"]
PROMPT = """Use the Robinhood tools (read only) to report every Robinhood brokerage account.
For each account from get_accounts: get_portfolio for cash and total value, get_equity_positions,
and get_crypto_positions (pass rhs_account_number). Price every position with get_equity_quotes /
get_crypto_quotes (pair SYMBOL-USD, mark_price). Skip accounts whose total value is 0.
Reply with ONLY this JSON, no prose:
{"accounts":[{"number":"<account_number>","name":"<nickname, or Individual>","default":<is_default>,
"type":"<margin|cash|limited_margin>","cash":<cash>,"total":<total_value>,
"holdings":[{"symbol":"VOO","name":"VOO","quantity":0.39,"price":640.66,"cost_basis":<quantity*average_buy_price, crypto: sum of direct_cost_basis>,
"day_change_pct":<vs previous close>,"asset_class":"equity|etf|crypto"}]}]}"""


def load() -> dict | None:
    try:
        return json.loads(FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def save(accounts: list[dict]) -> dict:
    """Validate and store a snapshot. Raises ValueError on anything malformed."""
    if not isinstance(accounts, list):
        raise ValueError("accounts must be a list")
    clean = []
    for a in accounts:
        holdings = [{"symbol": str(h["symbol"])[:20], "name": str(h.get("name") or h["symbol"])[:80],
                     "quantity": float(h["quantity"]), "price": float(h["price"]),
                     "cost_basis": float(h.get("cost_basis") or 0), "day_change_pct": float(h.get("day_change_pct") or 0),
                     "asset_class": str(h.get("asset_class") or "equity")} for h in a.get("holdings") or []]
        clean.append({"number": str(a["number"])[-12:], "name": str(a.get("name") or "Individual")[:40],
                      "default": bool(a.get("default")), "type": str(a.get("type") or "brokerage")[:20],
                      "cash": float(a.get("cash") or 0), "holdings": holdings})
    snap = {"as_of": datetime.now(timezone.utc).isoformat(timespec="seconds"), "accounts": clean}
    FILE.write_text(json.dumps(snap, indent=1), encoding="utf-8")
    return snap


def _claude_exe() -> str | None:
    found = shutil.which("claude")
    if found:
        return found
    p = Path.home() / ".local" / "bin" / ("claude.exe" if os.name == "nt" else "claude")
    return str(p) if p.exists() else None


_state = {"running": False, "error": "", "last": ""}
_lock = threading.Lock()


def sync_status() -> dict:
    snap = load() or {}
    return {**_state, "as_of": snap.get("as_of"), "accounts": len(snap.get("accounts", [])),
            "can_sync": bool(_claude_exe())}


def sync() -> dict:
    """Ask Claude Code on this PC for fresh balances through the Robinhood connector (read tools only)."""
    exe = _claude_exe()
    if not exe:
        raise RuntimeError("Claude Code isn't installed on this PC, so Ferminal can't reach the Robinhood connector")
    with _lock:
        if _state["running"]:
            return sync_status()
        _state["running"] = True
    try:
        tools = ",".join(f"mcp__{_SERVER}__{t}" for t in READ_TOOLS)
        r = subprocess.run([exe, "-p", PROMPT, "--output-format", "json", "--allowedTools", tools],
                           cwd=config.DATA_DIR, capture_output=True, text=True, encoding="utf-8",
                           timeout=600, creationflags=NO_WINDOW)
        out = json.loads(r.stdout or "{}")
        text = out.get("result") or ""
        if r.returncode or out.get("is_error"):
            raise RuntimeError(text or (r.stderr or "Claude Code failed").strip()[-300:])
        m = re.search(r"\{.*\}", text, re.S)
        if not m:
            raise RuntimeError("Claude didn't return balances: " + text[:200])
        save(json.loads(m.group(0))["accounts"])
        _state.update(error="", last=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    except Exception as exc:
        log.warning("robinhood sync failed: %s", exc)
        _state["error"] = str(exc)[:300]
    finally:
        _state["running"] = False
    return sync_status()


class RobinhoodSnapshotConnector(Connector):
    name = "Robinhood (Claude)"

    def available(self) -> bool:
        return FILE.exists()

    def accounts(self) -> list[Account]:
        from .robinhood import RobinhoodConnector
        snap = load() or {}
        skip_default = RobinhoodConnector().available()  # the direct login already shows the main account
        out = []
        for a in snap.get("accounts", []):
            if skip_default and a.get("default"):
                continue
            hs = [Holding(h["symbol"], h["name"], h["quantity"], h["price"], h["cost_basis"],
                          h["day_change_pct"], h["asset_class"]) for h in a["holdings"]]
            out.append(Account(f"rh-{a['number'][-4:]}", "Robinhood", a["name"], "brokerage", a["cash"], hs,
                               source="robinhood-mcp"))
        return out
