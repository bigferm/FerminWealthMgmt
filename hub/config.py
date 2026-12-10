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
AGENT_INTERVALS = {
    "investing": env_int("AGENT_INTERVAL_INVESTING", 720),
    "hustle": env_int("AGENT_INTERVAL_HUSTLE", 1440),
    "brief": env_int("AGENT_INTERVAL_BRIEF", 120),
}
# Obsidian vault for daily briefs; blank = use ~/Documents/Fermin Vault if it exists
VAULT_PATH = env("VAULT_PATH")
# Turn off background jobs (used by tests)
SCHEDULER_ENABLED = env("HUB_SCHEDULER", "1") != "0"
