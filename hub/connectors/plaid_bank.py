"""Banks, credit cards and most other institutions via Plaid.

Plaid's free Trial plan covers a handful of real accounts. After linking (see README) put each
access token in PLAID_ACCESS_TOKENS. Balances and 30 days of transactions are pulled read-only.
"""
from datetime import date, timedelta

from .. import config
from .base import Account, Connector, Transaction

TYPE_MAP = {"depository": "checking", "credit": "credit", "investment": "brokerage", "loan": "loan"}


class PlaidConnector(Connector):
    name = "Banks (Plaid)"

    def available(self) -> bool:
        return bool(config.env("PLAID_CLIENT_ID") and config.env("PLAID_SECRET")
                    and config.env("PLAID_ACCESS_TOKENS"))

    def _client(self):
        import plaid  # pip install plaid-python
        from plaid.api import plaid_api

        host = {"sandbox": plaid.Environment.Sandbox,
                "production": plaid.Environment.Production}.get(config.env("PLAID_ENV", "sandbox"))
        cfg = plaid.Configuration(host=host, api_key={
            "clientId": config.env("PLAID_CLIENT_ID"), "secret": config.env("PLAID_SECRET")})
        return plaid_api.PlaidApi(plaid.ApiClient(cfg))

    def _tokens(self) -> list[str]:
        return [t.strip() for t in config.env("PLAID_ACCESS_TOKENS").split(",") if t.strip()]

    def accounts(self) -> list[Account]:
        from plaid.model.accounts_balance_get_request import AccountsBalanceGetRequest

        api, out = self._client(), []
        for tok in self._tokens():
            resp = api.accounts_balance_get(AccountsBalanceGetRequest(access_token=tok)).to_dict()
            inst = resp.get("item", {}).get("institution_name") or "Bank"
            for a in resp["accounts"]:
                kind = TYPE_MAP.get(str(a["type"]), "checking")
                if str(a.get("subtype")) == "savings":
                    kind = "savings"
                bal = float(a["balances"].get("current") or 0)
                if kind in ("credit", "loan"):
                    bal = -bal
                out.append(Account(a["account_id"], inst, a.get("official_name") or a["name"], kind,
                                   balance_override=bal, source="plaid"))
        return out

    def transactions(self, days: int = 30) -> list[Transaction]:
        from plaid.model.transactions_get_request import TransactionsGetRequest

        api, out = self._client(), []
        for tok in self._tokens():
            resp = api.transactions_get(TransactionsGetRequest(
                access_token=tok, start_date=date.today() - timedelta(days=days), end_date=date.today())).to_dict()
            for t in resp["transactions"]:
                cat = (t.get("personal_finance_category") or {}).get("primary", "Other").replace("_", " ").title()
                # Plaid uses positive = money out; flip to our convention
                out.append(Transaction(str(t["date"]), t.get("merchant_name") or t["name"],
                                       -float(t["amount"]), cat, t["account_id"]))
        return out
