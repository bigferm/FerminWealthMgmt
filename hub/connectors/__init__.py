"""Collects accounts from every configured source."""
import logging

from .. import config
from .base import Account, Connector, Transaction
from .csv_import import CsvImportConnector
from .mock import DemoConnector
from .plaid_bank import PlaidConnector
from .robinhood import RobinhoodConnector
from .schwab import SchwabConnector

log = logging.getLogger(__name__)


def live_connectors() -> list[Connector]:
    return [RobinhoodConnector(), SchwabConnector(), PlaidConnector(), CsvImportConnector()]


def live_mode() -> bool:
    """Real accounts only (empty until you connect something). HUB_MODE=demo shows sample data instead."""
    return config.MODE != "demo"


def active_connectors() -> list[Connector]:
    if not live_mode():
        return [DemoConnector()]
    return [c for c in live_connectors() if c.available()]


def _health(name: str, ok: bool, error: str = "") -> None:
    from .. import health  # late import: health imports connectors lazily too
    health.record(name, ok, error)


def gather() -> tuple[list[Account], list[Transaction], list[str]]:
    accounts: list[Account] = []
    txns: list[Transaction] = []
    errors: list[str] = []
    for c in active_connectors():
        try:
            accounts.extend(c.accounts())
            txns.extend(c.transactions())
            _health(c.name, True)
        except Exception as exc:  # one broken source should not blank the dashboard
            log.exception("connector %s failed", c.name)
            errors.append(f"{c.name}: {exc}")
            _health(c.name, False, str(exc))
    txns.sort(key=lambda t: t.date, reverse=True)
    return accounts, txns, errors
