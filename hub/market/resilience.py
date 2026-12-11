"""Circuit breaker and hard-timeout helpers for flaky upstreams (Yahoo, RSS)."""
import threading
import time
from typing import Callable

CLOSED, OPEN, HALF_OPEN = "closed", "open", "half_open"


class CircuitBreaker:
    """closed -> (N consecutive failures) -> open -> (cooldown) -> half_open -> success: closed
    / failure: open again with the cooldown doubled up to `cooldown_max`. Thread-safe.
    In half_open exactly one caller is allowed through as the probe."""

    def __init__(self, name: str, threshold: int = 3, cooldown: float = 60.0,
                 cooldown_max: float = 600.0, clock: Callable[[], float] = time.monotonic):
        self.name, self.threshold = name, max(1, threshold)
        self.base_cooldown, self.cooldown_max = cooldown, max(cooldown, cooldown_max)
        self._clock = clock
        self._lock = threading.Lock()
        self.reset()

    def reset(self) -> None:
        with self._lock:
            self._state = CLOSED
            self._failures = 0
            self._cooldown = self.base_cooldown
            self._opened_at = 0.0
            self._probing = False
            self.last_error = ""
            self.last_success_ts: float | None = None   # wall clock
            self.last_failure_ts: float | None = None
            self.opened_count = 0

    def _state_now(self) -> str:
        if self._state == OPEN and self._clock() - self._opened_at >= self._cooldown:
            self._state, self._probing = HALF_OPEN, False
        return self._state

    @property
    def state(self) -> str:
        with self._lock:
            return self._state_now()

    def allow(self) -> bool:
        with self._lock:
            st = self._state_now()
            if st == CLOSED:
                return True
            if st == HALF_OPEN and not self._probing:
                self._probing = True
                return True
            return False

    def record_success(self) -> None:
        with self._lock:
            self._state, self._failures, self._probing = CLOSED, 0, False
            self._cooldown = self.base_cooldown
            self.last_success_ts = time.time()

    def record_failure(self, error: str = "") -> None:
        with self._lock:
            st = self._state_now()
            self.last_error, self.last_failure_ts = str(error)[:200], time.time()
            self._failures += 1
            if st == HALF_OPEN:
                self._cooldown = min(self._cooldown * 2, self.cooldown_max)
                self._trip()
            elif st == CLOSED and self._failures >= self.threshold:
                self._trip()

    def release(self) -> None:
        """A half-open probe ended with no verdict; let the next caller probe."""
        with self._lock:
            self._probing = False

    def _trip(self) -> None:
        self._state, self._opened_at, self._probing = OPEN, self._clock(), False
        self.opened_count += 1

    def snapshot(self) -> dict:
        with self._lock:
            st = self._state_now()
            retry = max(0.0, self._cooldown - (self._clock() - self._opened_at)) if st == OPEN else 0.0
            return {"name": self.name, "state": st, "consecutive_failures": self._failures,
                    "cooldown_s": self._cooldown, "retry_in_s": round(retry, 1),
                    "opened_count": self.opened_count, "last_error": self.last_error,
                    "last_success_ts": self.last_success_ts, "last_failure_ts": self.last_failure_ts}


def run_parallel(tasks: dict, timeout: float) -> tuple[dict, dict, set]:
    """Run {key: zero-arg callable} in daemon threads under one shared deadline.
    Returns (results, errors, timed_out_keys). Timed-out threads are abandoned, never joined."""
    results: dict = {}
    errors: dict = {}

    def work(key, fn):
        try:
            results[key] = fn()
        except BaseException as exc:  # noqa: BLE001 - reported via errors
            errors[key] = exc

    threads = {}
    for key, fn in tasks.items():
        t = threading.Thread(target=work, args=(key, fn), daemon=True, name=f"market-{key}")
        t.start()
        threads[key] = t
    deadline = time.monotonic() + timeout
    for t in threads.values():
        t.join(max(0.0, deadline - time.monotonic()))
    timed_out = {k for k, t in threads.items() if t.is_alive()}
    return dict(results), dict(errors), timed_out


def call_with_timeout(fn: Callable, timeout: float):
    """Run fn() with a hard cap; raises TimeoutError (the worker thread is abandoned)."""
    res, err, late = run_parallel({"call": fn}, timeout)
    if late:
        raise TimeoutError(f"upstream call exceeded {timeout:.1f}s")
    if err:
        raise err["call"]
    return res["call"]
