"""Robinhood via the unofficial robin_stocks library.

Robinhood has no official retail API. robin_stocks logs in with your username/password and
prompts for MFA in the terminal the first time, then caches a session token in your home folder.
Read-only use (positions, balances) is what this connector does; it never places orders.
Connect it from the Connections screen (see hub/connect.py for the login + 2FA flow).
"""
from .. import secrets
from .base import Account, Connector, Holding


class RobinhoodConnector(Connector):
    name = "Robinhood"
    _logged_in = False

    def available(self) -> bool:
        return bool(secrets.get("ROBINHOOD_USERNAME") and secrets.get("ROBINHOOD_CONNECTED") == "1")

    def _login(self):
        import robin_stocks.robinhood as rh  # pip install robin-stocks

        if not RobinhoodConnector._logged_in:
            import robin_stocks.robinhood.authentication as auth

            def no_prompt(*_):
                raise RuntimeError("Robinhood wants you to sign in again: open Connect accounts")
            auth.input = no_prompt  # never block a background refresh waiting on a terminal
            # reuses the session cached at connect time; only re-prompts if Robinhood expired it
            rh.login(secrets.get("ROBINHOOD_USERNAME"), secrets.get("ROBINHOOD_PASSWORD"), store_session=True)
            RobinhoodConnector._logged_in = True
        return rh

    def accounts(self) -> list[Account]:
        rh = self._login()
        holdings = []
        for sym, p in (rh.build_holdings() or {}).items():
            qty = float(p.get("quantity") or 0)
            holdings.append(Holding(
                symbol=sym, name=p.get("name", sym), quantity=qty,
                price=float(p.get("price") or 0),
                cost_basis=qty * float(p.get("average_buy_price") or 0),
                day_change_pct=float(p.get("percent_change") or 0) if p.get("percent_change") else 0.0,
                asset_class="etf" if p.get("type") == "etp" else "equity",
            ))
        for c in rh.crypto.get_crypto_positions() or []:
            qty = float(c.get("quantity") or 0)
            if qty <= 0:
                continue
            code = c["currency"]["code"]
            quote = rh.crypto.get_crypto_quote(code) or {}
            cost = sum(float(x.get("direct_cost_basis") or 0) for x in c.get("cost_bases", []))
            holdings.append(Holding(code, c["currency"].get("name", code), qty,
                                    float(quote.get("mark_price") or 0), cost, 0.0, "crypto"))
        profile = rh.profiles.load_account_profile() or {}
        cash = float(profile.get("portfolio_cash") or profile.get("cash") or 0)
        return [Account("rh-main", "Robinhood", "Individual", "brokerage", cash, holdings, source="robinhood")]
