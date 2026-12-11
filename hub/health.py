"""Data freshness and sync health per account and connector.

`gather()` (hub/connectors/__init__.py) calls `record()` once per connector run. `report()` turns those
records into ok / stale / error badges with a plain-English message and a fix hint. Table
`connector_health` is created lazily.
"""
import json
import logging
import re
import time
from datetime import datetime, timezone

from . import config, disclaimers
from .lazydb import conn

log = logging.getLogger(__name__)

STALE_AFTER_HOURS = 24
SCHWAB_REAUTH_DAYS = 7
SCHWAB_WARN_DAYS = 2
_DDL = """CREATE TABLE IF NOT EXISTS connector_health (
    name TEXT PRIMARY KEY, last_attempt TEXT NOT NULL, last_success TEXT, last_error TEXT NOT NULL DEFAULT ''
)"""
SOURCE_TO_CONNECTOR = {"demo": "Demo data", "robinhood": "Robinhood", "schwab": "Schwab",
                       "plaid": "Banks (Plaid)", "csv": "CSV imports"}
FIX_HINTS = {
    "Robinhood": "Reconnect Robinhood under Connect accounts (a new login or 2FA approval may be needed).",
    "Schwab": "Repeat the Schwab login under Connect accounts; Schwab requires it every 7 days.",
    "Banks (Plaid)": "Re-link the bank in Plaid Link under Connect accounts, or check your Plaid keys.",
    "CSV imports": "Upload a fresh CSV export under Connect accounts.",
    "Demo data": "Sample data never goes stale.",
}
_RANK = {"ok": 0, "stale": 1, "error": 2}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        d = datetime.fromisoformat(s)
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


_SECRET = re.compile(r"(?i)(?:((?:secret|token|password|passwd|api[_-]?key|authorization|client[_-]?secret|access[_-]?token)"
                     r"[\"']?\s*[:=]\s*[\"']?(?:bearer\s+)?)|(\bbearer\s+))([A-Za-z0-9._~+/=-]{6,})")


def scrub(text: str) -> str:
    """Error text is shown in the UI and alerts: never let a credential ride along in it."""
    return _SECRET.sub(lambda m: (m.group(1) or m.group(2)) + "[hidden]", str(text))


def record(name: str, ok: bool, error: str = "") -> None:
    """Called at gather time. Never raises: health tracking must not break data collection."""
    try:
        now = _now().isoformat(timespec="seconds")
        with conn(_DDL) as c:
            c.execute(
                "INSERT INTO connector_health (name, last_attempt, last_success, last_error) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(name) DO UPDATE SET last_attempt = excluded.last_attempt, "
                "last_success = COALESCE(excluded.last_success, connector_health.last_success), "
                "last_error = excluded.last_error",
                (name, now, now if ok else None, "" if ok else scrub(error)[:500]))
    except Exception as exc:  # pragma: no cover - defensive
        log.warning("health record failed: %s", exc)


def _records() -> dict[str, dict]:
    with conn(_DDL) as c:
        return {r["name"]: dict(r) for r in c.execute("SELECT * FROM connector_health")}


def schwab_days_remaining(now: datetime | None = None) -> float | None:
    """Days until Schwab's 7-day refresh token expires; None if no token. Uses the token's own
    creation timestamp when schwab-py wrote one, else the token file's modified time."""
    from .connectors.schwab import SchwabConnector
    try:
        path = SchwabConnector()._token_path()
        if not path.exists():
            return None
        created = None
        try:
            created = json.loads(path.read_text()).get("creation_timestamp")
        except (ValueError, OSError, AttributeError):
            pass
        created = float(created) if created else path.stat().st_mtime
        age_days = ((now.timestamp() if now else time.time()) - created) / 86400
        return round(SCHWAB_REAUTH_DAYS - age_days, 2)
    except Exception:
        return None


def _connector_status(name: str, rec: dict | None, now: datetime) -> dict:
    hint = FIX_HINTS.get(name, "Reconnect the account under Connect accounts.")
    out = {"connector": name, "status": "ok", "last_success": None, "last_attempt": None, "age_hours": None,
           "message": "Synced", "fix_hint": "", "reauth": None}
    if not rec:
        out.update(status="stale", message="No sync has been recorded yet.", fix_hint="Press refresh to sync now.")
    else:
        ok_at, tried = _parse(rec["last_success"]), _parse(rec["last_attempt"])
        out["last_success"], out["last_attempt"] = rec["last_success"], rec["last_attempt"]
        if ok_at:
            out["age_hours"] = round((now - ok_at).total_seconds() / 3600, 1)
        if rec["last_error"] and tried and (not ok_at or tried >= ok_at):
            out.update(status="error", message=f"Last sync failed: {rec['last_error']}", fix_hint=hint)
        elif not ok_at or out["age_hours"] > STALE_AFTER_HOURS:
            when = f"{out['age_hours']:.0f} hours ago" if ok_at else "never"
            out.update(status="stale", message=f"Last successful sync {when}.", fix_hint="Press refresh to sync now.")
        else:
            out["message"] = f"Synced {out['age_hours']:.0f} hours ago." if out["age_hours"] >= 1 else "Synced within the last hour."
    if name == "Schwab":
        left = schwab_days_remaining(now)
        if left is not None:
            out["reauth"] = {"days_remaining": left, "cycle_days": SCHWAB_REAUTH_DAYS}
            if left <= 0:
                out.update(status="error", message="Schwab login has expired.", fix_hint=hint)
            elif left <= SCHWAB_WARN_DAYS and _RANK[out["status"]] < _RANK["stale"]:
                out.update(status="stale", message=f"Schwab login expires in {left:.1f} days.", fix_hint=hint)
    return out


def report(summary: dict | None = None, now: datetime | None = None) -> dict:
    """Per-connector and per-account sync health. `summary` defaults to portfolio.summary()."""
    from . import connectors, portfolio
    now = now or _now()
    summary = summary if summary is not None else portfolio.summary()
    recs = _records()
    active = [c.name for c in connectors.active_connectors()]
    by_conn = {n: _connector_status(n, recs.get(n), now) for n in active}
    accounts = []
    for a in summary.get("accounts", []):
        src = a.get("source", "")
        cname = SOURCE_TO_CONNECTOR.get(src)
        if src == "manual" or a.get("type") == "manual":
            st = {"connector": None, "status": "ok", "last_success": None, "age_hours": None,
                  "message": "Manual entry, update the value when it changes.", "fix_hint": "", "reauth": None}
        else:
            st = by_conn.get(cname) or _connector_status(cname or src or "unknown", recs.get(cname or ""), now)
        accounts.append({"account_id": a["id"], "institution": a["institution"], "name": a["name"], "source": src, **st})
    return {"as_of": now.isoformat(timespec="seconds"), "stale_after_hours": STALE_AFTER_HOURS,
            "connectors": list(by_conn.values()), "accounts": accounts}


def overall(summary: dict | None = None, now: datetime | None = None) -> dict:
    r = report(summary, now)
    rows = [*r["connectors"], *r["accounts"]]
    worst = max((x["status"] for x in rows), key=_RANK.get, default="ok")
    counts = {k: sum(1 for x in rows if x["status"] == k) for k in _RANK}
    bad = [x for x in r["connectors"] if x["status"] != "ok"]
    msg = {"ok": "All connected accounts are up to date.",
           "stale": f"{len(bad) or counts['stale']} source(s) need a refresh.",
           "error": f"{sum(1 for x in r['connectors'] if x['status'] == 'error') or counts['error']} source(s) failed to sync."}[worst]
    return {"status": worst, "message": msg, "counts": counts, "as_of": r["as_of"],
            "issues": [{"connector": x["connector"], "status": x["status"], "message": x["message"], "fix_hint": x["fix_hint"]}
                       for x in bad], "demo": config.MODE == "demo", **disclaimers.block()}
