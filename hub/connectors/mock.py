"""Realistic demo portfolio so the hub looks alive before anything is connected."""
import random
from datetime import date, timedelta

from .base import Account, Connector, Holding, Transaction


def _h(sym, name, qty, price, avg, chg, cls="equity"):
    return Holding(sym, name, qty, price, qty * avg, chg, cls)


class DemoConnector(Connector):
    name = "Demo data"

    def available(self) -> bool:
        return True

    def accounts(self) -> list[Account]:
        return [
            Account("rh-ind", "Robinhood", "Individual", "brokerage", cash=1842.17, holdings=[
                _h("NVDA", "NVIDIA", 40, 182.40, 96.10, 1.84),
                _h("TSLA", "Tesla", 15, 398.20, 241.00, -2.11),
                _h("PLTR", "Palantir", 120, 171.55, 38.20, 3.02),
                _h("SOFI", "SoFi Technologies", 300, 27.85, 9.40, 0.72),
                _h("BTC", "Bitcoin", 0.085, 96250.00, 61200.00, 1.25, "crypto"),
            ], source="demo"),
            Account("rh-roth", "Robinhood", "Roth IRA", "retirement", cash=312.40, holdings=[
                _h("VOO", "Vanguard S&P 500 ETF", 32, 618.30, 489.00, 0.41, "etf"),
                _h("SCHD", "Schwab US Dividend Equity", 110, 28.12, 26.40, 0.18, "etf"),
            ], source="demo"),
            Account("sch-brk", "Schwab", "Brokerage", "brokerage", cash=5230.00, holdings=[
                _h("AAPL", "Apple", 55, 241.80, 168.25, 0.62),
                _h("MSFT", "Microsoft", 28, 488.10, 342.00, -0.35),
                _h("AMZN", "Amazon", 45, 228.40, 151.10, 1.12),
                _h("GOOGL", "Alphabet", 50, 252.60, 139.80, 0.94),
                _h("SWPPX", "Schwab S&P 500 Index", 210, 16.20, 12.05, 0.40, "etf"),
            ], source="demo"),
            Account("sch-401k", "Schwab", "401(k)", "retirement", cash=0, holdings=[
                _h("SWTSX", "Schwab Total Stock Market", 1450, 18.40, 13.90, 0.38, "etf"),
                _h("SWISX", "Schwab International Index", 620, 26.10, 21.75, -0.22, "etf"),
            ], source="demo"),
            Account("chase-chk", "Chase", "Total Checking", "checking", balance_override=6420.55, source="demo"),
            Account("ally-sav", "Ally", "High-Yield Savings", "savings", balance_override=18750.00, source="demo"),
            Account("amex-card", "Amex", "Gold Card", "credit", balance_override=-1284.32, source="demo"),
        ]

    def transactions(self, days: int = 30) -> list[Transaction]:
        rng = random.Random(42)
        merchants = [
            ("Whole Foods", "Groceries", -40, -160), ("Shell", "Gas", -35, -70),
            ("Netflix", "Subscriptions", -15.49, -15.49), ("Spotify", "Subscriptions", -11.99, -11.99),
            ("Chipotle", "Dining", -12, -28), ("Amazon", "Shopping", -15, -120),
            ("Uber", "Transport", -9, -35), ("Comcast", "Utilities", -89.99, -89.99),
            ("Starbucks", "Dining", -5, -11),
        ]
        today = date.today()
        out: list[Transaction] = []
        for d in range(days):
            day = today - timedelta(days=d)
            for _ in range(rng.randint(0, 3)):
                m, cat, lo, hi = rng.choice(merchants)
                amt = round(rng.uniform(min(lo, hi), max(lo, hi)), 2)
                acct = "amex-card" if rng.random() < 0.6 else "chase-chk"
                out.append(Transaction(day.isoformat(), m, amt, cat, acct))
            if day.day in (1, 15):
                out.append(Transaction(day.isoformat(), "Payroll Deposit", 3850.00, "Income", "chase-chk"))
            if day.day == 3:
                out.append(Transaction(day.isoformat(), "Rent", -2100.00, "Housing", "chase-chk"))
        return out
