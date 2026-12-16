"""Background jobs: research agents and daily net-worth snapshots."""
import logging
from datetime import datetime, timezone

from apscheduler.schedulers.background import BackgroundScheduler

from . import config, portfolio
from .agents.researchers import AGENTS

log = logging.getLogger(__name__)
_sched: BackgroundScheduler | None = None


def start() -> None:
    global _sched
    if _sched or not config.SCHEDULER_ENABLED:
        return
    _sched = BackgroundScheduler(timezone="UTC")
    for key, agent in AGENTS.items():
        _sched.add_job(agent.run, "interval", minutes=max(5, config.AGENT_INTERVALS.get(key, 360)),
                       id=f"agent-{key}", coalesce=True, max_instances=1)
    _sched.add_job(portfolio.snapshot, "interval", hours=6,  # recomputes; screens keep the old numbers meanwhile
                   id="snapshot", coalesce=True)
    from .connectors import rh_snapshot
    if rh_snapshot.sync_status()["can_sync"]:  # fresh Robinhood balances through Claude, on start and every 4 hours
        def rh_sync():
            rh_snapshot.sync()
            portfolio.refresh()
        _sched.add_job(rh_sync, "interval", hours=4, id="rh-sync", coalesce=True, max_instances=1,
                       next_run_time=datetime.now(timezone.utc))
    _sched.start()
    log.info("scheduler started with %d jobs", len(_sched.get_jobs()))


def stop() -> None:
    global _sched
    if _sched:
        _sched.shutdown(wait=False)
        _sched = None
