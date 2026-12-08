"""When each research agent runs: market-clock times instead of fixed intervals.

A schedule is a string like "mon-fri@07:30, mon-fri@16:30" in the market time zone (Eastern).
The hub shows the same times in your own time zone (HUB_TZ, Central by default).
"""
from dataclasses import dataclass
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


@dataclass(frozen=True)
class Slot:
    days: tuple[int, ...]  # 0 = Monday
    hour: int
    minute: int

    @property
    def cron_days(self) -> str:
        return ",".join(DAYS[d] for d in self.days)


def _parse_days(text: str) -> tuple[int, ...]:
    out: list[int] = []
    for part in text.lower().split("+"):
        part = part.strip()
        if part in ("daily", "*"):
            out.extend(range(7))
        elif "-" in part:
            a, b = (DAYS.index(p.strip()[:3]) for p in part.split("-"))
            out.extend(range(a, b + 1) if a <= b else [*range(a, 7), *range(0, b + 1)])
        else:
            out.append(DAYS.index(part[:3]))
    return tuple(sorted(set(out)))


def parse(spec: str) -> list[Slot]:
    """'mon-fri@07:30, sun@18:00' -> slots. Raises ValueError on a bad spec."""
    slots = []
    for item in spec.split(","):
        item = item.strip()
        if not item:
            continue
        days, _, clock = item.partition("@")
        hh, _, mm = clock.strip().partition(":")
        hour, minute = int(hh), int(mm or 0)
        if not (0 <= hour < 24 and 0 <= minute < 60):
            raise ValueError(f"bad time in schedule: {item!r}")
        slots.append(Slot(_parse_days(days), hour, minute))
    if not slots:
        raise ValueError("empty schedule")
    return slots


def last_due(slots: list[Slot], tz: ZoneInfo, now: datetime | None = None) -> datetime | None:
    """The most recent scheduled time at or before now (within the past 8 days)."""
    now = (now or datetime.now(tz)).astimezone(tz)
    best = None
    for back in range(8):
        day = (now - timedelta(days=back)).date()
        for s in slots:
            if day.weekday() not in s.days:
                continue
            at = datetime(day.year, day.month, day.day, s.hour, s.minute, tzinfo=tz)
            if at <= now and (best is None or at > best):
                best = at
        if best:
            return best
    return best


def next_due(slots: list[Slot], tz: ZoneInfo, now: datetime | None = None) -> datetime:
    now = (now or datetime.now(tz)).astimezone(tz)
    best = None
    for ahead in range(8):
        day = (now + timedelta(days=ahead)).date()
        for s in slots:
            if day.weekday() not in s.days:
                continue
            at = datetime(day.year, day.month, day.day, s.hour, s.minute, tzinfo=tz)
            if at > now and (best is None or at < best):
                best = at
        if best:
            return best
    raise ValueError("schedule never fires")


def describe(slots: list[Slot], market_tz: ZoneInfo, local_tz: ZoneInfo) -> str:
    """Human label in the local time zone, e.g. 'Mon-Fri 6:30 AM & 3:30 PM CT'."""
    groups: dict[str, list[str]] = {}
    ref = datetime.now(market_tz)
    for s in slots:
        at = ref.replace(hour=s.hour, minute=s.minute, second=0, microsecond=0).astimezone(local_tz)
        if s.days == tuple(range(7)):
            label = "Daily"
        elif s.days == tuple(range(5)):
            label = "Mon-Fri"
        else:
            label = "/".join(DAYS[d].title() for d in s.days)
        groups.setdefault(label, []).append(at.strftime("%I:%M %p").lstrip("0"))
    zone = datetime.now(local_tz).strftime("%Z")
    return "; ".join(f"{days} {' & '.join(times)}" for days, times in groups.items()) + f" {zone}"
