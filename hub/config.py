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
# Turn off background jobs (used by tests)
SCHEDULER_ENABLED = env("HUB_SCHEDULER", "1") != "0"


def env_float(name: str, default: float) -> float:
    try:
        return float(env(name, str(default)))
    except ValueError:
        return default


# Market data resilience (see second-brain/Projects/Fermin-Terminal/Market-Data-Resilience.md)
YF_FAIL_THRESHOLD = max(1, env_int("HUB_YF_FAIL_THRESHOLD", 3))   # consecutive failures that open the breaker
YF_COOLDOWN = env_float("HUB_YF_COOLDOWN", 60.0)                 # first open window, seconds
YF_COOLDOWN_MAX = env_float("HUB_YF_COOLDOWN_MAX", 600.0)        # cap for the exponential backoff
YF_TIMEOUT = env_float("HUB_YF_TIMEOUT", 6.0)                    # hard cap for one upstream call
YF_BUDGET = env_float("HUB_YF_BUDGET", 8.0)                      # time budget for one batch request
CACHE_FAIL_TTL = env_float("HUB_CACHE_FAIL_TTL", 15.0)           # how long fallback/demo results are cached
CACHE_MAX_STALE = env_float("HUB_CACHE_MAX_STALE", 6 * 3600.0)   # beyond this a stale value is not served
NEWS_TIMEOUT = env_float("HUB_NEWS_TIMEOUT", 4.0)                # per RSS feed
