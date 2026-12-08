"""Background jobs: research agents and daily net-worth snapshots."""
import logging

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger

from . import config, portfolio
from .agents.researchers import AGENTS, slots

log = logging.getLogger(__name__)
_sched: BackgroundScheduler | None = None


def start() -> None:
    global _sched
    if _sched or not config.SCHEDULER_ENABLED:
        return
    _sched = BackgroundScheduler(timezone="UTC")
    for key, agent in AGENTS.items():
        for i, s in enumerate(slots(key)):
            # misfire grace: if the PC was asleep at the scheduled time, still run within 3 hours
            _sched.add_job(agent.run, CronTrigger(day_of_week=s.cron_days, hour=s.hour, minute=s.minute,
                                                  timezone=config.MARKET_TZ),
                           id=f"agent-{key}-{i}", coalesce=True, max_instances=1, misfire_grace_time=3 * 3600)
    _sched.add_job(lambda: (portfolio.refresh(), portfolio.snapshot()), "interval", hours=6,
                   id="snapshot", coalesce=True)
    _sched.start()
    log.info("scheduler started with %d jobs", len(_sched.get_jobs()))


def stop() -> None:
    global _sched
    if _sched:
        _sched.shutdown(wait=False)
        _sched = None
