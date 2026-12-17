"""Workflows: analyst playbooks from Claude for Financial Services, run on demand for one investor.

Each workflow is a playbook (hub/playbooks/*.md, Apache 2.0) plus what Ferminal knows: the portfolio
in percentages, the position, and the company's 10-K figures from EDGAR. Claude follows the playbook
with web search and the report lands in Research as one note.
"""
import json
import logging
import re
import threading
from datetime import date
from pathlib import Path

from . import db
from .agents import llm
from .agents.researchers import DESK, WRITING, _portfolio_context

log = logging.getLogger(__name__)
PLAYBOOKS = Path(__file__).parent / "playbooks"
AGENT = "workflows"  # notes from workflows file under this agent key
TICKER = re.compile(r"^[A-Z][A-Z0-9.\-]{0,9}$")

# key: (label, playbook, input kind, what it does, the ask)
WORKFLOWS = {
    "review": ("Portfolio review", "client-review", None,
               "A quarterly-style review of your own accounts: what drove returns, drift from a sensible target, and the actions to take.",
               "Run a portfolio review of my accounts as if I were the client. Use a target allocation suited to a long-term, "
               "growth-oriented investor in his twenties unless my holdings say otherwise, and state the target you used."),
    "thesis": ("Thesis check", "thesis-tracker", "ticker",
               "Writes or re-checks the thesis on a position: pillars, what would break it, a scorecard and upcoming catalysts.",
               "Build the thesis for my position in {s} (or the case for opening one if I don't hold it), then score each "
               "pillar against the latest results and news. Give a conviction level and say what would make me exit."),
    "preview": ("Earnings preview", "earnings-preview", "ticker",
                "Before a company reports: consensus, the metrics that will move the stock, and bull, base and bear cases.",
                "Write an earnings preview for {s}'s next report."),
    "earnings": ("Earnings review", "earnings-analysis", "ticker",
                 "After a company reports: beat or miss with the numbers, what changed, and whether the thesis still holds.",
                 "Write an earnings update on {s}'s most recent quarterly report. Keep it to the summary tables and analysis; no charts."),
    "dcf": ("DCF valuation", "dcf-model", "ticker",
            "What the business is worth from its cash flows: projections, WACC, terminal value and a sensitivity grid.",
            "Value {s} with a DCF. Show the projection table, the WACC build, the terminal value, the bridge to a value per "
            "share and one WACC vs terminal growth sensitivity grid as markdown tables, with bear, base and bull cases."),
    "competitors": ("Competitors", "competitive-analysis", "ticker",
                    "Who {s} competes with, how they compare on the metrics that matter, and where the moat is weakest.",
                    "Map {s}'s competitive landscape: market context, the peer set, a comparison table on the metrics that define "
                    "the industry, and the synthesis. Write it as a report, not a deck."),
    "catalysts": ("Catalyst calendar", "catalyst-calendar", None,
                  "Dated events in the next 30 days that could move what you own or watch: earnings, Fed, data, company events.",
                  "Build a catalyst calendar for the next 30 days covering my holdings and watchlist, plus the macro dates. "
                  "Then the weekly preview for this week."),
    "ideas": ("Idea screen", "idea-generation", "text",
              "Five long ideas for a theme or style you name, each with its numbers against peers and what would make it wrong.",
              "Find 5 long ideas for: {s}. Favor names that fill a gap in my portfolio rather than add to what I already hold."),
    "sector": ("Sector overview", "sector-overview", "text",
               "How an industry works, who leads it, how it is valued and where an investor should look.",
               "Write a sector overview of: {s}."),
}

ADAPTER = (
    "The method below comes from a professional analyst playbook written for firms with Excel, Word, PowerPoint and paid "
    "data terminals. Here you have web search only, and you write for one individual who invests for the long term. "
    "Follow its analysis steps, tables and checks. Skip steps that build files, charts, decks or emails, and never ask "
    "questions: answer them yourself from the context given and state the assumption in one line. Use public sources "
    "(SEC EDGAR, company investor relations, earnings releases and call transcripts, reputable financial press) and date "
    "every estimate. Ferminal's 10-K figures, when given, come straight from EDGAR: use them before other sources.\n"
    "Output one markdown report: a first line that states the main finding, then sections that start with '## ', "
    "markdown tables where the playbook asks for them, and a last section '## Next step' with one thing he can do today.\n"
)
_running: set[str] = set()


def _playbook(name: str) -> str:
    text = (PLAYBOOKS / f"{name}.md").read_text(encoding="utf-8")
    return re.sub(r"\A---\n.*?\n---\n", "", text, flags=re.S).strip()  # front matter is for skill loaders


def system_prompt(key: str) -> str:
    return f"{DESK}{WRITING}{ADAPTER}\n# Playbook\n\n{_playbook(WORKFLOWS[key][1])}"


def _position(sym: str) -> str:
    from .portfolio import summary
    h = next((h for h in summary()["top_holdings"] if h["symbol"] == sym), None)
    if not h:
        return f"I don't hold {sym}."
    return f"I hold {sym}: {h['weight']:.1f}% of the portfolio, {h['gain_pct']:+.1f}% total gain, in {', '.join(h['accounts'])}."


def _filings(sym: str) -> str:
    from . import filings
    try:
        d = filings.analyze(sym)
    except Exception as exc:  # funds, crypto and offline runs have no 10-K figures
        log.info("no filings for %s: %s", sym, exc)
        return ""
    keep = ("fy", "end", "revenue", "operating_income", "net_income", "eps", "shares", "cash", "debt", "cfo", "capex", "fcf")
    years = [{**{k: y[k] for k in keep}, "ratios": y["ratios"]} for y in d["years"][:3]]
    facts = {"name": d["name"], "years": years, "growth": d["growth"], "valuation": d["valuation"], "verdict": d["verdict"]["summary"]}
    return f"Ferminal's 10-K figures for {sym} (USD, SEC EDGAR):\n{json.dumps(facts, default=str)}"


def prompt(key: str, subject: str | None) -> str:
    label, _, kind, _, ask = WORKFLOWS[key]
    parts = [f"Today is {date.today():%B %d, %Y}.", ask.format(s=subject or ""),
             f"My portfolio: {_portfolio_context() or 'no accounts connected yet'}"]
    if kind == "ticker":
        parts += [_position(subject), _filings(subject)]
    if key == "catalysts":
        from . import config
        parts.append(f"My watchlist: {', '.join(config.WATCHLIST)}.")
    return "\n\n".join(p for p in parts if p)


def clean_subject(key: str, subject: str | None) -> str | None:
    kind = WORKFLOWS[key][2]
    s = (subject or "").strip()
    if kind is None:
        return None
    if kind == "ticker":
        s = s.upper().lstrip("$")
        if not TICKER.match(s):
            raise ValueError("Enter a ticker, like AAPL")
        return s
    s = re.sub(r"\s+", " ", s)
    if not 2 <= len(s) <= 120:
        raise ValueError("Describe it in 2 to 120 characters")
    return s


def start(key: str, subject: str | None) -> str | None:
    """Validate, then run in the background. Raises KeyError, ValueError or RuntimeError."""
    label = WORKFLOWS[key][0]
    subject = clean_subject(key, subject)
    if not llm.has_credentials():
        raise RuntimeError("Sign in to Claude first: run  ant auth login")
    if key in _running:
        raise RuntimeError(f"{label} is already running")
    _running.add(key)
    db.record_run(f"wf:{key}", "running", subject or "")
    threading.Thread(target=run, args=(key, subject), daemon=True).start()
    return subject


def run(key: str, subject: str | None) -> int | None:
    label = WORKFLOWS[key][0]
    try:
        report = llm.research(system_prompt(key), prompt(key, subject), max_searches=12)
        if not report:
            raise RuntimeError("Claude returned an empty report")
        title = f"{label}: {subject}" if subject else f"{label}, {date.today():%b} {date.today().day}"
        note = db.add_note(AGENT, title, report, ["workflow", label.lower(), *([subject] if subject else [])])
        db.record_run(f"wf:{key}", "ok", subject or "")
        return note
    except Exception as exc:
        log.exception("workflow %s failed", key)
        db.record_run(f"wf:{key}", "error", str(exc)[:300])
        return None
    finally:
        _running.discard(key)


def status() -> list[dict]:
    runs = db.runs()
    ready = llm.has_credentials()
    out = []
    for key, (label, _, kind, desc, _) in WORKFLOWS.items():
        r = runs.get(f"wf:{key}", {})
        st, msg = r.get("status") or "never run", r.get("message", "")
        if st == "running" and key not in _running:  # the app closed mid-run
            st, msg = "error", "Stopped when Ferminal closed. Run it again."
        out.append({"key": key, "label": label, "input": kind, "description": desc.format(s="the company"),
                    "status": st if ready else "needs setup", "last_run": r.get("last_run"), "message": msg})
    return out
