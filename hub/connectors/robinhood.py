"""Robinhood via the unofficial robin_stocks library.

Robinhood has no official retail API. robin_stocks logs in with your username/password and
prompts for MFA in the terminal the first time, then caches a session token in your home folder.
Read-only use (positions, balances) is what this connector does; it never places orders.
Connect it from the Connections screen (see hub/connect.py for the login + 2FA flow).
"""
import json
import time
from concurrent.futures import ThreadPoolExecutor

from .. import db, secrets
from .base import Account, Connector, Holding

INSTRUMENT_KEY = "robinhood_instruments"


RETRY_AFTER = 15 * 60  # seconds to leave a failed login alone: each attempt can push a new approval to the phone


class RobinhoodConnector(Connector):
    name = "Robinhood"
    _logged_in = False
    _failed_at = 0.0

    def available(self) -> bool:
        return bool(secrets.get("ROBINHOOD_USERNAME") and secrets.get("ROBINHOOD_CONNECTED") == "1")

    def _login(self):
        import robin_stocks.robinhood as rh  # pip install robin-stocks

        if not RobinhoodConnector._logged_in:
            wait = RobinhoodConnector._failed_at + RETRY_AFTER - time.monotonic()
            if wait > 0:
                raise RuntimeError(f"Robinhood sign-in isn't approved yet. Approve it in the Robinhood app, "
                                   f"or reconnect in Connect accounts (next try in {int(wait // 60) + 1} min)")
            import robin_stocks.robinhood.authentication as auth

            def no_prompt(*_):
                raise RuntimeError("Robinhood wants you to sign in again: open Connect accounts")
            auth.input = no_prompt  # never block a background refresh waiting on a terminal
            # reuses the session cached at connect time; only re-prompts if Robinhood expired it
            result = rh.login(secrets.get("ROBINHOOD_USERNAME"), secrets.get("ROBINHOOD_PASSWORD"), store_session=True)
            # robin_stocks prints the failure and returns None instead of raising, so check the result:
            # remembering a failed login as "logged in" made every later call fail until the app restarted
            if not (result or {}).get("access_token"):
                RobinhoodConnector._failed_at = time.monotonic()
                raise RuntimeError("Robinhood didn't sign in. Approve the sign-in in the Robinhood app, "
                                   "or reconnect in Connect accounts")
            RobinhoodConnector._logged_in = True
        return rh

    def accounts(self) -> list[Account]:
        rh = self._login()
        # robin_stocks' build_holdings() makes four web calls per position, one after another (about 80
        # round trips for 20 positions). This asks for the positions, then every quote in one call,
        # and looks each instrument up once (they never change), side by side.
        positions = [p for p in (rh.account.get_open_stock_positions() or []) if p and float(p.get("quantity") or 0)]
        instruments = self._instruments(rh, [p["instrument"] for p in positions])
        symbols = [instruments[p["instrument"]]["symbol"] for p in positions if p["instrument"] in instruments]
        quotes = {q["symbol"]: q for q in (rh.stocks.get_quotes(symbols) if symbols else []) if q}
        holdings = []
        for p in positions:
            inst = instruments.get(p["instrument"])
            if not inst:
                continue
            sym, q = inst["symbol"], quotes.get(inst["symbol"], {})
            qty = float(p.get("quantity") or 0)
            price = float(q.get("last_extended_hours_trade_price") or q.get("last_trade_price") or 0)
            prev = float(q.get("adjusted_previous_close") or q.get("previous_close") or 0)
            holdings.append(Holding(
                symbol=sym, name=inst.get("name") or sym, quantity=qty, price=price,
                cost_basis=qty * float(p.get("average_buy_price") or 0),
                day_change_pct=round((price / prev - 1) * 100, 2) if prev and price else 0.0,
                asset_class="etf" if inst.get("type") == "etp" else "equity",
            ))
        crypto = [c for c in rh.crypto.get_crypto_positions() or [] if float(c.get("quantity") or 0) > 0]
        with ThreadPoolExecutor(max_workers=8) as pool:
            cquotes = list(pool.map(lambda c: rh.crypto.get_crypto_quote(c["currency"]["code"]) or {}, crypto))
            profile_job = pool.submit(rh.profiles.load_account_profile)
            for c, quote in zip(crypto, cquotes):
                code = c["currency"]["code"]
                cost = sum(float(x.get("direct_cost_basis") or 0) for x in c.get("cost_bases", []))
                holdings.append(Holding(code, c["currency"].get("name", code), float(c["quantity"]),
                                        float(quote.get("mark_price") or 0), cost, 0.0, "crypto"))
            profile = profile_job.result() or {}
        cash = float(profile.get("portfolio_cash") or profile.get("cash") or 0)
        return [Account("rh-main", "Robinhood", "Individual", "brokerage", cash, holdings, source="robinhood")]

    @staticmethod
    def _instruments(rh, urls: list[str]) -> dict[str, dict]:
        """Instrument URL -> symbol, name and type. Remembered in the database after the first look-up."""
        try:
            known = json.loads(db.get_meta(INSTRUMENT_KEY) or "{}")
        except ValueError:
            known = {}
        todo = [u for u in dict.fromkeys(urls) if u not in known]

        def look(url):
            try:
                d = rh.stocks.get_instrument_by_url(url) or {}
                return url, {"symbol": d.get("symbol"), "name": d.get("simple_name") or d.get("name"), "type": d.get("type")}
            except Exception:
                return url, None
        if todo:
            with ThreadPoolExecutor(max_workers=8) as pool:
                for url, info in pool.map(look, todo):
                    if info and info["symbol"]:
                        known[url] = info
            try:
                db.set_meta(INSTRUMENT_KEY, json.dumps(known))
            except Exception:
                pass
        return {u: known[u] for u in urls if u in known}
