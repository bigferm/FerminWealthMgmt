"""Schwab via the official Trader API using schwab-py.

Connect from the hub's Connections screen (browser login, paste back the redirect URL), or
from Git Bash:  python -m hub.connectors.schwab
The token refreshes automatically; Schwab requires a fresh browser login every 7 days.
"""
from pathlib import Path

from .. import config, secrets
from .base import Account, Connector, Holding

ETF_TYPES = {"COLLECTIVE_INVESTMENT", "MUTUAL_FUND", "ETF"}


class SchwabConnector(Connector):
    name = "Schwab"

    def _token_path(self) -> Path:
        return config.ROOT / config.env("SCHWAB_TOKEN_PATH", "data/tokens/schwab_token.json")

    def available(self) -> bool:
        return bool(secrets.get("SCHWAB_APP_KEY") and secrets.get("SCHWAB_APP_SECRET")
                    and self._token_path().exists())

    def client(self, interactive: bool = False):
        import schwab  # pip install schwab-py

        self._token_path().parent.mkdir(parents=True, exist_ok=True)
        if interactive:
            return schwab.auth.easy_client(
                secrets.get("SCHWAB_APP_KEY"), secrets.get("SCHWAB_APP_SECRET"),
                (secrets.get("SCHWAB_CALLBACK_URL") or "https://127.0.0.1:8182"), str(self._token_path()))
        return schwab.auth.client_from_token_file(
            str(self._token_path()), secrets.get("SCHWAB_APP_KEY"), secrets.get("SCHWAB_APP_SECRET"))

    def accounts(self) -> list[Account]:
        try:
            c = self.client()
            resp = c.get_accounts(fields=[c.Account.Fields.POSITIONS])
        except Exception as exc:
            if "refresh token" in str(exc).lower() or type(exc).__name__ == "OAuthError":
                raise RuntimeError("Schwab login expired (Schwab asks for a fresh login every 7 days). "
                                   "Reconnect it in Connect accounts") from exc
            raise
        resp.raise_for_status()
        out = []
        for item in resp.json():
            sa = item["securitiesAccount"]
            holdings = []
            for p in sa.get("positions", []):
                inst = p["instrument"]
                qty = float(p.get("longQuantity", 0)) - float(p.get("shortQuantity", 0))
                value = float(p.get("marketValue", 0))
                holdings.append(Holding(
                    symbol=inst.get("symbol", "?"), name=inst.get("description", inst.get("symbol", "")),
                    quantity=qty, price=value / qty if qty else 0,
                    cost_basis=float(p.get("averagePrice", 0)) * qty,
                    day_change_pct=float(p.get("currentDayProfitLossPercentage", 0)),
                    asset_class="etf" if inst.get("assetType") in ETF_TYPES else inst.get("assetType", "equity").lower(),
                ))
            bal = sa.get("currentBalances", {})
            acct_type = "retirement" if "IRA" in sa.get("type", "") else "brokerage"
            num = sa.get("accountNumber", "")
            out.append(Account(f"schwab-{num[-4:]}", "Schwab", f"{sa.get('type', 'Account').title()} …{num[-4:]}",
                               acct_type, float(bal.get("cashBalance", 0)), holdings, source="schwab"))
        return out


if __name__ == "__main__":
    SchwabConnector().client(interactive=True)
    print("Schwab token saved. Set HUB_MODE=live in .env and restart the hub.")
