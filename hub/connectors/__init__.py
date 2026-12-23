"""Collects accounts from every configured source."""
import logging
from concurrent.futures import ThreadPoolExecutor

from .. import config
from .base import Account, Connector, Transaction
from .csv_import import CsvImportConnector
from .mock import DemoConnector
from .plaid_bank import PlaidConnector
from .rh_snapshot import RobinhoodSnapshotConnector
from .robinhood import RobinhoodConnector
from .schwab import SchwabConnector

log = logging.getLogger(__name__)


def live_connectors() -> list[Connector]:
    return [RobinhoodConnector(), RobinhoodSnapshotConnector(), SchwabConnector(), PlaidConnector(), CsvImportConnector()]


def live_mode() -> bool:
    """Real accounts only (empty until you connect something). HUB_MODE=demo shows sample data instead."""
    return config.MODE != "demo"


def active_connectors() -> list[Connector]:
    if not live_mode():
        return [DemoConnector()]
    return [c for c in live_connectors() if c.available()]


def _pull(c: Connector):
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:  # balances and transactions side by side
            acc, txn = pool.submit(c.accounts), pool.submit(c.transactions)
            got = acc.result(), txn.result()
        # a source can be partly down (one bank needing a fresh login): keep what loaded, still report the rest
        problems = getattr(c, "problems", None)
        return got[0], got[1], (f"{c.name}: " + "; ".join(problems)) if problems else None
    except Exception as exc:  # one broken source should not blank the dashboard
        log.exception("connector %s failed", c.name)
        return [], [], f"{c.name}: {exc}"


def gather() -> tuple[list[Account], list[Transaction], list[str]]:
    """Ask every source at the same time: the slowest one sets the wait, not the sum of them all."""
    accounts: list[Account] = []
    txns: list[Transaction] = []
    errors: list[str] = []
    active = active_connectors()
    if not active:
        return accounts, txns, errors
    with ThreadPoolExecutor(max_workers=len(active)) as pool:
        for a, t, err in pool.map(_pull, active):  # map keeps the sources in their usual order
            accounts.extend(a)
            txns.extend(t)
            if err:
                errors.append(err)
    txns.sort(key=lambda t: t.date, reverse=True)
    return accounts, txns, errors
