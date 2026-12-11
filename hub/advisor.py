"""Deterministic, offline money-making advisor.

`advise(summary, profile)` turns portfolio.summary() (real or demo) plus a small profile into ranked
"plays" with dollar estimates, a Wealth Score and a monthly plan. No network, no LLM, no randomness.
Educational only: nothing here is personalised financial, tax or legal advice.
"""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import date

DISCLAIMER = (
    "Educational information only, not financial, tax, investment or legal advice. Estimates are "
    "rule-based projections from your connected data and the editable assumptions below, not "
    "guarantees. Rates and limits are assumptions as of the date shown; verify live figures with "
    "the institution or the IRS before acting. Consider a licensed professional for your situation."
)

# --------------------------------------------------------------------------------------------
# ASSUMPTIONS: every rate, limit and benchmark lives here. NONE of these are live quotes.
# They are plausible placeholders as of RATES_AS_OF; edit them (or override via a profile)
# and always verify against the real product page / IRS publication before acting.
# --------------------------------------------------------------------------------------------
RATES_AS_OF = "2026-12-11"
ASSUMPTIONS = {
    "hysa_apy": 0.040,             # typical high-yield savings APY (assumption)
    "tbill_apy": 0.040,            # short Treasury bill yield (assumption)
    "mmf_apy": 0.040,              # money-market fund 7-day yield (assumption)
    "checking_apy": 0.001,         # big-bank checking (assumption)
    "brokerage_cash_apy": 0.005,   # un-swept brokerage cash (assumption)
    "equity_return": 0.070,        # long-run nominal stock return used for opportunity cost
    "credit_card_apr": 0.220,      # default card APR if the profile gives none
    "other_debt_apr": 0.070,       # default APR for non-card negative accounts
    "ltcg_rate": 0.15,             # long-term capital gains / qualified dividend rate
    "fica_rate": 0.0765,           # payroll tax saved on payroll-deducted HSA contributions
    "loss_deduction_cap": 3000,    # net capital loss deductible against ordinary income / year
    "ira_limit": 7500,             # IRA contribution limit (verify with IRS)
    "ira_catchup": 1100,           # age 50+ IRA catch-up (verify)
    "k401_limit": 24500,           # 401(k) employee deferral limit (verify)
    "k401_catchup": 8000,          # age 50+ 401(k) catch-up (verify)
    "hsa_limit_self": 4400,        # HSA self-only limit (verify)
    "hsa_limit_family": 8750,      # HSA family limit (verify)
    "hsa_catchup": 1000,           # age 55+ HSA catch-up
    "roth_phaseout_start": 153000, # single-filer Roth IRA phase-out start (verify; MFJ differs)
    "mortgage_rate": 0.0625,       # prevailing 30y mortgage rate for refi comparison (assumption)
    "refi_min_spread": 0.0075,     # rate improvement needed to make a refi worth examining
    "insurance_savings_pct": 0.10, # median saving from re-shopping auto/home insurance (assumption)
    "default_insurance_premium": 2400,  # used when the profile has no premium (flagged as assumed)
    "cashback_flat_best": 0.02,    # best flat cash-back card (assumption)
    "cashback_category_best": 0.04,  # typical best bonus-category rate (assumption)
    "covered_call_premium": 0.06,  # annual premium yield on conservative OTM calls (assumption)
    "vol_drag_single_stock": 0.015,  # expected annual cost of unrewarded single-stock risk (assumption)
    "rebalance_bonus": 0.004,      # annual benefit of rebalancing back to target, on dollars moved
    "default_emergency_months": 6,
    "default_savings_target_pct": 20,
    "default_concentration_pct": 10,
    "signup_bonus_typical": 300,   # typical bank/brokerage bonus, MUST be verified live
    "weeks_per_year_worked": 46,
}

DEFAULT_PROFILE = {
    "annual_income": None,            # gross, dollars; inferred from deposits when None
    "age": 35,
    "risk_tolerance": "moderate",     # conservative | moderate | aggressive
    "side_hours_per_week": 5,
    "skills": [],                     # e.g. ["coding", "writing", "teaching"]
    "tax_bracket": 0.24,              # marginal federal rate
    "goals": [],                      # free text, e.g. ["house", "retire early"]
    "monthly_expenses": None,         # inferred from transactions when None
    "emergency_months": 6,
    "savings_target_pct": 20,
    "employer_match_pct": None,       # percent of salary the employer matches up to (e.g. 4)
    "employer_match_rate": 1.0,       # dollars matched per dollar contributed
    "k401_contrib_pct": None,         # your current deferral, percent of salary
    "k401_contributed_ytd": None,
    "ira_contributed_ytd": None,
    "hsa_eligible": False,
    "hsa_family": False,
    "hsa_contributed_ytd": None,
    "has_espp": False,
    "espp_discount_pct": 15,
    "espp_contrib_pct": 0,            # percent of salary currently going into the ESPP
    "has_rsu": False,
    "employer_stock_symbol": None,
    "target_mix": None,               # {"stocks": 70, "bonds": 20, "crypto": 3} (percent, invested only)
    "concentration_pct": 10,          # single-stock flag threshold, percent of invested
    "credit_limit": None,             # total revolving credit limit
    "card_apr": None,                 # fraction (0.22) or percent (22)
    "cashback_rate": 0.01,            # what your main card pays today
    "other_debts": [],                # [{"name": "Student loan", "balance": 18000, "apr": 0.065}]
    "mortgage_balance": None,
    "mortgage_rate": None,
    "insurance_premium_annual": None,
    "savings_apy": None,              # your actual savings APY if it is not high-yield
    "realized_gains_ytd": None,       # realised capital gains this tax year (for loss harvesting)
    "skip_bonuses": False,
}
_FRACTIONS = {"tax_bracket", "card_apr", "mortgage_rate", "cashback_rate", "savings_apy", "employer_match_rate"}
_RISK = ("conservative", "moderate", "aggressive")
_NUMERIC = {
    "annual_income": (0, 1e8), "age": (16, 110), "side_hours_per_week": (0, 80), "tax_bracket": (0, 0.6),
    "monthly_expenses": (0, 1e7), "emergency_months": (0, 36), "savings_target_pct": (0, 90),
    "employer_match_pct": (0, 100), "employer_match_rate": (0, 3), "k401_contrib_pct": (0, 100),
    "k401_contributed_ytd": (0, 1e6), "ira_contributed_ytd": (0, 1e6), "hsa_contributed_ytd": (0, 1e6),
    "espp_discount_pct": (0, 50), "espp_contrib_pct": (0, 100), "concentration_pct": (1, 100),
    "credit_limit": (0, 1e8), "card_apr": (0, 0.99), "cashback_rate": (0, 0.2), "mortgage_balance": (0, 1e8),
    "mortgage_rate": (0, 0.3), "insurance_premium_annual": (0, 1e6), "savings_apy": (0, 0.2),
    "realized_gains_ytd": (-1e8, 1e8),
}
_BOOLS = {"hsa_eligible", "hsa_family", "has_espp", "has_rsu", "skip_bonuses"}

RISK_MULT = {"low": 1.0, "med": 0.7, "high": 0.4}
EFFORT_OVERHEAD_MIN = 30  # setup/verification overhead added to every play when ranking

DIV_YIELDS = {"SCHD": 0.035, "VOO": 0.013, "SWPPX": 0.013, "SWTSX": 0.013, "SWISX": 0.030, "SPY": 0.013,
              "IVV": 0.013, "VTI": 0.013, "VYM": 0.028, "VNQ": 0.040, "BND": 0.037, "AGG": 0.037,
              "JEPI": 0.080, "O": 0.055, "AAPL": 0.004, "MSFT": 0.007, "GOOGL": 0.0045, "AMZN": 0.0,
              "NVDA": 0.0002, "TSLA": 0.0, "PLTR": 0.0, "SOFI": 0.0, "BTC": 0.0}
DEFAULT_YIELD_BY_CLASS = {"equity": 0.008, "etf": 0.015, "bond": 0.040, "crypto": 0.0, "option": 0.0, "cash": 0.0}
EXPENSE_RATIOS = {"VOO": 0.0003, "SWPPX": 0.0002, "SWTSX": 0.0003, "SWISX": 0.0006, "SCHD": 0.0006,
                  "SPY": 0.000945, "IVV": 0.0003, "VTI": 0.0003, "ITOT": 0.0003, "SPLG": 0.0002,
                  "FXAIX": 0.00015, "FSKAX": 0.00015, "VFIAX": 0.0004, "VTSAX": 0.0004, "QQQ": 0.0020,
                  "QQQM": 0.0015, "ARKK": 0.0075, "VXUS": 0.0005, "BND": 0.0003, "AGG": 0.0003}
OVERLAP_GROUPS = {
    "S&P 500": {"VOO", "SWPPX", "IVV", "SPY", "SPLG", "FXAIX", "VFIAX"},
    "US total market": {"VTI", "SWTSX", "ITOT", "FSKAX", "VTSAX"},
    "Nasdaq-100": {"QQQ", "QQQM"},
}
SIMILAR_FUND_FOR_TLH = "a similar-but-not-identical fund (different index provider), to avoid a wash sale"
TAX_INEFFICIENT_CLASSES = {"bond"}
TAX_INEFFICIENT_YIELD = 0.03   # holdings yielding >= this are better placed in tax-deferred accounts

DEFAULT_TARGET_MIX = {
    "conservative": {"stocks": 50, "bonds": 40, "crypto": 0},
    "moderate": {"stocks": 75, "bonds": 22, "crypto": 3},
    "aggressive": {"stocks": 90, "bonds": 5, "crypto": 5},
}
SPEND_BENCHMARKS = {"Dining": 0.08, "Shopping": 0.08, "Groceries": 0.12, "Transport": 0.08, "Gas": 0.05,
                    "Entertainment": 0.05, "Travel": 0.05, "Subscriptions": 0.03}
FIXED_CATEGORIES = {"Housing", "Utilities", "Income", "Insurance", "Taxes", "Transfer", "Debt"}
CASHBACK_CATEGORIES = {"Groceries", "Dining", "Gas", "Transport", "Travel"}
SUB_MIN_ANNUAL = 50.0

SIDE_INCOME_IDEAS = [
    {"id": "freelance-dev", "title": "Freelance software work", "skills": {"coding"}, "rate": (45, 120), "startup_hours": 8, "risk": "low", "ttc": "2-6 weeks"},
    {"id": "consulting", "title": "Expert consulting", "skills": {"finance", "sales", "coding", "consulting"}, "rate": (75, 200), "startup_hours": 10, "risk": "low", "ttc": "3-8 weeks"},
    {"id": "freelance-design", "title": "Freelance design", "skills": {"design"}, "rate": (30, 90), "startup_hours": 8, "risk": "low", "ttc": "2-6 weeks"},
    {"id": "freelance-writing", "title": "Freelance writing / copywriting", "skills": {"writing"}, "rate": (25, 80), "startup_hours": 6, "risk": "low", "ttc": "2-6 weeks"},
    {"id": "tutoring", "title": "Paid tutoring / coaching", "skills": {"teaching", "languages", "finance", "music", "fitness"}, "rate": (25, 70), "startup_hours": 3, "risk": "low", "ttc": "1-3 weeks"},
    {"id": "video-editing", "title": "Video editing for creators", "skills": {"video"}, "rate": (20, 60), "startup_hours": 6, "risk": "low", "ttc": "2-5 weeks"},
    {"id": "photography", "title": "Local photography gigs", "skills": {"photography"}, "rate": (25, 100), "startup_hours": 6, "risk": "low", "ttc": "2-6 weeks"},
    {"id": "handyman", "title": "Handyman / repair jobs", "skills": {"handy"}, "rate": (30, 75), "startup_hours": 3, "risk": "low", "ttc": "1-2 weeks"},
    {"id": "virtual-assistant", "title": "Virtual assistant / admin support", "skills": {"admin"}, "rate": (15, 35), "startup_hours": 3, "risk": "low", "ttc": "1-3 weeks"},
    {"id": "digital-products", "title": "Digital products (templates, courses)", "skills": {"design", "writing", "coding", "teaching"}, "rate": (5, 40), "startup_hours": 30, "risk": "med", "ttc": "2-6 months"},
    {"id": "resale", "title": "Resale / flipping underpriced items", "skills": {"sales"}, "rate": (10, 35), "startup_hours": 4, "risk": "med", "ttc": "1-3 weeks"},
    {"id": "delivery", "title": "Delivery / rideshare driving", "skills": {"driving"}, "rate": (15, 25), "startup_hours": 2, "risk": "low", "ttc": "days"},
]
GENERIC_IDEA_IDS = ("delivery", "virtual-assistant", "tutoring", "resale")

CATEGORY_TO_LEVER = {
    "spending": "savings", "safety-net": "safety", "debt": "debt", "credit": "debt",
    "portfolio": "diversification", "cash-yield": "growth", "income": "growth", "employer": "growth",
    "retirement": "tax", "tax": "tax", "rates": "savings", "bonus": "growth",
}
SCORE_WEIGHTS = {"savings": 0.20, "safety": 0.20, "debt": 0.20, "diversification": 0.15, "growth": 0.15, "tax": 0.10}
NW_MULTIPLES = [(25, 0.25), (30, 1), (35, 2), (40, 3), (45, 4), (50, 6), (55, 7), (60, 8), (67, 10)]


def data_source_of(accounts: list[dict]) -> str:
    """'demo' when every connected account is sample data, 'live' when any real account exists, 'none' when empty.
    Manual items are the user's own entries and never make real data look like demo (or the reverse)."""
    real = [a for a in accounts or [] if a.get("source") != "manual" and a.get("type") != "manual"]
    if not real:
        return "none" if not accounts else "manual"
    return "demo" if all(a.get("source") == "demo" for a in real) else "live"


# ----------------------------------------------------------------------------- profile
def _to_fraction(v: float) -> float:
    """Rates may be given as 0.24 or 24. Every fractional field caps below 100%, so 1 or more can only be a percent."""
    return v / 100 if v >= 1 else v


def normalize_profile(raw: dict | None) -> dict:
    """Merge a (possibly partial) profile with defaults, coercing and validating. Raises ValueError."""
    p = {k: (list(v) if isinstance(v, list) else v) for k, v in DEFAULT_PROFILE.items()}
    for k, v in (raw or {}).items():
        if k not in DEFAULT_PROFILE:
            continue  # unknown keys are ignored
        if v is None:
            p[k] = DEFAULT_PROFILE[k] if not isinstance(DEFAULT_PROFILE[k], list) else []
            continue
        if k == "risk_tolerance":
            v = str(v).lower().strip()
            if v not in _RISK:
                raise ValueError(f"risk_tolerance must be one of {', '.join(_RISK)}")
        elif k in _BOOLS:
            if isinstance(v, str):
                v = v.strip().lower() in ("1", "true", "yes", "y")
            v = bool(v)
        elif k in ("skills", "goals"):
            if isinstance(v, str):
                v = [x for x in v.replace(";", ",").split(",")]
            if not isinstance(v, (list, tuple)):
                raise ValueError(f"{k} must be a list of strings")
            if len(v) > 50:
                raise ValueError(f"{k} can have at most 50 entries")
            v = [(str(x).strip().lower() if k == "skills" else str(x).strip())[:80] for x in v if str(x).strip()]
        elif k == "employer_stock_symbol":
            v = str(v).strip().upper()[:12] or None
        elif k == "target_mix":
            if not isinstance(v, dict):
                raise ValueError("target_mix must be an object like {\"stocks\": 70, \"bonds\": 25, \"crypto\": 5}")
            mix = {}
            for mk, mv in v.items():
                if mk not in ("stocks", "bonds", "crypto"):
                    raise ValueError("target_mix keys must be stocks, bonds, crypto")
                mix[mk] = _num(mk, mv, 0, 100)
            if sum(mix.values()) <= 0:
                raise ValueError("target_mix must sum to more than 0")
            v = mix
        elif k == "other_debts":
            if not isinstance(v, list):
                raise ValueError("other_debts must be a list of {name, balance, apr}")
            if len(v) > 50:
                raise ValueError("other_debts can have at most 50 entries")
            debts = []
            for d in v:
                if not isinstance(d, dict):
                    raise ValueError("other_debts entries must be objects")
                debts.append({"name": str(d.get("name", "Debt"))[:80], "balance": _num("balance", d.get("balance", 0), 0, 1e9),
                              "apr": _to_fraction(_num("apr", d.get("apr", 0), 0, 99))})
            v = debts
        elif k in _NUMERIC:
            lo, hi = _NUMERIC[k][0], _NUMERIC[k][1]
            v = _num(k, v, lo, hi if k not in _FRACTIONS else max(hi, 100))
            if k in _FRACTIONS:
                v = _to_fraction(v)
        p[k] = v
    return p


def _num(name: str, v, lo: float, hi: float) -> float:
    try:
        x = float(v)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a number") from None
    if math.isnan(x) or math.isinf(x) or x < lo or x > hi:
        raise ValueError(f"{name} must be between {lo} and {hi}")
    return x


# ----------------------------------------------------------------------------- helpers
def usd(x: float) -> str:
    return f"-${abs(x):,.0f}" if x < 0 else f"${x:,.0f}"


def _pct(x: float, nd: int = 0) -> str:
    return f"{x * 100:.{nd}f}%"


def _play(pid, category, title, why, gain, effort, risk, ttc, steps, caveat, confidence, assumptions,
          low=0.5, high=1.5, low_abs=None, high_abs=None, non_dollar=0.0, **extra) -> dict:
    gain = max(0.0, float(gain))
    lo = gain * low if low_abs is None else low_abs
    hi = gain * high if high_abs is None else high_abs
    ev = gain * confidence + non_dollar
    priority = ev * RISK_MULT[risk] / ((effort + EFFORT_OVERHEAD_MIN) / 60)
    p = {
        "id": pid, "category": category, "title": title, "why": why,
        "est_annual_gain": round(gain, 2), "est_low": round(min(lo, gain), 2), "est_high": round(max(hi, gain), 2),
        "assumptions": assumptions, "effort_minutes": int(effort), "risk": risk, "time_to_cash": ttc,
        "steps": steps, "caveat": caveat, "confidence": round(confidence, 2),
        "priority": round(priority, 2), "needs_live_verification": False,
    }
    p.update(extra)
    return p


def _acct_bucket(a: dict) -> str:
    name = f"{a.get('name', '')} {a.get('id', '')}".lower()
    t = a.get("type", "")
    if "hsa" in name or t == "hsa":
        return "hsa"
    if t == "retirement":
        return "roth" if "roth" in name else "deferred"
    if t in ("brokerage", "crypto"):
        return "taxable"
    return "bank"


class Ctx:
    """Everything the rules need, derived once from summary + profile."""

    def __init__(self, summary: dict, profile: dict, today: date):
        s = summary or {}
        self.s, self.p, self.today = s, profile, today
        self.accounts = s.get("accounts") or []
        self.empty = not self.accounts
        self.assets = float(s.get("assets") or 0)
        self.net_worth = float(s.get("net_worth") or 0)
        cf = s.get("cashflow") or {}
        self.cash_in = float(cf.get("in") or 0)
        self.cash_out = abs(float(cf.get("out") or 0))
        self.categories = {c["name"]: float(c["amount"]) for c in cf.get("categories", [])}
        self.txns = s.get("transactions") or []
        dates = [t["date"] for t in self.txns if t.get("date")]
        span = 30
        if dates:
            try:
                span = (date.fromisoformat(max(dates)) - date.fromisoformat(min(dates))).days + 1
            except ValueError:
                pass
        self.window_days = min(max(span, 30), 365)
        self.annualize = 365 / self.window_days

        self.checking = sum(a["balance"] for a in self.accounts if a.get("type") == "checking" and a["balance"] > 0)
        self.savings = sum(a["balance"] for a in self.accounts if a.get("type") == "savings" and a["balance"] > 0)
        self.liquid = self.checking + self.savings
        self.brokerage_cash = sum(float(a.get("cash") or 0) for a in self.accounts
                                  if _acct_bucket(a) == "taxable" and a.get("holdings") is not None)
        self.holdings = []
        for a in self.accounts:
            for h in a.get("holdings") or []:
                v = float(h.get("value") or h["quantity"] * h["price"])
                self.holdings.append({
                    "symbol": h["symbol"], "name": h.get("name", h["symbol"]), "quantity": float(h["quantity"]),
                    "value": v, "cost_basis": float(h.get("cost_basis") or 0),
                    "gain": v - float(h.get("cost_basis") or 0), "asset_class": h.get("asset_class", "equity"),
                    "account_id": a.get("id"), "account": f"{a.get('institution', '')} {a.get('name', '')}".strip(),
                    "bucket": _acct_bucket(a)})
        self.invested = sum(h["value"] for h in self.holdings)
        self.taxable_holdings = [h for h in self.holdings if h["bucket"] == "taxable"]
        self.sheltered_value = sum(h["value"] for h in self.holdings if h["bucket"] in ("roth", "deferred", "hsa"))

        # debts: negative-balance accounts + profile debts
        card_apr = profile["card_apr"] or ASSUMPTIONS["credit_card_apr"]
        self.card_apr = card_apr
        self.debts = []
        for a in self.accounts:
            if a["balance"] < 0:
                is_card = a.get("type") == "credit"
                self.debts.append({"name": f"{a.get('institution', '')} {a.get('name', '')}".strip(), "balance": -a["balance"],
                                   "apr": card_apr if is_card else ASSUMPTIONS["other_debt_apr"], "kind": "card" if is_card else "loan",
                                   "apr_assumed": True})
        for d in profile["other_debts"]:
            if d["balance"] > 0:
                self.debts.append({"name": d["name"], "balance": d["balance"], "apr": d["apr"], "kind": "loan", "apr_assumed": False})
        self.card_balance = sum(d["balance"] for d in self.debts if d["kind"] == "card")

        # income / expenses
        self.income_inferred = profile["annual_income"] is None
        takehome_annual = self.cash_in * self.annualize
        self.income = profile["annual_income"] if profile["annual_income"] else (takehome_annual / 0.75 if takehome_annual else None)
        if profile["monthly_expenses"]:
            self.monthly_expenses, self.expenses_inferred = profile["monthly_expenses"], False
        elif self.cash_out:
            self.monthly_expenses, self.expenses_inferred = self.cash_out / self.window_days * 30.4, True
        else:
            self.monthly_expenses, self.expenses_inferred = None, True
        self.savings_rate = ((self.cash_in - self.cash_out) / self.cash_in) if self.cash_in > 0 else None
        self.bracket = profile["tax_bracket"]
        self.source = data_source_of(self.accounts)

    @property
    def months_liquid(self):
        return self.liquid / self.monthly_expenses if self.monthly_expenses else None


# ----------------------------------------------------------------------------- rules
def r_idle_cash(c: Ctx) -> list[dict]:
    out, A = [], ASSUMPTIONS
    keep = max(1000.0, c.monthly_expenses or 0)
    excess = c.checking - keep
    if excess >= 500:
        gain = excess * (A["hysa_apy"] - A["checking_apy"])
        out.append(_play(
            "idle-cash-checking", "cash-yield", "Move idle checking cash to a high-yield account",
            f"You hold {usd(c.checking)} in checking. After keeping {usd(keep)} for bills, {usd(excess)} earns about "
            f"{_pct(A['checking_apy'], 1)} when a high-yield savings account or T-bill fund could pay about {_pct(A['hysa_apy'], 1)}.",
            gain, 20, "low", "next interest cycle (days to a month)",
            ["Open a no-fee, FDIC-insured high-yield savings account (or use the one you have).",
             f"Set a standing transfer so checking never holds more than about {usd(keep)}.",
             "Verify the current APY on the bank's own site; promotional rates can drop."],
            "APYs are variable and the rate shown is an assumption. Keep enough in checking to avoid overdrafts.", 0.85,
            [f"HYSA/T-bill APY {_pct(A['hysa_apy'], 1)} vs checking {_pct(A['checking_apy'], 1)} (assumptions as of {RATES_AS_OF})",
             f"Buffer kept in checking: {usd(keep)}"], low=0.6, high=1.3))
    keep_b = max(500.0, 0.03 * c.invested)
    ex_b = c.brokerage_cash - keep_b
    if ex_b >= 500:
        gain = ex_b * (A["mmf_apy"] - A["brokerage_cash_apy"])
        out.append(_play(
            "idle-cash-brokerage", "cash-yield", "Sweep uninvested brokerage cash into a money-market fund or T-bills",
            f"{usd(c.brokerage_cash)} sits as cash in your brokerage accounts. Beyond a {usd(keep_b)} trading reserve, "
            f"{usd(ex_b)} could earn roughly {_pct(A['mmf_apy'], 1)} in a government money-market fund instead of about {_pct(A['brokerage_cash_apy'], 1)}.",
            gain, 15, "low", "immediately (accrues daily)",
            ["Check whether your broker's cash sweep pays near the market rate.",
             "Buy a government money-market fund (or short T-bills) with the excess; keep the reserve in cash.",
             "Or deploy it to your target allocation if you intended to invest it."],
            "Money-market funds are not FDIC insured. Rates change with Fed policy. Treasury interest is state-tax exempt.", 0.85,
            [f"MMF yield {_pct(A['mmf_apy'], 1)} vs sweep {_pct(A['brokerage_cash_apy'], 1)} (assumptions as of {RATES_AS_OF})"]))
    sapy = c.p["savings_apy"]
    if sapy is not None and c.savings >= 1000 and sapy < A["hysa_apy"] - 0.01:
        gain = c.savings * (A["hysa_apy"] - sapy)
        out.append(_play(
            "idle-cash-savings", "cash-yield", "Your savings account pays below the market rate",
            f"{usd(c.savings)} in savings at {_pct(sapy, 2)} vs about {_pct(A['hysa_apy'], 1)} available at high-yield accounts.",
            gain, 25, "low", "next interest cycle", ["Compare 3 high-yield savings accounts and move the balance.", "Keep ACH links so transfers are same-week."],
            "Online banks sometimes cut rates; recheck twice a year.", 0.8, [f"HYSA APY {_pct(A['hysa_apy'], 1)} (assumption as of {RATES_AS_OF})"]))
    return out


def r_emergency(c: Ctx) -> list[dict]:
    if not c.monthly_expenses:
        return []
    target = c.p["emergency_months"]
    months = c.months_liquid
    if months >= target:
        return []
    gap = (target - months) * c.monthly_expenses
    urgent = months < 1
    return [_play(
        "emergency-fund", "safety-net", f"Build your emergency fund to {target:g} months",
        f"Checking plus savings is {usd(c.liquid)}, which covers {months:.1f} months of spending ({usd(c.monthly_expenses)}/month"
        f"{', estimated from recent transactions' if c.expenses_inferred else ''}). Your target is {target:g} months, a gap of {usd(gap)}.",
        gap * ASSUMPTIONS["hysa_apy"], 30, "low", "ongoing (fund it from each paycheck)",
        [f"Automate a transfer of {usd(gap / 12)}/month to a high-yield savings account to close the gap in a year.",
         "Keep this money separate and boring: savings or T-bills, not stocks.",
         "Fund it before optional investing unless an employer match is being missed."],
        "Value is protection, not return. The dollar figure is just the interest on the gap.", 0.9,
        [f"Target months: {target:g}", f"Interest at {_pct(ASSUMPTIONS['hysa_apy'], 1)} (assumption)"],
        non_dollar=min(max(gap * 0.05, 100), 1500) * (3 if urgent else 1), low=0.0, high=1.0)]


def r_debt(c: Ctx) -> list[dict]:
    out = []
    eq = ASSUMPTIONS["equity_return"]
    for i, d in enumerate(sorted(c.debts, key=lambda d: -d["apr"])):
        apr, bal = d["apr"], d["balance"]
        if apr < 0.05:
            continue
        guaranteed = bal * apr
        hard = apr >= eq + 0.01
        pid = f"debt-payoff-{i}" if len(c.debts) > 1 else "debt-payoff"
        assume_note = " (APR assumed, enter yours in the profile)" if d["apr_assumed"] else ""
        card_note = " If this is only a statement balance you pay in full each month, ignore this play." if d["kind"] == "card" else ""
        out.append(_play(
            pid, "debt", f"Pay off {d['name']}" if hard else f"{d['name']}: payoff vs investing is close",
            f"{d['name']} carries {usd(bal)} at about {_pct(apr, 1)}{assume_note}. Paying it down saves about {_pct(apr, 1)} a year in interest with no market risk, "
            f"{'above' if hard else 'close to'} the {_pct(eq, 0)} long-run stock return that is only an expectation, never a promise.",
            guaranteed, 30, "low", "immediately (interest stops accruing)",
            [f"Send every spare dollar above your emergency fund to this balance; it frees about {usd(guaranteed)}/year in interest.",
             "Ask the lender for a lower APR or a 0% balance transfer (watch the fee, usually 3-5%)." if d["kind"] == "card" else "Check refinancing options if the rate is above market.",
             "Keep paying minimums everywhere else; do not skip an employer match to pay debt."],
            "The saving depends on the APR being what we assume." + card_note, 0.9 if hard else 0.55,
            [f"APR {_pct(apr, 1)} ({'assumed' if d['apr_assumed'] else 'from profile'})", f"Equity return assumption {_pct(eq, 0)}"],
            low=0.8 if hard else 0.4, high=1.0))
    return out


def r_utilization(c: Ctx) -> list[dict]:
    limit = c.p["credit_limit"]
    if not limit or c.card_balance <= 0:
        return []
    util = c.card_balance / limit
    if util <= 0.10:
        return []
    target = 0.30 if util > 0.30 else 0.10
    reduce = c.card_balance - target * limit
    return [_play(
        "credit-utilization", "credit", f"Bring credit utilization from {_pct(util)} to under {_pct(target)}",
        f"Reported card balances of {usd(c.card_balance)} on {usd(limit)} of limits is {_pct(util)} utilization. Paying down about {usd(reduce)} "
        f"before statement dates gets you under {_pct(target)}, which usually lifts credit scores and lowers future borrowing rates.",
        reduce * c.card_apr if util > 0.3 else 0.0, 15, "low", "1-2 statement cycles for scores to update",
        ["Pay before the statement closing date, not just the due date.", "Ask for credit-limit increases (soft pull) to lower the ratio.",
         "Do not close old cards; age and limits help your score."],
        "Score effects are not guaranteed and vary by model.", 0.7, ["Under 30% is the common rule of thumb; under 10% is best"],
        non_dollar=60, low=0.0, high=1.0)]


def r_401k_match(c: Ctx) -> list[dict]:
    p = c.p
    has_401k = any(_acct_bucket(a) == "deferred" for a in c.accounts)
    m = p["employer_match_pct"]
    if m is None:
        if not has_401k or not c.income:
            return []
        est = c.income * 0.03 * p["employer_match_rate"]
        return [_play(
            "k401-match-check", "employer", "Confirm your employer 401(k) match and capture all of it",
            f"You have a 401(k) but no match is recorded. A typical match is around 3-6% of pay. At your income that is about "
            f"{usd(est)}/year of free money if you are not already contributing enough.",
            est, 15, "low", "next paycheck", ["Look up the match formula in your plan documents or HR portal.",
                                              "Raise your deferral to at least the full match percent.", "Enter employer_match_pct in your profile for precise numbers."],
            "Match formulas, vesting schedules and true-up rules vary. This is a generic estimate.", 0.25,
            ["Assumed 3% of salary match at 100% (editable via profile)"], low=0.0, high=2.0)]
    cur = p["k401_contrib_pct"]
    if cur is None or not c.income or cur >= m:
        return []
    missed = (m - cur) / 100 * c.income * p["employer_match_rate"]
    return [_play(
        "k401-match", "employer", "Raise your 401(k) contribution to capture the full employer match",
        f"Your employer matches up to {m:g}% of pay but you contribute {cur:g}%. The extra {m - cur:g}% leaves about {usd(missed)}/year "
        f"of match on the table, an instant {p['employer_match_rate'] * 100:.0f}% return.",
        missed, 10, "low", "next paycheck", [f"Increase your deferral to at least {m:g}% in the plan portal.",
                                            "Check the vesting schedule so you know when the match is fully yours.", "Fund it before extra debt payoff or taxable investing."],
        "Unvested match can be forfeited if you leave early. Income uses your profile or an estimate from deposits.", 0.9,
        [f"Salary {usd(c.income)}{' (inferred)' if c.income_inferred else ''}", f"Match rate {p['employer_match_rate']:g}"], low=0.9, high=1.0)]


def r_tax_accounts(c: Ctx) -> list[dict]:
    out, A, p = [], ASSUMPTIONS, c.p
    ira_room = A["ira_limit"] + (A["ira_catchup"] if p["age"] >= 50 else 0) - (p["ira_contributed_ytd"] or 0)
    if ira_room >= 500:
        known = p["ira_contributed_ytd"] is not None
        phase = c.income is not None and c.income >= A["roth_phaseout_start"]
        gain = ira_room * ((1 + A["equity_return"]) ** 10 - 1) * A["ltcg_rate"] / 10
        out.append(_play(
            "ira-room", "retirement", "Use your IRA contribution room" + (" (backdoor Roth)" if phase else ""),
            f"You can still contribute up to {usd(ira_room)} to an IRA this year{'' if known else ' (no contributions recorded, so full room is assumed)'}. "
            f"Growth inside a Roth is tax-free; the estimate is the tax drag avoided, spread over 10 years.",
            gain, 25, "low", "tax-free growth over years", [
                "Open a Roth IRA (or traditional if you want the deduction) at a low-cost broker.",
                f"Contribute up to {usd(ira_room)}; you have until the tax filing deadline for the prior year.",
                "Invest it in a low-fee index fund, not cash." + (" Income looks above the Roth limit: research the backdoor Roth and the pro-rata rule." if phase else "")],
            "Roth eligibility phases out with income and depends on filing status. Contributions need earned income.", 0.65 if known else 0.45,
            [f"IRA limit {usd(A['ira_limit'])}, Roth phase-out starts {usd(A['roth_phaseout_start'])} single (assumptions, verify with IRS)",
             f"10-year growth at {_pct(A['equity_return'], 0)}, tax drag {_pct(A['ltcg_rate'], 0)}"], low=0.5, high=2.0))
    if p["hsa_eligible"]:
        limit = A["hsa_limit_family"] if p["hsa_family"] else A["hsa_limit_self"]
        limit += A["hsa_catchup"] if p["age"] >= 55 else 0
        room = limit - (p["hsa_contributed_ytd"] or 0)
        if room >= 200:
            gain = room * (c.bracket + A["fica_rate"])
            out.append(_play(
                "hsa-room", "retirement", "Max out your HSA (triple tax advantage)",
                f"With a high-deductible plan you can still add {usd(room)} to an HSA. Contributions cut taxes now (about {_pct(c.bracket + A['fica_rate'], 1)} if via payroll), "
                f"grow tax-free and come out tax-free for medical costs.",
                gain, 15, "low", "next paycheck / next tax filing",
                ["Raise payroll HSA contributions so the remaining room is spread over remaining paychecks.",
                 "Invest the balance above your deductible in index funds if the plan allows.", "Keep receipts; you can reimburse yourself years later."],
                "Only valid with a qualifying high-deductible health plan. Some states tax HSA contributions.", 0.8,
                [f"HSA limit {usd(limit)} (assumption, verify)", f"Federal bracket {_pct(c.bracket)} plus FICA {_pct(A['fica_rate'], 2)}"], low=0.8, high=1.0))
    return out


def r_tax_loss(c: Ctx) -> list[dict]:
    out, A = [], ASSUMPTIONS
    cands = [h for h in c.taxable_holdings if h["cost_basis"] > 0 and -h["gain"] >= max(100, 0.05 * h["cost_basis"])]
    if cands:
        cands.sort(key=lambda h: h["gain"])
        loss = -sum(h["gain"] for h in cands)
        gains = max(c.p["realized_gains_ytd"] or 0, 0)
        offset = min(loss, gains)
        ordinary = min(loss - offset, A["loss_deduction_cap"])
        gain = offset * A["ltcg_rate"] + ordinary * c.bracket
        names = ", ".join(f"{h['symbol']} ({usd(h['gain'])})" for h in cands[:4])
        out.append(_play(
            "tax-loss-harvest", "tax", "Harvest tax losses in taxable accounts",
            f"These taxable positions sit below cost: {names}. Selling realizes about {usd(loss)} of losses that offset gains "
            f"and up to {usd(A['loss_deduction_cap'])} of ordinary income, saving roughly {usd(gain)} in tax.",
            gain, 30, "low", "next tax filing",
            [f"Sell the loss lots and buy {SIMILAR_FUND_FOR_TLH}.", "Do not rebuy the same security within 30 days before or after (wash-sale rule), including in your IRA.",
             "Record the realized loss; unused losses carry forward."],
            "Dates are not in the data, so holding period (short vs long-term) is not assumed. Replacement picks change your exposure. Not for retirement accounts.",
            0.75 if gains else 0.6,
            [f"Realized gains this year: {usd(gains)}{'' if c.p['realized_gains_ytd'] is not None else ' (unknown, assumed 0)'}",
             f"Bracket {_pct(c.bracket)}, cap-gains {_pct(A['ltcg_rate'])}, deduction cap {usd(A['loss_deduction_cap'])}"],
            low_abs=min(loss, A["loss_deduction_cap"]) * A["ltcg_rate"], high_abs=loss * c.bracket if loss <= A["loss_deduction_cap"] else A["loss_deduction_cap"] * c.bracket + (loss - A["loss_deduction_cap"]) * A["ltcg_rate"],
            positions=[{"symbol": h["symbol"], "unrealized_loss": round(-h["gain"], 2)} for h in cands]))
    tot_gain = sum(h["gain"] for h in c.taxable_holdings if h["gain"] > 0)
    if tot_gain >= 2000:
        spread = max(c.bracket - A["ltcg_rate"], 0)
        out.append(_play(
            "gain-holding-period", "tax", "Know short-term vs long-term before you sell winners",
            f"Your taxable accounts hold about {usd(tot_gain)} of unrealized gains. Gains on positions held over a year are taxed near {_pct(A['ltcg_rate'])}; "
            f"shorter holds are taxed at your {_pct(c.bracket)} bracket, a {_pct(spread)} difference. Purchase dates are not in this data, so none are assumed.",
            tot_gain * spread * 0.2, 15, "low", "when you next sell",
            ["Pull lot-level purchase dates from each broker.", "Where a lot is close to one year, wait for the long-term date before selling.",
             "Sell highest-cost-basis lots first (specific-lot identification) and use losses to offset gains."],
            "Estimate assumes 20% of gains are short-term; replace with your real lots. Selling for tax reasons alone can be a mistake.", 0.4,
            ["20% of gains assumed short-term (dates unknown)", f"Bracket {_pct(c.bracket)} vs cap-gains {_pct(A['ltcg_rate'])}"], low=0.0, high=5.0))
    return out


def _yield_of(h: dict) -> float:
    return DIV_YIELDS.get(h["symbol"], DEFAULT_YIELD_BY_CLASS.get(h["asset_class"], 0.0))


def r_asset_location(c: Ctx) -> list[dict]:
    if c.sheltered_value <= 0:
        return []
    bad = [h for h in c.taxable_holdings if h["value"] >= 1000 and (h["asset_class"] in TAX_INEFFICIENT_CLASSES or _yield_of(h) >= TAX_INEFFICIENT_YIELD)]
    if not bad:
        return []
    val = sum(h["value"] for h in bad)
    drag = sum(h["value"] * _yield_of(h) * (c.bracket if h["asset_class"] == "bond" else ASSUMPTIONS["ltcg_rate"]) for h in bad)
    return [_play(
        "asset-location", "tax", "Put income-heavy holdings in tax-sheltered accounts",
        f"{', '.join(h['symbol'] for h in bad[:5])} ({usd(val)}) sit in taxable accounts and throw off roughly {usd(sum(h['value'] * _yield_of(h) for h in bad))} of yearly income. "
        f"Holding them in an IRA/401(k) and growth stocks in taxable could save about {usd(drag)}/year in tax.",
        drag, 45, "med", "next tax filing", ["Within the IRA/401(k), swap growth holdings for the income-heavy funds (no tax inside).",
                                           "In the taxable account, hold the growth/index funds you were not going to sell.", "Do it with new money or inside the retirement account to avoid realizing gains."],
        "Moving taxable holdings triggers capital gains; prefer swapping inside the sheltered account. Check fund yields yourself.", 0.5,
        [f"Yields are table assumptions by ticker/asset class; bonds taxed at {_pct(c.bracket)}, dividends at {_pct(ASSUMPTIONS['ltcg_rate'])}"], low=0.4, high=1.6)]


def _groups(c: Ctx) -> dict[str, float]:
    g: dict[str, float] = defaultdict(float)
    for h in c.holdings:
        key = {"bond": "bonds", "crypto": "crypto"}.get(h["asset_class"], "stocks")
        g[key] += h["value"]
    return g


def r_rebalance(c: Ctx) -> list[dict]:
    g = _groups(c)
    base = sum(g.values())
    if base < 1000:
        return []
    tgt = c.p["target_mix"] or DEFAULT_TARGET_MIX[c.p["risk_tolerance"]]
    tsum = sum(tgt.get(k, 0) for k in ("stocks", "bonds", "crypto")) or 1
    rows, move = [], 0.0
    for k in ("stocks", "bonds", "crypto"):
        cur = g.get(k, 0) / base * 100
        t = tgt.get(k, 0) / tsum * 100
        rows.append({"bucket": k, "current_pct": round(cur, 1), "target_pct": round(t, 1), "drift_pts": round(cur - t, 1)})
        move += max(cur - t, 0) / 100 * base
    worst = max(rows, key=lambda r: abs(r["drift_pts"]))
    if abs(worst["drift_pts"]) < 5:
        return []
    return [_play(
        "rebalance", "portfolio", "Rebalance back toward your target mix",
        f"Invested assets are {', '.join(f'{r['bucket']} {r['current_pct']:.0f}% (target {r['target_pct']:.0f}%)' for r in rows)}. "
        f"{worst['bucket'].title()} is {abs(worst['drift_pts']):.0f} points {'over' if worst['drift_pts'] > 0 else 'under'}; about {usd(move)} would need to move.",
        move * ASSUMPTIONS["rebalance_bonus"], 40, "low", "n/a (risk control)",
        ["Direct new contributions and dividends to the underweight bucket first.", "If that is not enough, trade inside IRA/401(k) where there is no tax.",
         "Avoid selling taxable winners unless the drift is large; see the holding-period play."],
        "Rebalancing mainly controls risk. The dollar figure is a small assumed benefit, not a forecast. Target mix excludes cash.", 0.5,
        [f"Target mix ({c.p['risk_tolerance']}): {tgt}", f"Rebalance benefit {_pct(ASSUMPTIONS['rebalance_bonus'], 1)} of dollars moved"],
        non_dollar=40, low=0.0, high=2.0, drift=rows)]


def r_concentration(c: Ctx) -> list[dict]:
    if c.invested <= 0:
        return []
    thr = c.p["concentration_pct"] / 100
    out = []
    by_sym: dict[str, dict] = {}
    for h in c.holdings:
        if h["asset_class"] in ("equity", "crypto"):
            row = by_sym.setdefault(h["symbol"], {**h, "value": 0.0, "gain": 0.0})
            row["value"] += h["value"]
            row["gain"] += h["gain"]
    ranked = sorted((r for r in by_sym.values() if r["value"] / c.invested > thr), key=lambda r: -r["value"])
    for r in ranked[:3]:
        w = r["value"] / c.invested
        excess = r["value"] - thr * c.invested
        out.append(_play(
            f"concentration-{r['symbol']}", "portfolio", f"Trim concentration in {r['symbol']}",
            f"{r['symbol']} is {_pct(w, 1)} of your invested assets ({usd(r['value'])}), above your {_pct(thr)} limit by {usd(excess)}. "
            f"One company can fall 50% or more without the rest of the market moving.",
            excess * ASSUMPTIONS["vol_drag_single_stock"], 30, "med", "n/a (risk control)",
            [f"Sell down about {usd(excess)} over several tranches, preferring accounts where gains are not taxed.",
             "Or stop adding and let new money go to diversified index funds.", "For big taxable gains consider donating appreciated shares or spreading sales across tax years."],
            "Selling in a taxable account realizes gains. A concentrated winner can keep winning; this is risk control, not a prediction.", 0.55,
            [f"Threshold {_pct(thr)} of invested", f"Unrewarded single-stock risk costs {_pct(ASSUMPTIONS['vol_drag_single_stock'], 1)}/yr of the excess (assumption)"],
            low=0.0, high=2.5, symbol=r["symbol"], weight_pct=round(w * 100, 1)))
    return out


def r_dividends_calls(c: Ctx) -> list[dict]:
    out = []
    if c.invested <= 0:
        return out
    income = sum(h["value"] * _yield_of(h) for h in c.holdings)
    port_yield = income / c.invested
    shift = 0.10 * c.invested * max(DIV_YIELDS["SCHD"] - port_yield, 0)
    out.append(_play(
        "dividend-income", "income", "Dividend income and dividend-growth ideas",
        f"Your holdings throw off about {usd(income)}/year in dividends (a {_pct(port_yield, 1)} portfolio yield, estimated from ticker tables). "
        f"Shifting 10% of the portfolio into a dividend-growth fund yielding about {_pct(DIV_YIELDS['SCHD'], 1)} would add roughly {usd(shift)}/year of income.",
        0.0, 20, "low", "next dividend date (quarterly)",
        ["Turn on dividend reinvestment (DRIP) unless you need the cash.", "Hold dividend funds in IRA/401(k) where the income is not taxed each year.",
         "Look at dividend-growth ETFs and check payout ratios before buying."],
        "Dividends are not extra return: prices drop by the dividend. This is income planning, not alpha.", 0.5,
        ["Yields come from a built-in table (assumptions), not live data"], non_dollar=40, low=0.0, high=1.0, annual_dividends=round(income, 2)))
    lots = sorted((h for h in c.holdings if h["asset_class"] == "equity" and h["quantity"] >= 100 and h["value"] >= 3000), key=lambda h: -h["value"])
    if lots:
        prem = sum(h["value"] for h in lots[:3]) * ASSUMPTIONS["covered_call_premium"]
        out.append(_play(
            "covered-calls", "income", "Covered calls on positions you hold 100+ shares of",
            f"You hold 100+ shares of {', '.join(h['symbol'] for h in lots[:3])}. Selling out-of-the-money covered calls could earn about "
            f"{_pct(ASSUMPTIONS['covered_call_premium'], 0)} a year in premium (about {usd(prem)}).",
            prem, 60, "med", "within days (premium paid when sold)",
            ["Get options approval (Level 1) at your broker.", "Sell a call 5-10% above the price, 30-45 days out, on shares you would happily sell.",
             "Never roll for a loss on a stock you want to keep; understand assignment taxes first."],
            "Caps your upside and does not protect against drops. Assignment can trigger tax. Best in IRAs. Avoid around earnings.", 0.3,
            [f"Premium yield {_pct(ASSUMPTIONS['covered_call_premium'], 0)}/yr (assumption)"], low=0.3, high=1.6))
    return out


def r_fund_overlap(c: Ctx) -> list[dict]:
    out = []
    syms: dict[str, float] = defaultdict(float)
    for h in c.holdings:
        if h["asset_class"] == "etf" or h["symbol"] in EXPENSE_RATIOS:
            syms[h["symbol"]] += h["value"]
    for gname, members in OVERLAP_GROUPS.items():
        held = {s: v for s, v in syms.items() if s in members}
        if len(held) >= 2:
            best = min(EXPENSE_RATIOS.get(s, 0.0005) for s in held)
            save = sum(v * (EXPENSE_RATIOS.get(s, 0.0005) - best) for s, v in held.items())
            out.append(_play(
                f"fund-overlap-{gname.lower().replace(' ', '-').replace('&', 'and')}", "portfolio", f"Duplicate {gname} funds: {', '.join(sorted(held))}",
                f"You own {len(held)} funds tracking the same index ({', '.join(f'{s} {usd(v)}' for s, v in sorted(held.items()))}). "
                f"They add no diversification; consolidating into the cheapest saves about {usd(save)}/year in fees and simplifies rebalancing.",
                save, 20, "low", "n/a (simplification)",
                ["Pick one fund per index and direct new money there.", "Consolidate inside IRA/401(k) first; in taxable only if gains are small.", "Mind wash-sale rules if consolidating at a loss."],
                "Fee savings are tiny when expense ratios are already low; the real benefit is simpler allocation.", 0.7,
                ["Expense ratios from a built-in table (assumptions; verify on the fund page)"], non_dollar=20, low=0.5, high=1.0))
    cross = {g: [s for s in syms if s in m] for g, m in OVERLAP_GROUPS.items()}
    if cross["S&P 500"] and cross["US total market"]:
        out.append(_play(
            "fund-overlap-index-vs-total", "portfolio", "S&P 500 and total-market funds overlap about 80%",
            f"You hold both {', '.join(cross['S&P 500'])} (S&P 500) and {', '.join(cross['US total market'])} (total market). Most of the holdings are the same companies, so this is less diversified than it looks.",
            0.0, 15, "low", "n/a", ["Decide whether you want pure large-cap or total market and standardize.", "Add international or bonds for real diversification instead."],
            "Overlap is not harmful by itself, just redundant.", 0.6, ["Large-cap overlap approx 80% (approximation)"], non_dollar=15, low=0, high=1))
    pricey = [(s, v) for s, v in syms.items() if EXPENSE_RATIOS.get(s, 0) >= 0.002]
    for s, v in pricey:
        out.append(_play(
            f"fund-fees-{s}", "portfolio", f"{s} charges {_pct(EXPENSE_RATIOS[s], 2)} a year",
            f"{usd(v)} in {s} costs about {usd(v * EXPENSE_RATIOS[s])}/year; a comparable index fund costs about 0.03%.",
            v * (EXPENSE_RATIOS[s] - 0.0003), 20, "low", "n/a", ["Find a cheaper fund tracking the same or similar index.", "Swap in a sheltered account first."],
            "Compare indexes: a cheaper fund may not hold the same exposure.", 0.6, ["Alternative fee 0.03% (assumption)"]))
    return out


def _detect_subscriptions(txns: list[dict]) -> list[dict]:
    groups: dict[str, list[dict]] = defaultdict(list)
    for t in txns:
        if t.get("amount", 0) < 0:
            groups[t.get("description", "").strip().lower()].append(t)
    subs = []
    for key, ts in groups.items():
        if not key:
            continue
        amts = [abs(t["amount"]) for t in ts]
        avg = sum(amts) / len(amts)
        stable = all(abs(a - avg) <= 0.05 * avg for a in amts)
        is_sub_cat = any(t.get("category") in ("Subscriptions", "Utilities", "Insurance") for t in ts)
        period = None
        ds = []
        for t in ts:
            try:
                ds.append(date.fromisoformat(t["date"]))
            except (ValueError, KeyError):
                pass
        ds.sort()
        gaps = [(b - a).days for a, b in zip(ds, ds[1:])]
        if len(ds) >= 2 and gaps and stable:
            med = sorted(gaps)[len(gaps) // 2]
            if 26 <= med <= 35:
                period = 12
            elif 6 <= med <= 8:
                period = 52
            elif 360 <= med <= 370:
                period = 1
        if period is None and is_sub_cat and stable:
            period = 12  # category says subscription; monthly is the common cadence
        if period:
            subs.append({"merchant": ts[0]["description"], "amount": round(avg, 2), "per_year": period,
                         "annual_cost": round(avg * period, 2), "category": ts[0].get("category")})
    return sorted(subs, key=lambda s: -s["annual_cost"])


def r_subscriptions(c: Ctx) -> list[dict]:
    subs = _detect_subscriptions(c.txns)
    total = sum(s["annual_cost"] for s in subs)
    if total < SUB_MIN_ANNUAL:
        return []
    listing = ", ".join(f"{s['merchant']} {usd(s['annual_cost'])}/yr" for s in subs[:6])
    return [_play(
        "subscription-audit", "spending", "Audit recurring charges and cancel what you do not use",
        f"Found {len(subs)} recurring charges costing about {usd(total)}/year: {listing}. Cancelling or downgrading even a third of them saves money on these estimates.",
        total * 0.3, 20, "low", "next billing cycle", ["List each charge and mark: used weekly / sometimes / never.", "Cancel 'never', downgrade or rotate 'sometimes' services.",
                                                       "Call utilities/internet providers and ask for the retention offer; set a calendar reminder to repeat yearly."],
        "Detection is heuristic from the last transactions shown; confirm each one. Annual billing may be hidden outside the window.", 0.75,
        ["Assumed 30% of recurring spend is cut (range 10-50%)"], low=0.33, high=1.67, subscriptions=subs)]


def r_spending(c: Ctx) -> list[dict]:
    out, tgt = [], c.p["savings_target_pct"] / 100
    if c.cash_in <= 0:
        return out
    rate = c.savings_rate
    if rate < tgt:
        gap = (tgt - rate) * c.cash_in * c.annualize
        out.append(_play(
            "savings-rate", "spending", f"Raise your savings rate from {_pct(max(rate, 0))} to {_pct(tgt)}",
            f"In the last {c.window_days} days you took in {usd(c.cash_in)} and spent {usd(c.cash_out)}, a savings rate of {_pct(rate)}. "
            f"Hitting {_pct(tgt)} means about {usd(gap)} more saved per year.",
            gap * 0.5, 45, "low", "monthly, starting next paycheck",
            ["Automate the transfer on payday into savings/investing before spending.", "Use the category outliers play to find the cheapest places to trim.", "Raise the savings target by 1 point every quarter."],
            "Based on a short transaction window; one-off bills can distort it. Credit-card payments between your own accounts may inflate spending.", 0.6,
            [f"Target {_pct(tgt)}; assumes half the gap is closed", f"Window {c.window_days} days annualized"], low=0.4, high=2.0))
    total = c.cash_out
    for cat, amt in sorted(c.categories.items(), key=lambda kv: -kv[1]):
        bench = SPEND_BENCHMARKS.get(cat)
        if not bench or cat in FIXED_CATEGORIES or total <= 0:
            continue
        share = amt / total
        monthly = amt / c.window_days * 30.4
        if share > bench * 1.5 and monthly >= 100:
            excess = (amt - bench * total) * c.annualize
            out.append(_play(
                f"spending-outlier-{cat.lower().replace(' ', '-')}", "spending", f"{cat} is {_pct(share)} of spending (typical {_pct(bench)})",
                f"You spent {usd(amt)} on {cat} in {c.window_days} days ({usd(monthly)}/month), {_pct(share)} of all spending versus roughly {_pct(bench)} for a typical budget.",
                excess * 0.4, 30, "low", "next month", [f"Set a monthly {cat} cap near {usd(bench * total / c.window_days * 30.4)} and track it weekly.",
                                                         "Swap the biggest repeat purchases for cheaper alternatives.", "Review again in 30 days."],
                "Benchmarks are rules of thumb; your priorities may differ. Spending you value is not waste.", 0.5,
                [f"Benchmark {_pct(bench)} of spending (assumption); 40% of the excess is cut"], low=0.25, high=2.0))
    return out


def r_bonuses(c: Ctx) -> list[dict]:
    if c.p["skip_bonuses"]:
        return []
    amt = ASSUMPTIONS["signup_bonus_typical"]
    return [_play(
        "signup-bonuses", "bonus", "Bank and brokerage sign-up bonuses",
        f"Banks and brokers regularly pay {usd(100)}-{usd(1000)}+ for new accounts that receive a direct deposit or a deposit held for a few months. "
        f"With {usd(c.liquid)} in liquid cash you may already meet typical balance requirements. This is a generic idea, not a specific offer.",
        amt, 120, "med", "1-3 months", ["Search current offers on reputable comparison sites; read the exact requirements.", "Pick offers whose deposit or balance you can meet without hurting your emergency fund.",
                                       "Calendar the deadline and the date you can close, and track the 1099-INT interest income."],
        "NEEDS LIVE VERIFICATION: no offer is known here. Bonuses are taxable, have fees and hold periods, and some banks limit repeat bonuses.", 0.3,
        [f"Typical bonus {usd(amt)} (placeholder as of {RATES_AS_OF}, not a real offer)"], low=0.3, high=3.0, needs_live_verification=True)]


def r_side_income(c: Ctx) -> list[dict]:
    hrs = c.p["side_hours_per_week"]
    if hrs <= 0:
        return []
    skills = set(c.p["skills"])
    scored = []
    for idea in SIDE_INCOME_IDEAS:
        match = len(skills & idea["skills"])
        if not match and idea["id"] not in GENERIC_IDEA_IDS:
            continue
        mid = sum(idea["rate"]) / 2
        scored.append((mid * (1 + 0.6 * match), match, idea))
    scored.sort(key=lambda t: -t[0])
    out = []
    for _, match, idea in scored[:3]:
        lo_r, hi_r = idea["rate"]
        mid = (lo_r + hi_r) / 2
        weeks = ASSUMPTIONS["weeks_per_year_worked"]
        gain = hrs * weeks * mid * 0.7
        out.append(_play(
            f"side-{idea['id']}", "income", f"Side income: {idea['title']}",
            f"At {hrs:g} hours/week and about {usd(lo_r)}-{usd(hi_r)}/hour, {idea['title'].lower()} could add about {usd(gain)}/year"
            f"{' and matches your skills (' + ', '.join(sorted(skills & idea['skills'])) + ')' if match else ''}.",
            gain, idea["startup_hours"] * 60, idea["risk"], idea["ttc"],
            ["Define a simple offer and a price; line up 2-3 first customers from your network.", f"Block {hrs:g} hours/week on the calendar.",
             "Set aside about 25-30% of earnings for taxes; track expenses."],
            "Demand and rates vary by market and ramp-up is slower than the estimate suggests. Self-employment adds tax and admin. Rates are assumptions.",
            0.45 if match else 0.3, [f"{weeks} working weeks, 70% billable, mid-range rate {usd(mid)}/h"],
            low_abs=hrs * weeks * lo_r * 0.5, high_abs=hrs * weeks * hi_r * 0.9))
    return out


def r_rate_shop(c: Ctx) -> list[dict]:
    out, A = [], ASSUMPTIONS
    prem = c.p["insurance_premium_annual"]
    assumed = prem is None
    prem = prem or A["default_insurance_premium"]
    out.append(_play(
        "rate-shop-insurance", "rates", "Re-shop auto/home/renters insurance",
        f"Comparing at least 3 quotes every year or two often lowers premiums. On {usd(prem)}/year{' (assumed; enter yours in the profile)' if assumed else ''} "
        f"a typical saving is about {_pct(A['insurance_savings_pct'])}.",
        prem * A["insurance_savings_pct"], 45, "low", "at your next renewal", ["Gather declarations pages for current coverage.", "Get quotes for the same coverage from 3+ insurers or one independent broker.",
                                                                            "Ask about bundling and discounts; raise your deductible only if your emergency fund can cover it."],
        "Compare identical coverage. The cheapest policy is not best if claims service is poor.", 0.35 if assumed else 0.55,
        [f"Median saving {_pct(A['insurance_savings_pct'])} (assumption)"], low=0.0, high=2.0))
    mb, mr = c.p["mortgage_balance"], c.p["mortgage_rate"]
    if mb and mr and mr - A["mortgage_rate"] >= A["refi_min_spread"]:
        save = mb * (mr - A["mortgage_rate"])
        out.append(_play(
            "rate-shop-mortgage", "rates", "Check a mortgage refinance",
            f"Your {_pct(mr, 2)} rate on {usd(mb)} is {_pct(mr - A['mortgage_rate'], 2)} above the assumed market rate of {_pct(A['mortgage_rate'], 2)}, roughly {usd(save)}/year of interest before closing costs.",
            save, 120, "med", "30-60 days to close", ["Get Loan Estimates from 3+ lenders on the same day.", "Divide closing costs by monthly savings to find your break-even months.",
                                                     "Refinance only if you will stay past break-even."],
            "Closing costs (often 2-5%) and resetting the loan term can erase the gain. Market rate is an assumption.", 0.5,
            [f"Market rate {_pct(A['mortgage_rate'], 2)} (assumption as of {RATES_AS_OF})"], low=0.3, high=1.0))
    if c.card_balance > 500:
        save = c.card_balance * 0.05
        out.append(_play(
            "rate-shop-cards", "rates", "Negotiate or transfer your card APR",
            f"With {usd(c.card_balance)} on cards at about {_pct(c.card_apr)}, a call asking for a lower APR or a 0% balance-transfer card (usually a 3-5% fee) could cut roughly {usd(save)} of interest in the first year.",
            save, 40, "low", "next statement", ["Call the number on the card and ask for a lower APR; cite competing offers.", "Compare 0% intro balance-transfer cards; calculate fee vs interest saved.", "Set autopay so a missed payment does not end the promotion."],
            "Balance transfers need good credit and a payoff plan before the promo ends. Skip if you pay in full monthly.", 0.4, ["Assumes about 5 points of APR relief or fee-adjusted equivalent"], low=0.2, high=2.5))
    return out


def r_employer_equity(c: Ctx) -> list[dict]:
    out, p = [], c.p
    if p["has_espp"] and c.income:
        d = p["espp_discount_pct"] / 100
        cur = p["espp_contrib_pct"]
        target = 15.0
        if cur < target:
            extra = (target - cur) / 100 * c.income
            gain = extra * d / (1 - d)
            out.append(_play(
                "espp", "employer", "Use your ESPP discount",
                f"Your ESPP buys at a {p['espp_discount_pct']:g}% discount. Contributing {target:g}% of pay instead of {cur:g}% puts about {usd(extra)} to work and, if sold at purchase, gains about {usd(gain)}.",
                gain, 20, "med", "next purchase date (often 6 months)", ["Enroll or raise your contribution in the benefits portal before the window closes.",
                                                                        "Sell shares at purchase (or after the minimum holding period) and invest the proceeds in diversified funds.",
                                                                        "Plan for taxes: a disqualifying disposition is taxed as ordinary income on the discount."],
                "The share price can fall between enrollment and purchase; the discount cushions but does not remove this. Check plan limits (about $25k of stock value a year).", 0.7,
                [f"Discount {p['espp_discount_pct']:g}%, immediate sale, target contribution {target:g}% of {usd(c.income)}"], low=0.5, high=1.3))
    if p["has_rsu"]:
        sym = p["employer_stock_symbol"]
        out.append(_play(
            "rsu-diversify", "employer", "Sell RSUs at vest and diversify",
            f"Your pay and your savings already depend on one employer{f' ({sym})' if sym else ''}. Selling vested shares immediately has no extra tax (taxed at vest either way) and removes single-stock risk.",
            c.invested * 0.01 if c.invested else 0.0, 15, "low", "at each vest", ["Set a default 'sell on vest' instruction with your plan administrator.", "Reinvest in index funds or your target mix.",
                                                                             "Hold only shares you would buy today at this price."],
            "Selling is not a prediction: the stock might rise. Insider trading windows may restrict sales.", 0.5, ["Risk-reduction value approximated as 1% of invested assets"], non_dollar=50, low=0.0, high=2.0))
    return out


def r_cashback(c: Ctx) -> list[dict]:
    if c.cash_out <= 0:
        return []
    A = ASSUMPTIONS
    annual_spend = c.cash_out * c.annualize
    cur = c.p["cashback_rate"]
    cat_spend = sum(v for k, v in c.categories.items() if k in CASHBACK_CATEGORIES) * c.annualize
    flat_gain = max(annual_spend - cat_spend, 0) * max(A["cashback_flat_best"] - cur, 0)
    cat_gain = cat_spend * max(A["cashback_category_best"] - cur, 0)
    gain = (flat_gain + cat_gain) * 0.6
    if gain < 50:
        return []
    return [_play(
        "cash-back", "spending", "Optimize cash-back across cards",
        f"You spend about {usd(annual_spend)}/year, {usd(cat_spend)} of it on groceries, dining, gas, transit or travel. Pairing a flat {_pct(A['cashback_flat_best'], 0)} card with a "
        f"~{_pct(A['cashback_category_best'], 0)} category card instead of {_pct(cur, 1)} back is worth up to about {usd(flat_gain + cat_gain)}; we count 60% of that.",
        gain, 45, "low", "monthly statement credit", ["Put everyday spend on a flat-rate card and bonus categories on a category card.", "Autopay in full every month, since interest erases rewards.",
                                                    "Re-check offers yearly and ignore annual-fee cards unless the math clearly wins."],
        "Rewards only pay if you never carry a balance. Not everything posts as a purchase (rent, taxes). Card terms change." + (" You appear to carry a card balance: pay that off first." if c.card_balance > 0 else ""),
        0.5 if c.card_balance <= 0 else 0.3, [f"Rates {_pct(A['cashback_flat_best'], 0)} flat / {_pct(A['cashback_category_best'], 0)} category (assumptions)", "60% of theoretical max earned"], low=0.5, high=1.5)]


RULES = [r_idle_cash, r_emergency, r_debt, r_utilization, r_401k_match, r_tax_accounts, r_tax_loss, r_asset_location,
         r_rebalance, r_concentration, r_dividends_calls, r_fund_overlap, r_subscriptions, r_spending, r_bonuses,
         r_side_income, r_rate_shop, r_employer_equity, r_cashback]


# ----------------------------------------------------------------------------- waterfall
def waterfall(c: Ctx, amount: float) -> dict:
    A, p = ASSUMPTIONS, c.p
    steps = []
    ex = c.monthly_expenses
    if ex and c.liquid < ex:
        steps.append(("starter-emergency-fund", "Starter emergency fund (1 month of expenses)", ex - c.liquid, A["hysa_apy"],
                      "One month of cushion stops a surprise bill from going on a card."))
    m, cur = p["employer_match_pct"], p["k401_contrib_pct"]
    if m and cur is not None and c.income and cur < m:
        steps.append(("k401-match", "Capture the full 401(k) employer match", (m - cur) / 100 * c.income, p["employer_match_rate"],
                      "A match is an instant return that nothing else beats."))
    for d in sorted(c.debts, key=lambda d: -d["apr"]):
        if d["apr"] >= 0.08:
            steps.append((f"debt-{d['name'].lower().replace(' ', '-')}", f"Pay off {d['name']} ({_pct(d['apr'], 1)})", d["balance"], d["apr"],
                          "Paying down debt at this rate saves interest with no market risk, more than the assumed stock return."))
    if ex and c.liquid < ex * p["emergency_months"]:
        steps.append(("full-emergency-fund", f"Finish emergency fund ({p['emergency_months']:g} months)", ex * p["emergency_months"] - max(c.liquid, ex), A["hysa_apy"],
                      "Protects investments from being sold in a downturn."))
    if p["hsa_eligible"]:
        lim = (A["hsa_limit_family"] if p["hsa_family"] else A["hsa_limit_self"]) - (p["hsa_contributed_ytd"] or 0)
        if lim > 0:
            steps.append(("hsa", "Max out the HSA", lim, c.bracket + A["fica_rate"] + 0.0, "Deductible, tax-free growth, tax-free medical withdrawals."))
    ira = A["ira_limit"] + (A["ira_catchup"] if p["age"] >= 50 else 0) - (p["ira_contributed_ytd"] or 0)
    if ira > 0:
        steps.append(("ira", "Fund a Roth/traditional IRA", ira, A["equity_return"], "Tax-sheltered growth with a low-cost index fund."))
    for d in sorted(c.debts, key=lambda d: -d["apr"]):
        if 0.04 <= d["apr"] < 0.08:
            steps.append((f"debt-{d['name'].lower().replace(' ', '-')}", f"Extra payments on {d['name']} ({_pct(d['apr'], 1)})", d["balance"], d["apr"],
                          "Close to expected stock returns: a reasonable split with investing."))
    if any(_acct_bucket(a) == "deferred" for a in c.accounts) or m:
        room = A["k401_limit"] + (A["k401_catchup"] if p["age"] >= 50 else 0) - (p["k401_contributed_ytd"] or 0)
        if room > 0:
            steps.append(("k401-max", "Raise 401(k) toward the annual limit", room, A["equity_return"], "Pre-tax or Roth growth with a high ceiling."))
    steps.append(("taxable", "Taxable index investing toward your target mix", float("inf"), A["equity_return"] * 0.9,
                  "After sheltered space is full, invest in diversified funds; tax drag trims returns."))
    remaining, alloc, ev = float(amount), [], 0.0
    for sid, label, cap, rate, why in steps:
        if remaining <= 0.005:
            break
        put = min(remaining, cap)
        if put <= 0:
            continue
        remaining -= put
        value = put * rate
        ev += value
        alloc.append({"step": sid, "label": label, "amount": round(put, 2), "cap": None if cap == float("inf") else round(cap, 2),
                      "expected_annual_value": round(value, 2), "annual_rate": round(rate, 4), "why": why})
    return {"amount": round(float(amount), 2), "allocations": alloc, "unallocated": round(max(remaining, 0), 2),
            "expected_annual_value": round(ev, 2), "order": [s[0] for s in steps],
            "note": "Order: starter cash, employer match, high-interest debt, full emergency fund, HSA, IRA, mid-rate debt, 401(k), taxable. Rates are assumptions."}


# ----------------------------------------------------------------------------- score / plan
def _clamp(x: float) -> float:
    return max(0.0, min(100.0, x))


def wealth_score(c: Ctx, plays: list[dict]) -> dict:
    if c.empty:
        return {"score": 0, "grade": "n/a", "no_data": True, "sub_scores": {k: {"score": 0, "detail": "No accounts connected."} for k in SCORE_WEIGHTS},
                "levers": [], "message": "Connect an account or load demo data to compute your Wealth Score.", "disclaimer": DISCLAIMER}
    subs: dict[str, dict] = {}
    tgt = c.p["savings_target_pct"] / 100
    if c.savings_rate is None:
        subs["savings"] = {"score": 50, "detail": "No income in the transaction window; neutral score.", "insufficient_data": True}
    else:
        subs["savings"] = {"score": round(_clamp(c.savings_rate / tgt * 100) if tgt else 100), "detail": f"Savings rate {_pct(c.savings_rate)} vs target {_pct(tgt)}."}
    if c.monthly_expenses:
        mo = c.months_liquid
        subs["safety"] = {"score": round(_clamp(mo / c.p["emergency_months"] * 100)), "detail": f"{mo:.1f} months of expenses in cash vs {c.p['emergency_months']:g} target."}
    else:
        subs["safety"] = {"score": 50, "detail": "Monthly expenses unknown; neutral score.", "insufficient_data": True}
    hi = sum(d["balance"] for d in c.debts if d["apr"] >= 0.08)
    lo = sum(d["balance"] for d in c.debts if d["apr"] < 0.08)
    pen = hi / max(c.assets, 1) * 400 + lo / max(c.assets, 1) * 80
    lim = c.p["credit_limit"]
    if lim and c.card_balance:
        pen += max(c.card_balance / lim - 0.3, 0) * 40
    subs["debt"] = {"score": round(_clamp(100 - pen)), "detail": f"High-interest debt {usd(hi)}, other debt {usd(lo)} against {usd(c.assets)} of assets."}
    # diversification
    div, notes = 100.0, []
    if c.invested > 0:
        by = defaultdict(float)
        for h in c.holdings:
            if h["asset_class"] in ("equity", "crypto"):
                by[h["symbol"]] += h["value"]
        top_w = max(by.values()) / c.invested * 100 if by else 0
        if top_w > c.p["concentration_pct"]:
            div -= (top_w - c.p["concentration_pct"]) * 2
            notes.append(f"largest single holding {top_w:.0f}% of invested")
        g = _groups(c)
        if g.get("bonds", 0) / c.invested < 0.02 and c.p["risk_tolerance"] != "aggressive":
            div -= 10
            notes.append("no bond exposure")
        if g.get("crypto", 0) / c.invested > 0.10:
            div -= 10
            notes.append("crypto over 10%")
        n_dup = sum(1 for pl in plays if pl["id"].startswith("fund-overlap-") and pl["id"] != "fund-overlap-index-vs-total")
        div -= 5 * n_dup
        if len(by) + sum(1 for h in c.holdings if h["asset_class"] == "etf") < 3:
            div -= 20
            notes.append("fewer than 3 holdings")
    else:
        div, notes = 40.0, ["nothing invested yet"]
    subs["diversification"] = {"score": round(_clamp(div)), "detail": "; ".join(notes) or "Well spread across holdings."}
    # growth
    if c.assets > 0:
        share = c.invested / c.assets
        g1 = _clamp(share / 0.6 * 100)
        detail = f"{_pct(share)} of assets invested"
        if c.income and c.p["age"]:
            want = next((m for a, m in NW_MULTIPLES if c.p["age"] <= a), 10)
            g2 = _clamp(c.net_worth / (c.income * want) * 100) if want else 100
            g1 = (g1 + g2) / 2
            detail += f"; net worth {c.net_worth / c.income:.1f}x income vs ~{want:g}x benchmark for age {c.p['age']:g}"
        subs["growth"] = {"score": round(g1), "detail": detail}
    else:
        subs["growth"] = {"score": 0, "detail": "No assets."}
    # tax
    t, tnotes = 100.0, []
    for pl in plays:
        w = {"k401-match": 25, "k401-match-check": 10, "ira-room": 12 if c.p["ira_contributed_ytd"] is not None else 6,
             "hsa-room": 12, "asset-location": 10, "tax-loss-harvest": 8, "gain-holding-period": 4}.get(pl["id"])
        if w:
            t -= w
            tnotes.append(pl["id"])
    subs["tax"] = {"score": round(_clamp(t)), "detail": ("Open items: " + ", ".join(tnotes)) if tnotes else "No obvious tax-efficiency gaps."}

    total = sum(subs[k]["score"] * w for k, w in SCORE_WEIGHTS.items())
    by_lever: dict[str, list[dict]] = defaultdict(list)
    for pl in plays:
        by_lever[CATEGORY_TO_LEVER.get(pl["category"], "growth")].append(pl)
    levers = []
    for k, w in SCORE_WEIGHTS.items():
        pts = w * (100 - subs[k]["score"])
        if pts <= 0.05:
            continue
        best = by_lever[k][0] if by_lever.get(k) else None
        levers.append({"sub_score": k, "points_available": round(pts, 1), "current": subs[k]["score"],
                       "action": best["title"] if best else f"Improve {k} (no specific play found)", "play_id": best["id"] if best else None,
                       "est_annual_gain": best["est_annual_gain"] if best else 0})
    levers.sort(key=lambda l: -l["points_available"])
    grade = next(g for lim_, g in [(90, "A"), (80, "B"), (70, "C"), (60, "D"), (-1, "F")] if total >= lim_)
    return {"score": round(total), "grade": grade, "sub_scores": subs, "weights": SCORE_WEIGHTS, "levers": levers[:3], "no_data": False,
            "disclaimer": DISCLAIMER}


def monthly_plan(plays: list[dict], today: date, per_category: int = 2) -> dict:
    chosen, counts = [], defaultdict(int)
    for p in plays:
        if p["id"] == "dividend-income" or counts[p["category"]] >= per_category:
            continue
        if p["est_annual_gain"] <= 0 and p["priority"] <= 0:
            continue
        counts[p["category"]] += 1
        chosen.append(p)
        if len(chosen) == 5:
            break
    actions = [{"rank": i + 1, "play_id": p["id"], "title": p["title"], "action": p["steps"][0] if p["steps"] else p["title"],
                "effort_minutes": p["effort_minutes"], "risk": p["risk"], "annual_impact": p["est_annual_gain"],
                "monthly_impact": round(p["est_annual_gain"] / 12, 2), "needs_live_verification": p["needs_live_verification"]}
               for i, p in enumerate(chosen)]
    return {"month": today.strftime("%Y-%m"), "actions": actions, "total_annual_impact": round(sum(a["annual_impact"] for a in actions), 2),
            "total_effort_minutes": sum(a["effort_minutes"] for a in actions), "disclaimer": DISCLAIMER}


MISSING_HINTS = [
    ("annual_income", "401(k)/IRA phase-outs and savings math use your real salary"),
    ("employer_match_pct", "exact employer match capture"),
    ("k401_contrib_pct", "how much of the match you already capture"),
    ("credit_limit", "credit utilization advice"),
    ("ira_contributed_ytd", "remaining IRA room"),
    ("insurance_premium_annual", "insurance re-shopping estimate"),
    ("realized_gains_ytd", "tax-loss harvesting value"),
    ("monthly_expenses", "emergency-fund target (otherwise estimated from transactions)"),
]


def advise(summary: dict | None, profile: dict | None = None, today: date | None = None) -> dict:
    """Run every rule. `profile` may be partial/raw; it is normalized (ValueError on bad input)."""
    today = today or date.today()
    p = normalize_profile(profile)
    c = Ctx(summary or {}, p, today)
    plays: list[dict] = []
    for rule in RULES:
        plays.extend(rule(c))
    plays.sort(key=lambda x: (-x["priority"], -x["est_annual_gain"], x["id"]))
    for i, pl in enumerate(plays, 1):
        pl["rank"] = i
    raw = profile or {}
    missing = [{"field": f, "unlocks": u} for f, u in MISSING_HINTS if p.get(f) is None or (f == "monthly_expenses" and f not in raw)]
    return {
        "disclaimer": DISCLAIMER, "as_of": today.isoformat(), "rates_as_of": RATES_AS_OF, "data_source": c.source,
        "assumptions": dict(ASSUMPTIONS), "profile": p,
        "inferred": {"annual_income": round(c.income, 2) if c.income else None, "income_inferred": c.income_inferred,
                     "monthly_expenses": round(c.monthly_expenses, 2) if c.monthly_expenses else None,
                     "expenses_inferred": c.expenses_inferred, "months_of_cash": round(c.months_liquid, 1) if c.monthly_expenses else None,
                     "savings_rate": round(c.savings_rate, 4) if c.savings_rate is not None else None, "window_days": c.window_days},
        "missing_inputs": missing,
        "plays": plays,
        "totals": {"count": len(plays), "est_annual_gain": round(sum(x["est_annual_gain"] for x in plays), 2),
                   "est_low": round(sum(x["est_low"] for x in plays), 2), "est_high": round(sum(x["est_high"] for x in plays), 2),
                   "note": "Plays overlap and compete for the same dollars; do not expect the sum."},
        "wealth_score": wealth_score(c, plays), "plan": monthly_plan(plays, today),
        "waterfalls": {"1000": waterfall(c, 1000), "10000": waterfall(c, 10000)},
    }


def waterfall_for(summary: dict | None, profile: dict | None, amount: float) -> dict:
    p = normalize_profile(profile)
    out = waterfall(Ctx(summary or {}, p, date.today()), amount)
    out["disclaimer"] = DISCLAIMER
    out["rates_as_of"] = RATES_AS_OF
    return out
