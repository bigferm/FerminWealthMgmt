"""Guided, in-app account linking. Each flow saves credentials to the local secret store
(hub/secrets.py) and never returns them to the browser."""
import json
import logging
import queue
import re
import threading
from pathlib import Path

from . import config, secrets
from .connectors.csv_import import CsvImportConnector
from .connectors.plaid_bank import PlaidConnector, call as plaid_call, items as plaid_items, save_items
from .connectors import rh_snapshot
from .connectors.robinhood import RobinhoodConnector
from .connectors.schwab import SchwabConnector

log = logging.getLogger(__name__)


def _mask(s: str) -> str:
    if not s:
        return ""
    if "@" in s:
        name, dom = s.split("@", 1)
        return f"{name[:2]}…@{dom}"
    return s[:2] + "…" + s[-2:] if len(s) > 4 else "…"


# ---------------- Robinhood: username/password + 2FA ----------------
class RobinhoodFlow:
    """robin_stocks asks for 2FA codes with input(); we route that prompt to the web UI."""

    def __init__(self):
        self.state, self.message, self.prompt = "idle", "", ""
        self._codes: queue.Queue = queue.Queue()
        self._lock = threading.Lock()

    def status(self) -> dict:
        connected = RobinhoodConnector().available()
        state = "connected" if connected and self.state in ("idle", "connected") else self.state
        return {"state": state, "message": self.message, "prompt": self.prompt,
                "account": _mask(secrets.get("ROBINHOOD_USERNAME")) if connected else ""}

    def start(self, username: str, password: str, mfa_code: str = "") -> dict:
        with self._lock:
            if self.state in ("working", "need_code"):
                return self.status()
            self.state, self.prompt = "working", ""
            self.message = "Signing in. If Robinhood sends a notification, approve it in the Robinhood app."
            self._codes = queue.Queue()
        threading.Thread(target=self._run, args=(username.strip(), password, mfa_code.strip()), daemon=True).start()
        return self.status()

    def submit_code(self, code: str) -> dict:
        self._codes.put(code.strip())
        self.state, self.message = "working", "Checking code…"
        return self.status()

    def _ask(self, prompt: str = "") -> str:
        self.state, self.prompt = "need_code", str(prompt).strip() or "Enter the verification code Robinhood sent you"
        self.message = ""
        try:
            return self._codes.get(timeout=300)
        except queue.Empty:
            raise RuntimeError("Timed out waiting for the verification code")

    def _run(self, username: str, password: str, mfa_code: str):
        try:
            import robin_stocks.robinhood as rh
            import robin_stocks.robinhood.authentication as auth
            auth.input = self._ask  # module-level name shadows the builtin for robin_stocks only
            res = rh.login(username, password, mfa_code=mfa_code or None, store_session=True)
            if not res or "access_token" not in res:
                raise RuntimeError((res or {}).get("detail") or "Robinhood rejected the login")
            secrets.set("ROBINHOOD_USERNAME", username)
            secrets.set("ROBINHOOD_PASSWORD", password)
            secrets.set("ROBINHOOD_CONNECTED", "1")
            RobinhoodConnector._logged_in = True
            self.state, self.message, self.prompt = "connected", "Connected", ""
        except ImportError:
            self.state, self.message = "error", "Install the Robinhood library first: pip install robin-stocks"
        except Exception as exc:
            log.warning("robinhood connect failed: %s", exc)
            self.state, self.message = "error", f"Couldn't sign in: {exc}"

    def disconnect(self):
        try:
            import robin_stocks.robinhood as rh
            rh.logout()
        except Exception:
            pass
        RobinhoodConnector._logged_in = False
        for p in Path.home().joinpath(".tokens").glob("robinhood*.pickle"):
            p.unlink(missing_ok=True)
        secrets.delete("ROBINHOOD_USERNAME", "ROBINHOOD_PASSWORD", "ROBINHOOD_CONNECTED")
        self.state, self.message, self.prompt = "idle", "Disconnected", ""


# ---------------- Schwab: OAuth with paste-back redirect URL ----------------
class SchwabFlow:
    def __init__(self):
        self._ctx = None
        self.message = ""

    def status(self) -> dict:
        c = SchwabConnector()
        return {"state": "connected" if c.available() else ("waiting" if self._ctx else "idle"),
                "message": self.message, "has_keys": bool(secrets.get("SCHWAB_APP_KEY")),
                "callback": secrets.get("SCHWAB_CALLBACK_URL") or "https://127.0.0.1:8182"}

    def begin(self, app_key: str, app_secret: str, callback: str) -> dict:
        import schwab
        app_key, app_secret = app_key.strip() or secrets.get("SCHWAB_APP_KEY"), app_secret.strip() or secrets.get("SCHWAB_APP_SECRET")
        callback = (callback.strip() or "https://127.0.0.1:8182").rstrip("/") if callback else "https://127.0.0.1:8182"
        if not (app_key and app_secret):
            raise ValueError("App key and secret are required")
        secrets.set("SCHWAB_APP_KEY", app_key)
        secrets.set("SCHWAB_APP_SECRET", app_secret)
        secrets.set("SCHWAB_CALLBACK_URL", callback)
        self._ctx = schwab.auth.get_auth_context(app_key, callback)
        self.message = "Log in at Schwab, then paste the address you land on."
        return {"authorization_url": self._ctx.authorization_url, **self.status()}

    def finish(self, received_url: str) -> dict:
        import schwab
        if not self._ctx:
            raise ValueError("Start the Schwab login first")
        path = SchwabConnector()._token_path()
        path.parent.mkdir(parents=True, exist_ok=True)

        def write(token, *args, **kwargs):
            path.write_text(json.dumps(token))

        schwab.auth.client_from_received_url(secrets.get("SCHWAB_APP_KEY"), secrets.get("SCHWAB_APP_SECRET"),
                                             self._ctx, received_url.strip(), write)
        self._ctx, self.message = None, "Connected. Schwab asks you to repeat this login every 7 days."
        return self.status()

    def disconnect(self):
        SchwabConnector()._token_path().unlink(missing_ok=True)
        secrets.delete("SCHWAB_APP_KEY", "SCHWAB_APP_SECRET", "SCHWAB_CALLBACK_URL")
        self._ctx, self.message = None, "Disconnected"


# ---------------- Plaid: keys once, then Plaid Link per bank ----------------
def plaid_status() -> dict:
    return {"state": "connected" if PlaidConnector().available() else ("keys" if PlaidConnector().keys_set() else "idle"),
            "env": secrets.get("PLAID_ENV") or "sandbox",
            "banks": [{"institution": i.get("institution", "Bank"), "item_id": i.get("item_id", str(n))}
                      for n, i in enumerate(plaid_items())]}


def plaid_save_keys(client_id: str, secret: str, env: str) -> dict:
    if env not in ("sandbox", "production"):
        raise ValueError("Environment must be sandbox or production")
    secrets.set("PLAID_CLIENT_ID", client_id.strip())
    secrets.set("PLAID_SECRET", secret.strip())
    secrets.set("PLAID_ENV", env)
    plaid_link_token()  # validates the keys
    return plaid_status()


def plaid_link_token() -> str:
    return plaid_call("/link/token/create", {
        "client_name": "Ferminal", "language": "en", "country_codes": ["US"],
        "user": {"client_user_id": "local-user"}, "products": ["transactions"],
    })["link_token"]


def plaid_exchange(public_token: str, institution: str) -> dict:
    res = plaid_call("/item/public_token/exchange", {"public_token": public_token})
    lst = plaid_items()
    lst.append({"token": res["access_token"], "item_id": res["item_id"], "institution": institution or "Bank"})
    save_items(lst)
    return plaid_status()


def plaid_remove(item_id: str) -> dict:
    keep = []
    for i in plaid_items():
        if i.get("item_id") == item_id:
            try:
                plaid_call("/item/remove", {"access_token": i["token"]})
            except Exception as exc:
                log.warning("plaid item remove failed: %s", exc)
        else:
            keep.append(i)
    save_items(keep)
    return plaid_status()


def plaid_disconnect():
    for i in plaid_items():
        plaid_remove(i.get("item_id", ""))
    secrets.delete("PLAID_CLIENT_ID", "PLAID_SECRET", "PLAID_ENV", "PLAID_ITEMS")


# ---------------- CSV uploads ----------------
SAFE = re.compile(r"[^A-Za-z0-9 .&'-]+")
KINDS = {"checking", "savings", "credit", "brokerage", "retirement", "loan"}


def csv_status() -> dict:
    files = CsvImportConnector()._files()
    return {"state": "connected" if files else "idle",
            "files": [{"name": f.name, "institution": f.stem.split("__")[0],
                       "account": f.stem.split("__")[1] if "__" in f.stem else f.stem} for f in files]}


def csv_save(institution: str, account: str, kind: str, content: bytes) -> dict:
    inst, acct = SAFE.sub("", institution).strip()[:40], SAFE.sub("", account).strip()[:40]
    if not inst or not acct or kind not in KINDS:
        raise ValueError("Institution, account name and a valid type are required")
    if len(content) > 10_000_000:
        raise ValueError("File is larger than 10 MB")
    config.IMPORTS_DIR.mkdir(parents=True, exist_ok=True)
    (config.IMPORTS_DIR / f"{inst}__{acct}__{kind}.csv").write_bytes(content)
    return csv_status()


def csv_remove(name: str) -> dict:
    target = (config.IMPORTS_DIR / Path(name).name)
    if target.suffix == ".csv" and target.parent == config.IMPORTS_DIR:
        target.unlink(missing_ok=True)
    return csv_status()


robinhood = RobinhoodFlow()
schwab_flow = SchwabFlow()


def overview() -> dict:
    from .connectors import live_mode
    return {"live": live_mode(), "mode": config.MODE, "vault": secrets.backend(),
            "robinhood": robinhood.status(), "schwab": schwab_flow.status(),
            "plaid": plaid_status(), "csv": csv_status(), "robinhood_mcp": rh_snapshot.sync_status()}
