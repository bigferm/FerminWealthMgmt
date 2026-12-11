"""Price history with gaps: Yahoo marks a missing close as NaN, which JSON cannot carry."""
import json
import math
from datetime import datetime

from hub.market import quotes


class _Frame:
    """Just enough of a pandas DataFrame for quotes.history: .empty and .iterrows()."""
    def __init__(self, rows):
        self.rows = rows
        self.empty = not rows

    def iterrows(self):
        return iter(self.rows)


class _FakeYF:
    def __init__(self, frame):
        self.frame = frame

    def Ticker(self, symbol):
        frame = self.frame
        return type("T", (), {"history": lambda self, period, interval: frame})()


def test_history_skips_nan_closes(monkeypatch):
    frame = _Frame([(datetime(2026, 9, d), {"Close": c, "Volume": v})
                    for d, c, v in [(1, 180.0, 100), (2, math.nan, 200), (3, 182.5, math.nan), (4, 183.0, 400)]])
    monkeypatch.setattr(quotes, "_yf", lambda: _FakeYF(frame))
    rows = quotes.history("NANTEST", "3mo")
    assert [r["close"] for r in rows] == [180.0, 182.5, 183.0]
    assert rows[1]["volume"] == 0
    json.dumps(rows, allow_nan=False)  # what the API does when it answers
