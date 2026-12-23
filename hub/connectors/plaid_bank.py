"""Banks, credit cards and most other institutions via Plaid's REST API.

Connect from the hub's Connections screen: enter your Plaid keys once, then click
"Link a bank" to open Plaid Link. Balances and 30 days of transactions are pulled read-only.
"""
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import httpx

from .. import secrets
from .base import Account, Connector, Transaction

TYPE_MAP = {"depository": "checking", "credit": "credit", "investment": "brokerage", "loan": "loan"}
HOSTS = {"sandbox": "https://sandbox.plaid.com", "production": "https://production.plaid.com"}


class PlaidError(RuntimeError):
    """A Plaid API error that keeps Plaid's error_code (e.g. ITEM_LOGIN_REQUIRED) for callers to act on."""

    def __init__(self, message: str, code: str = ""):
        super().__init__(message)
        self.code = code


def call(path: str, body: dict, timeout: float = 30) -> dict:
    env = secrets.get("PLAID_ENV") or "sandbox"
    payload = {"client_id": secrets.get("PLAID_CLIENT_ID"), "secret": secrets.get("PLAID_SECRET"), **body}
    r = httpx.post(HOSTS.get(env, HOSTS["sandbox"]) + path, json=payload, timeout=timeout)
    data = r.json()
    if r.status_code != 200:
        code = data.get("error_code") or ""
        raise PlaidError(data.get("error_message") or code or f"Plaid error {r.status_code}", code)
    return data


def items() -> list[dict]:
    """Linked items: [{"token": ..., "institution": ...}]. Old comma-separated tokens still work."""
    raw = secrets.get("PLAID_ITEMS")
    if raw:
        try:
            return json.loads(raw)
        except ValueError:
            pass
    return [{"token": t.strip(), "institution": "Bank"} for t in secrets.get("PLAID_ACCESS_TOKENS").split(",") if t.strip()]


def save_items(lst: list[dict]) -> None:
    secrets.set("PLAID_ITEMS", json.dumps(lst))


def _balances(token: str) -> dict:
    """Live balances, or Plaid's last cached ones when the bank is slow or not answering.

    /accounts/balance/get asks the bank in real time and can stall well past 15 seconds
    (Plaid's sandbox often does); /accounts/get returns the balances Plaid already holds."""
    try:
        return call("/accounts/balance/get", {"access_token": token}, timeout=15)
    except PlaidError as exc:
        if exc.code == "ITEM_LOGIN_REQUIRED":  # cached balances need the same login, so a second call only wastes time
            raise
        return call("/accounts/get", {"access_token": token}, timeout=15)
    except (httpx.TimeoutException, RuntimeError):  # e.g. "institution is not currently responding"
        return call("/accounts/get", {"access_token": token}, timeout=15)


def _safe(fn, *args):
    try:
        return fn(*args)
    except Exception:
        return None


class PlaidConnector(Connector):
    name = "Banks (Plaid)"

    def keys_set(self) -> bool:
        return bool(secrets.get("PLAID_CLIENT_ID") and secrets.get("PLAID_SECRET"))

    def available(self) -> bool:
        return self.keys_set() and bool(items())

    problems: list[str] = []  # banks that couldn't be read this pass; gather() shows them without hiding the rest

    def accounts(self) -> list[Account]:
        self.problems = []

        def pull(it):
            # one bank's failure (often "log in again") must not blank every other bank
            try:
                return it, _balances(it["token"])
            except Exception as exc:
                inst = it.get("institution") or "Bank"
                if getattr(exc, "code", "") == "ITEM_LOGIN_REQUIRED":
                    self.problems.append(f"{inst} needs you to sign in again: remove it and link it again in Connect accounts")
                else:
                    self.problems.append(f"{inst} didn't answer: {exc}")
                return it, None
        # every bank at once: a live balance check can take several seconds per bank
        with ThreadPoolExecutor(max_workers=8) as pool:
            got = list(pool.map(pull, items()))
        out = []
        for it, resp in got:
            if resp is None:
                continue
            inst = it.get("institution") or "Bank"
            for a in resp["accounts"]:
                kind = TYPE_MAP.get(a["type"], "checking")
                if a.get("subtype") == "savings":
                    kind = "savings"
                bal = float(a["balances"].get("current") or 0)
                if kind in ("credit", "loan"):
                    bal = -bal
                out.append(Account(a["account_id"], inst, a.get("official_name") or a["name"], kind,
                                   balance_override=bal, source="plaid"))
        return out

    def transactions(self, days: int = 30) -> list[Transaction]:
        span = {"start_date": (date.today() - timedelta(days=days)).isoformat(), "end_date": date.today().isoformat()}
        with ThreadPoolExecutor(max_workers=8) as pool:
            got = list(pool.map(lambda it: _safe(call, "/transactions/get", {"access_token": it["token"], **span}), items()))
        out = []
        for resp in filter(None, got):  # one bank down shouldn't hide the others or its balances
            for t in resp["transactions"]:
                cat = (t.get("personal_finance_category") or {}).get("primary", "Other").replace("_", " ").title()
                # Plaid uses positive = money out; flip to our convention
                out.append(Transaction(t["date"], t.get("merchant_name") or t["name"], -float(t["amount"]),
                                       cat, t["account_id"]))
        return out
