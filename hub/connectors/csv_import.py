"""Zero-setup fallback: drop bank/card CSV exports in data/imports/.

File name sets the account, e.g. data/imports/Chase__Checking__checking.csv
(Institution__Account name__type). Columns are matched loosely: date, description, amount,
and optional category / balance. The last balance column value (if any) becomes the balance;
otherwise the balance is the sum of amounts.
"""
import csv

from .. import config
from .base import Account, Connector, Transaction


def _pick(row: dict, *names: str) -> str:
    lower = {k.lower().strip(): v for k, v in row.items() if k}
    for n in names:
        for k, v in lower.items():
            if n in k:
                return (v or "").strip()
    return ""


def _num(s: str) -> float:
    s = s.replace("$", "").replace(",", "").strip()
    if s.startswith("(") and s.endswith(")"):
        s = "-" + s[1:-1]
    try:
        return float(s)
    except ValueError:
        return 0.0


class CsvImportConnector(Connector):
    name = "CSV imports"

    def _files(self):
        return sorted(config.IMPORTS_DIR.glob("*.csv")) if config.IMPORTS_DIR.exists() else []

    def available(self) -> bool:
        return bool(self._files())

    def _parse(self, path):
        parts = path.stem.split("__")
        inst = parts[0] if parts else "Bank"
        name = parts[1] if len(parts) > 1 else path.stem
        kind = parts[2] if len(parts) > 2 else "checking"
        acct_id = f"csv-{path.stem.lower()}"
        txns, balance = [], None
        with path.open(newline="", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                amt = _pick(row, "amount")
                if not amt:
                    debit, credit = _num(_pick(row, "debit")), _num(_pick(row, "credit"))
                    value = credit - abs(debit)
                else:
                    value = _num(amt)
                txns.append(Transaction(_pick(row, "date"), _pick(row, "description", "payee", "memo"),
                                        value, _pick(row, "category") or "Uncategorized", acct_id))
                if _pick(row, "balance"):
                    balance = balance if balance is not None else _num(_pick(row, "balance"))
        if balance is None:
            balance = sum(t.amount for t in txns)
        return Account(acct_id, inst, name, kind, balance_override=balance, source="csv"), txns

    def accounts(self):
        return [self._parse(p)[0] for p in self._files()]

    def transactions(self, days: int = 30):
        return [t for p in self._files() for t in self._parse(p)[1]]
