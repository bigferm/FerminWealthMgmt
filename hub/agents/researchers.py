"""The always-on research desk. Each agent runs on a schedule and files notes to the database."""
import logging
import re
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from .. import config, db
from ..market import news, quotes
from . import llm, schedule

log = logging.getLogger(__name__)

HOUSE_RULES = (
    "You are part of a private research desk for one individual investor. Use web search for anything "
    "time-sensitive. Be concrete and skeptical; flag risks plainly. You never place trades.\n"
    "Sourcing: put a markdown link to the page right after every number or fact you looked up, and say "
    "how current it is when that matters, e.g. 'S&P 500 -1.0% ([Reuters](https://...), Dec 7 close)'. "
    "Mark your own estimates, opinions and forecasts with **[Guess]**. If you need something only the "
    "investor can tell you, add a line starting with **[Ask]**.\n"
    "Times: give event times in Eastern and Central, e.g. '2:00 p.m. ET / 1:00 p.m. CT'.\n"
    "Format: 3-5 sections, each starting with '## ' and a short title, then 4-10 lines of markdown. "
    "Put tags on the last line of each section as 'Tags: tag1, tag2'. Do not add a disclaimer; the "
    "app shows one."
)

LINK_RE = re.compile(r"\]\((https?://[^)\s]+)\)")


def _profile() -> str:
    return f"About me: {config.INVESTOR_PROFILE}"


def _avoid_repeats(agent: str) -> str:
    titles = db.recent_titles(agent)
    if not titles:
        return ""
    return ("You covered these recently; do not repeat them unless something material changed: "
            + "; ".join(titles) + ".")


def _save_markdown(agent: "Agent", brief_id: int, markdown: str) -> str:
    """Write the brief to data/briefs, and append it to the Obsidian vault's daily note if set."""
    now = datetime.now(ZoneInfo(config.HUB_TZ))
    header = f"# {agent.label}, {now:%A %B %d, %Y %I:%M %p %Z}\n\n"
    config.BRIEFS_DIR.mkdir(parents=True, exist_ok=True)
    path = config.BRIEFS_DIR / f"{now:%Y-%m-%d-%H%M}-{agent.key}.md"
    path.write_text(header + markdown + "\n", encoding="utf-8")
    db.set_brief_file(brief_id, str(path))
    if config.VAULT_PATH:
        vault = Path(config.VAULT_PATH)
        if vault.is_dir():
            day = vault / "Research" / "Daily briefs" / f"{now:%Y-%m-%d}.md"
            day.parent.mkdir(parents=True, exist_ok=True)
            with day.open("a", encoding="utf-8") as f:
                f.write(("\n\n" if day.exists() and day.stat().st_size else "") + "#" + header + markdown + "\n")
        else:
            log.warning("VAULT_PATH %s is not a folder; skipping vault copy", vault)
    return str(path)


def _portfolio_context() -> str:
    from ..portfolio import summary  # late import avoids a cycle
    s = summary()
    if not s["accounts"]:
        return ""
    alloc = ", ".join(f"{a['label']} {a['pct']:.0f}%" for a in s["allocation"])
    top = ", ".join(f"{h['symbol']} {h['weight']:.1f}%" for h in s["top_holdings"][:10])
    return f"Allocation: {alloc}. Top positions by weight: {top}."


class Agent:
    key = ""
    label = ""
    description = ""

    def prompt(self) -> str:
        raise NotImplementedError

    def demo_notes(self) -> list[tuple[str, str]]:
        return []

    def run(self) -> int:
        try:
            if llm.has_credentials():
                markdown = llm.research(HOUSE_RULES, self.prompt())
                mode, model = "live", config.AGENT_MODEL
            elif config.MODE == "demo":
                markdown = "\n\n".join(f"## {t}\n{b}" for t, b in self.demo_notes())
                mode, model = "demo", "demo"
            else:
                db.record_run(self.key, "needs setup", "Sign in to Claude to start research: run  ant auth login  (or add ANTHROPIC_API_KEY to .env)")
                return 0
            sections = llm.split_sections(markdown)
            brief_id = db.add_brief(self.key, markdown, sorted(set(LINK_RE.findall(markdown))), model)
            try:
                _save_markdown(self, brief_id, markdown)
            except OSError:
                log.exception("could not write brief file for %s", self.key)
            for title, body in sections:
                tags = []
                lines = body.splitlines()
                if lines and lines[-1].lower().startswith("tags:"):
                    tags = [t.strip() for t in lines[-1][5:].split(",") if t.strip()]
                    body = "\n".join(lines[:-1]).strip()
                db.add_note(self.key, title, body, tags, brief_id)
            db.record_run(self.key, "ok", f"{len(sections)} notes, {mode}")
            return len(sections)
        except Exception as exc:
            log.exception("agent %s failed", self.key)
            db.record_run(self.key, "error", str(exc)[:300])
            return 0


class InvestingAgent(Agent):
    key = "investing"
    label = "Long-Term Investing Desk"
    description = "Durable ideas, rebalancing flags and thesis checks against your portfolio."

    def prompt(self) -> str:
        portfolio = _portfolio_context()
        check = ("(3) any concentration or rebalancing concern in my portfolio above. "
                 if portfolio else
                 "(3) no accounts are connected yet, so do NOT comment on my holdings; instead give one "
                 "simple step toward a starter retirement setup. ")
        return (f"Today is {date.today():%B %d, %Y}. {_profile()}\n"
                f"My portfolio: {portfolio or 'no accounts connected yet'}\n"
                "Research and write: (1) one or two long-term (3-10+ year) investment ideas; "
                "(2) one tax-advantaged angle (Roth IRA, 401(k), HSA) with this year's limits and deadlines; "
                + check +
                "For each idea use bold labels **Thesis**, **How**, **Risks**, **What breaks it**, with "
                "valuation context. Prefer diversified, low-cost funds over single stocks unless the case is "
                "unusually strong.\n" + _avoid_repeats(self.key))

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


class HustleAgent(Agent):
    key = "hustle"
    label = "Side-Income Scout"
    description = "Practical ways to earn extra money: bonuses, gigs, small online businesses."

    def prompt(self) -> str:
        return (f"Today is {date.today():%B %d, %Y}. {_profile()}\n"
                "Find 4 current, legitimate ways for me to earn extra money that fit in 10 hours a week. "
                "Mix: a bank/brokerage sign-up bonus that is live now, a skill-based freelance or gig angle, "
                "a low-cost online side business, and one cash-yield move (high-yield savings, T-bills). "
                "Put them in one markdown table with columns Idea | Realistic upside | Hours | Deadline | "
                "The catch, link each idea to its source, then one short section per idea with how to start. "
                "Drop any offer whose deadline has passed or that needs far more money than a student has. "
                "Skip anything that looks like a scam, MLM or gambling.\n" + _avoid_repeats(self.key))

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
    label = "Market Briefing"
    description = "What moved, why it matters, and what to watch next."

    def prompt(self) -> str:
        idx = ", ".join(f"{q['name']} {q['change_pct']:+.2f}%" for q in quotes.indices())
        heads = "\n".join(f"- {h['title']} ({h['source']})" for h in news.headlines(15))
        return (f"Today is {date.today():%B %d, %Y}. Index moves: {idx}.\nHeadlines:\n{heads}\n\n"
                f"My watchlist: {', '.join(config.WATCHLIST)}. {_profile()}\n"
                "Write a sharp market briefing with these sections: '## Market moves' (what drove the tape, "
                "with a small table of index, yield, oil, gold and bitcoin moves); '## Watchlist' (only "
                "names that moved or have news); '## Watch next' (the 2-4 catalysts this week with dates "
                "and ET/CT times: earnings, Fed, data releases); '## Trade setups' (at most two short-term "
                "ideas, each marked **[Guess]**, with entry, target, stop and the loss if the stop hits as "
                "a % of the position; say plainly that most short-term trades lose and these are for a small "
                "slice of the portfolio only).\n" + _avoid_repeats(self.key))

    def demo_notes(self):
        return [
            ("Tape: tech leads, yields ease", "Growth outperformed as the 10-year yield slipped. Semis did "
             "the heavy lifting; defensives lagged.\nTags: macro, tech"),
            ("Watch this week", "CPI on Wednesday, FOMC minutes Thursday, and a cluster of software "
             "earnings after the close Thursday.\nTags: calendar"),
        ]


def slots(key: str) -> list[schedule.Slot]:
    return schedule.parse(config.AGENT_SCHEDULES[key])


def schedule_label(key: str) -> str:
    return schedule.describe(slots(key), ZoneInfo(config.MARKET_TZ), ZoneInfo(config.HUB_TZ))


def next_run(key: str) -> str:
    return schedule.next_due(slots(key), ZoneInfo(config.MARKET_TZ)).isoformat(timespec="minutes")


def overdue(key: str, last_run: str | None) -> bool:
    """True when a scheduled run was missed (hub closed) or the agent never ran."""
    if not last_run:
        return True
    due = schedule.last_due(slots(key), ZoneInfo(config.MARKET_TZ))
    return due is not None and datetime.fromisoformat(last_run) < due


AGENTS: dict[str, Agent] = {a.key: a for a in (InvestingAgent(), HustleAgent(), MarketBriefAgent())}
SAMPLE_TITLES = [t for a in AGENTS.values() for t, _ in a.demo_notes()]


def status() -> list[dict]:
    runs = db.runs()
    # without Claude credentials (and outside demo) nothing can run, so say that up front
    unready = config.MODE != "demo" and not llm.has_credentials()
    return [{"key": a.key, "label": a.label, "description": a.description,
             "schedule": schedule_label(a.key),
             "next_run": next_run(a.key),
             "last_run": runs.get(a.key, {}).get("last_run"),
             "status": "needs setup" if unready else runs.get(a.key, {}).get("status", "never run"),
             "message": runs.get(a.key, {}).get("message", "")} for a in AGENTS.values()]
