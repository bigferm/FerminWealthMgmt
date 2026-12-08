"""Common shape every account source returns, so the dashboard never cares where data came from."""
from dataclasses import asdict, dataclass, field


@dataclass
class Holding:
    symbol: str
    name: str
    quantity: float
    price: float
    cost_basis: float  # total cost, not per share
    day_change_pct: float = 0.0
    asset_class: str = "equity"  # equity, etf, crypto, option, bond, cash

    @property
    def value(self) -> float:
        return self.quantity * self.price

    def to_dict(self) -> dict:
        d = asdict(self)
        d["value"] = round(self.value, 2)
        d["gain"] = round(self.value - self.cost_basis, 2)
        d["gain_pct"] = round((self.value / self.cost_basis - 1) * 100, 2) if self.cost_basis else 0.0
        return d


@dataclass
class Account:
    id: str
    institution: str  # Robinhood, Schwab, Chase...
    name: str
    type: str  # brokerage, retirement, checking, savings, credit, crypto
    cash: float = 0.0
    holdings: list[Holding] = field(default_factory=list)
    balance_override: float | None = None  # for bank/credit accounts with no holdings
    source: str = "demo"

    @property
    def balance(self) -> float:
        if self.balance_override is not None:
            return self.balance_override
        return self.cash + sum(h.value for h in self.holdings)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "institution": self.institution,
            "name": self.name,
            "type": self.type,
            "cash": round(self.cash, 2),
            "balance": round(self.balance, 2),
            "source": self.source,
            "holdings": [h.to_dict() for h in self.holdings],
        }


@dataclass
class Transaction:
    date: str  # YYYY-MM-DD
    description: str
    amount: float  # negative = money out
    category: str
    account_id: str

    def to_dict(self) -> dict:
        return asdict(self)


class Connector:
    """Subclass this for each institution."""

    name = "base"

    def available(self) -> bool:
        """True when credentials/config exist so this connector can run."""
        return False

    def accounts(self) -> list[Account]:
        return []

    def transactions(self, days: int = 30) -> list[Transaction]:
        return []
