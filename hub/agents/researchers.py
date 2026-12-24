"""The always-on research desk. Each agent runs on a schedule and files notes to the database."""
import logging
import re
from datetime import date

from .. import config, db, picks
from ..market import news, quotes
from . import llm

log = logging.getLogger(__name__)
PICK_LINE = re.compile(r"^\W*(Pick|Close): *\W*([A-Z][A-Z0-9.\-]{0,9})\b", re.M)

DESK = (
    "You are part of a private research desk for one individual investor. Use web search for anything "
    "time-sensitive and name your sources inline. Be concrete and skeptical; flag risks plainly. "
    "This is research, not personalized financial advice, and you never place trades.\n"
)
WRITING = (
    "How to write: open each section with the finding itself. Back claims with a figure, ticker, date, price "
    "or named source instead of an adjective; if a number you need isn't available, say so rather than estimate "
    "it silently. Section titles name the content (\"NVDA at 18% of the portfolio\", not \"Why this matters\"). "
    "Plain words: no delve, landscape, navigate, robust, pivotal or game-changer, and no "
    "\"it's worth noting\". No \"it's not X, it's Y\" contrasts, no strings of three adjectives, no em dashes, "
    "no closing summary or moral; end each section on its most concrete point.\n"
)
HOUSE_RULES = DESK + WRITING + (
    "Format: 2-5 sections, each starting with '## ' and its title, then as many markdown lines as it needs "
    "(usually 2-10; sections don't have to match in length). "
    "Put tags on the last line of each section as 'Tags: tag1, tag2'."
)


def _portfolio_context() -> str:
    from ..portfolio import summary  # late import avoids a cycle
    s = summary()
    if not s["accounts"]:
        return ""
    alloc = ", ".join(f"{a['label']} {a['pct']:.0f}%" for a in s["allocation"])
    top = ", ".join(f"{h['symbol']} {h['weight']:.1f}%" for h in s["top_holdings"][:10])
    from ..advisor import context_for_agents
    return f"Allocation: {alloc}. Top positions by weight: {top}. {context_for_agents()}"


class Agent:
    key = ""
    label = ""
    description = ""

    def prompt(self) -> str:
        raise NotImplementedError

    def demo_notes(self) -> list[tuple[str, str]]:
        return []

    def filed(self, body: str) -> None:
        """Called with each section once it is saved as a note."""

    def run(self) -> int:
        try:
            if llm.has_credentials():
                sections = llm.split_sections(llm.research(HOUSE_RULES, self.prompt()))
                mode = "live"
            elif config.MODE == "demo":
                sections = self.demo_notes()
                mode = "demo"
            else:
                db.record_run(self.key, "needs setup", "Sign in to Claude to start research: run  ant auth login  (or add ANTHROPIC_API_KEY to .env)")
                return 0
            for title, body in sections:
                tags = []
                lines = body.splitlines()
                if lines and lines[-1].lower().startswith("tags:"):
                    tags = [t.strip() for t in lines[-1][5:].split(",") if t.strip()]
                    body = "\n".join(lines[:-1]).strip()
                db.add_note(self.key, title, body, tags)
                self.filed(body)
            db.record_run(self.key, "ok", f"{len(sections)} notes, {mode}")
            return len(sections)
        except Exception as exc:
            log.exception("agent %s failed", self.key)
            db.record_run(self.key, "error", str(exc)[:300])
            return 0


class InvestingAgent(Agent):
    key = "investing"
    label = "Investing"
    description = "Three-to-ten-year ideas with what would break them, plus concentration and rebalancing checks on your portfolio."

    def prompt(self) -> str:
        return (f"Today is {date.today():%B %d, %Y}. My portfolio: {_portfolio_context() or 'no accounts connected yet'}\n"
                "Research and write: (1) one or two long-term (3-10 year) investment ideas with a thesis, "
                "valuation context and what would break the thesis; (2) any concentration or rebalancing "
                "concern in my portfolio, checking Ferminal's moves above and saying where you disagree; (3) one fund or stock that "
                "fills the biggest exposure gap named above, with its ticker and expense ratio.\n"
                "Ferminal scores your picks on paper against the same dollars in SPY. Open paper picks: "
                f"{', '.join(sorted(picks.open_paper())) or 'none'}. If one idea is strong enough that you expect it to beat SPY "
                "over years, add a line 'Pick: TICKER' to its section, at most one per report; most reports should have none. "
                "If an open pick's thesis has broken, write a section saying why with a line 'Close: TICKER'.")

    def filed(self, body: str) -> None:
        if llm.has_credentials():  # sample notes never reach the scoreboard
            for verb, sym in PICK_LINE.findall(body):
                try:
                    picks.add([{"symbol": sym, "side": "buy" if verb == "Pick" else "sell", "reason": body}])
                except ValueError as exc:
                    log.info("pick not logged: %s", exc)

    def demo_notes(self):
        return [
            ("Concentration check: AI semis", "NVDA plus PLTR make up a large share of the taxable "
             "Robinhood account. Consider trimming into strength or directing new money to broad index "
             "funds until single-name exposure is under ~10%.\nTags: rebalance, risk"),
            ("Idea: Healthcare as a laggard sector", "Large-cap healthcare has trailed the index for two "
             "years while earnings held up. An equal-weight healthcare ETF offers diversified exposure "
             "at a below-market multiple. Thesis breaks if drug-pricing policy tightens sharply.\nTags: idea, etf, healthcare"),
            ("Max the Roth before Dec 31", "Annual IRA contributions for this tax year can be made until "
             "the filing deadline, but automating monthly buys of VOO/SCHD smooths entry.\nTags: tax, retirement"),
        ]


PROFILE_KEY = "side_income_profile"  # what the user wrote about themselves on the Side income card


class HustleAgent(Agent):
    key = "hustle"
    label = "Side income"
    description = "Four ways to earn extra money this month, each with its dollar upside, time cost and catch."

    def prompt(self) -> str:
        me = db.get_meta(PROFILE_KEY)
        return (f"Today is {date.today():%B %d, %Y}. Find 4 current, legitimate ways for one person in the "
                f"US to earn extra money this month. {f'Who I am: {me}. ' if me else ''}Mix: a bank/brokerage sign-up bonus that is live now, a "
                "skill-based freelance or gig angle, a low-cost online side business, and one cash-yield "
                "move (high-yield savings, T-bills, rewards). For each give realistic $ upside, time cost, "
                "and the catch. Skip anything that looks like a scam, MLM or gambling.")

    def demo_notes(self):
        return [
            ("Brokerage transfer bonuses", "Several brokers pay 1-3% on transferred assets with a 12-month "
             "hold. On a $50k transfer that is $500-$1,500 for an afternoon of paperwork. Catch: lockup "
             "period and possible transfer fees (often reimbursed).\nTags: bonus, quick-win"),
            ("Park idle cash in T-bills", "Checking balances above one month of spending earn little. "
             "4-week T-bills or a money-market fund keep cash liquid and earn the short rate, state-tax free "
             "for T-bills.\nTags: cash, yield"),
            ("Sell a skill on Upwork/Fiverr", "Spreadsheet automation, resume rewrites and AI-workflow setup "
             "are in demand; $40-$90/hr is realistic for a first few reviews. Catch: platform fees ~10-20%.\nTags: freelance"),
            ("Resell local deals", "Facebook Marketplace furniture and electronics flips can net $50-$200 "
             "per weekend. Catch: time and space; stick to items you can test on pickup.\nTags: resale"),
        ]


class MarketBriefAgent(Agent):
    key = "brief"
    label = "Market brief"
    description = "What drove the indexes today, news touching your watchlist, and this week's earnings, Fed and data dates."

    def prompt(self) -> str:
        idx = ", ".join(f"{q['name']} {q['change_pct']:+.2f}%" for q in quotes.indices())
        heads = "\n".join(f"- {h['title']} ({h['source']})" for h in news.headlines(15))
        return (f"Today is {date.today():%B %d, %Y}. Index moves: {idx}.\nHeadlines:\n{heads}\n\n"
                f"My watchlist: {', '.join(config.WATCHLIST)}.\nWrite a sharp market briefing: what drove "
                "the tape, anything that matters for my watchlist, and the 2-3 catalysts to watch this week "
                "(earnings, Fed, data releases).")

    def demo_notes(self):
        return [
            ("Tape: tech leads, yields ease", "Growth outperformed as the 10-year yield slipped. Semiconductors "
             "led the gain; defensives lagged.\nTags: macro, tech"),
            ("Watch this week", "CPI on Wednesday, FOMC minutes Thursday, and a cluster of software "
             "earnings after the close Thursday.\nTags: calendar"),
        ]


AGENTS: dict[str, Agent] = {a.key: a for a in (InvestingAgent(), HustleAgent(), MarketBriefAgent())}
SAMPLE_TITLES = [t for a in AGENTS.values() for t, _ in a.demo_notes()]


DESK_KEY = "desk"  # notes posted from outside (Claude Code with the Robinhood MCP); not a scheduled agent


def status() -> list[dict]:
    runs = db.runs()
    # without Claude credentials (and outside demo) nothing can run, so say that up front
    unready = config.MODE != "demo" and not llm.has_credentials()
    return [{"key": a.key, "label": a.label, "description": a.description,
             "interval_min": config.AGENT_INTERVALS.get(a.key),
             "last_run": runs.get(a.key, {}).get("last_run"),
             "status": "needs setup" if unready else runs.get(a.key, {}).get("status", "never run"),
             "message": runs.get(a.key, {}).get("message", "")} for a in AGENTS.values()]


DESK_CARD = {"key": DESK_KEY, "label": "Robinhood desk", "external": True, "interval_min": None,
             "description": "Research and alerts posted by Claude Code from your Robinhood data, read-only. It runs when you open a Claude Code session, not on a schedule.",
             "last_run": None, "status": "external", "message": ""}
