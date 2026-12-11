"""Background jobs: research agents and daily net-worth snapshots."""
import logging

from apscheduler.schedulers.background import BackgroundScheduler

from . import alerts, config, portfolio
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
    _sched.add_job(lambda: (portfolio.refresh(), portfolio.snapshot()), "interval", hours=6,
                   id="snapshot", coalesce=True)
    _sched.add_job(alerts.evaluate_safe, "interval", minutes=60, id="alerts", coalesce=True, max_instances=1)
    _sched.start()
    log.info("scheduler started with %d jobs", len(_sched.get_jobs()))


def stop() -> None:
    global _sched
    if _sched:
        _sched.shutdown(wait=False)
        _sched = None
