import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

DATA_DIR = ROOT / "data"
DATA_DIR.mkdir(exist_ok=True)
DB_PATH = Path(os.getenv("HUB_DB_PATH", DATA_DIR / "hub.db"))
IMPORTS_DIR = DATA_DIR / "imports"


def env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def env_int(name: str, default: int) -> int:
    try:
        return int(env(name, str(default)))
    except ValueError:
        return default


HOST = env("HUB_HOST", "127.0.0.1")
PORT = env_int("HUB_PORT", 8777)
MODE = env("HUB_MODE", "live").lower()  # live (default, your real accounts) | demo (sample data)
WATCHLIST = [t.strip().upper() for t in env(
    "WATCHLIST", "SPY,QQQ,DIA,IWM,AAPL,MSFT,NVDA,AMZN,GOOGL,TSLA,BTC-USD"
).split(",") if t.strip()]

ANTHROPIC_API_KEY = env("ANTHROPIC_API_KEY")
AGENT_MODEL = env("AGENT_MODEL", "claude-opus-5-5")
AGENT_EFFORT = env("AGENT_EFFORT", "medium")
# When each agent runs, in market time (Eastern). Format: "mon-fri@07:30, sun@18:00".
MARKET_TZ = env("MARKET_TZ", "America/New_York")
HUB_TZ = env("HUB_TZ", "America/Chicago")  # times are shown to you in this zone
AGENT_SCHEDULES = {
    "brief": env("AGENT_SCHEDULE_BRIEF", "mon-fri@07:30, mon-fri@16:30"),
    "investing": env("AGENT_SCHEDULE_INVESTING", "sun@18:00"),
    "hustle": env("AGENT_SCHEDULE_HUSTLE", "mon@08:00, fri@08:00"),
}
# Who the research is for. Keep it general: no account numbers or balances.
INVESTOR_PROFILE = env("INVESTOR_PROFILE", (
    "Early-career investor in the US (Central time), starting a job soon with modest monthly savings. "
    "Long horizon: wants the largest retirement balance possible, favours Roth IRA and low-cost index funds. "
    "Also wants a few short-term trade ideas with clear risk limits, kept to a small slice of the money. "
    "Has up to 10 hours a week for a side gig."
))
# Where full briefs are saved as markdown. VAULT_PATH (optional) also appends each day's
# brief to <vault>/Research/Daily briefs/YYYY-MM-DD.md in the Obsidian vault.
BRIEFS_DIR = Path(env("HUB_BRIEFS_DIR", str(DATA_DIR / "briefs")))
VAULT_PATH = env("VAULT_PATH")
# Turn off background jobs (used by tests)
SCHEDULER_ENABLED = env("HUB_SCHEDULER", "1") != "0"
