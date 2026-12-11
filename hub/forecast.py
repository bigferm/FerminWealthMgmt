"""Forecasting engine: Monte Carlo projections, goal odds, per-symbol cones, stress tests, risk,
cash-flow and net-worth trajectories.

Everything here is a pure function of the data you pass in (plus an optional ``seed``), written with
the stdlib only. ``load_inputs`` is the single place that touches the rest of the hub (portfolio
summary and price history, which fall back to demo data offline), so tests never need the network.

These are probabilistic scenarios built from simple, stated assumptions. They are not predictions.
"""
from __future__ import annotations

import calendar
import math
import random
import statistics
from collections import defaultdict
from datetime import date, datetime, timedelta

TRADING_DAYS = 252
RISK_FREE = 0.04
Z = {5: -1.6449, 25: -0.6745, 50: 0.0, 75: 0.6745, 95: 1.6449}
BAND_KEYS = ("p5", "p25", "p50", "p75", "p95")
HORIZONS = (1, 5, 10, 20)
DISCLAIMER = ("Scenario analysis from historical data and stated assumptions. It is not a prediction "
              "or a guarantee of future results.")

# Long-run (annual expected arithmetic return, annual volatility) priors by asset class. Short price
# histories are noisy, so every estimate is blended with these rather than trusted outright.
PRIORS = {"equity": (0.085, 0.28), "etf": (0.07, 0.16), "crypto": (0.12, 0.75),
          "bond": (0.04, 0.06), "cash": (0.035, 0.005), "option": (0.0, 0.80)}
HIST_MU_WEIGHT = 0.3     # weight on in-sample drift
HIST_SIGMA_WEIGHT = 0.5  # weight on in-sample volatility
CORR_SHRINK = 0.5        # weight on the prior correlation


# ----------------------------------------------------------------------------- helpers

def quantile(sorted_vals: list[float], q: float) -> float:
    """Linear-interpolated quantile of an already sorted list (q in 0..1)."""
    if not sorted_vals:
        return 0.0
    pos = max(0.0, min(1.0, q)) * (len(sorted_vals) - 1)
    lo = int(math.floor(pos))
    hi = min(lo + 1, len(sorted_vals) - 1)
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (pos - lo)


def _bands(values: list[float]) -> dict:
    s = sorted(values)
    return {k: quantile(s, int(k[1:]) / 100) for k in BAND_KEYS}


def _clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def norm_cdf(x: float) -> float:
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def closes_of(history) -> list[float]:
    """Accepts a list of floats or of {"close": x} rows; drops junk."""
    out = []
    for h in history or []:
        v = h.get("close") if isinstance(h, dict) else h
        try:
            v = float(v)
        except (TypeError, ValueError):
            continue
        if v > 0 and math.isfinite(v):
            out.append(v)
    return out


def simple_returns(closes: list[float]) -> list[float]:
    return [closes[i] / closes[i - 1] - 1 for i in range(1, len(closes))]


def log_returns(closes: list[float]) -> list[float]:
    return [math.log(closes[i] / closes[i - 1]) for i in range(1, len(closes))]


def _sd(xs: list[float]) -> float:
    return statistics.stdev(xs) if len(xs) > 1 else 0.0


def _corr(a: list[float], b: list[float]) -> float | None:
    n = min(len(a), len(b))
    if n < 30:
        return None
    a, b = a[-n:], b[-n:]
    sa, sb = _sd(a), _sd(b)
    if sa < 1e-12 or sb < 1e-12:
        return None
    ma, mb = sum(a) / n, sum(b) / n
    cov = sum((x - ma) * (y - mb) for x, y in zip(a, b)) / (n - 1)
    return _clamp(cov / (sa * sb), -0.99, 0.99)


def _round(x, n=2):
    return None if x is None else round(x, n)


# ----------------------------------------------------------------------------- asset model

def asset_stats(asset_class: str, closes: list[float] | None) -> dict:
    """Annual expected return and volatility for one asset, shrunk toward the class prior."""
    p_mu, p_sig = PRIORS.get(asset_class, PRIORS["equity"])
    closes = closes or []
    if asset_class == "cash" or len(closes) < 30:
        return {"mu": p_mu, "sigma": p_sig, "hist_mu": None, "hist_sigma": None, "n_obs": len(closes)}
    lr = log_returns(closes)
    h_sig = _sd(lr) * math.sqrt(TRADING_DAYS)
    h_mu = sum(lr) / len(lr) * TRADING_DAYS + 0.5 * h_sig ** 2
    mu = (1 - HIST_MU_WEIGHT) * p_mu + HIST_MU_WEIGHT * _clamp(h_mu, -0.20, 0.30)
    sigma = (1 - HIST_SIGMA_WEIGHT) * p_sig + HIST_SIGMA_WEIGHT * h_sig
    return {"mu": mu, "sigma": max(sigma, 0.001), "hist_mu": h_mu, "hist_sigma": h_sig, "n_obs": len(lr)}


def _prior_corr(ca: str, cb: str) -> float:
    if "cash" in (ca, cb):
        return 0.0
    if ca == cb:
        return {"equity": 0.55, "etf": 0.90, "crypto": 0.70, "bond": 0.70}.get(ca, 0.5)
    pair = {ca, cb}
    if pair == {"equity", "etf"}:
        return 0.75
    if "crypto" in pair:
        return 0.30
    if "bond" in pair:
        return 0.10
    return 0.5


def _normalise_positions(positions: list[dict]) -> list[dict]:
    """Merge duplicates by symbol, drop non-positive values, add weights."""
    agg: dict[str, dict] = {}
    for p in positions or []:
        v = float(p.get("value") or 0)
        if v <= 0:
            continue
        sym = str(p.get("symbol", "?")).upper()
        row = agg.setdefault(sym, {"symbol": sym, "value": 0.0, "asset_class": p.get("asset_class", "equity"),
                                   "sector": p.get("sector")})
        row["value"] += v
    rows = sorted(agg.values(), key=lambda r: -r["value"])
    total = sum(r["value"] for r in rows)
    for r in rows:
        r["weight"] = r["value"] / total if total else 0.0
    return rows


def portfolio_model(positions: list[dict], histories: dict[str, list] | None = None) -> dict:
    """Combine positions into portfolio-level expected return / volatility with a correlation-aware
    covariance (sample correlations shrunk toward asset-class priors)."""
    rows = _normalise_positions(positions)
    histories = {k.upper(): closes_of(v) for k, v in (histories or {}).items()}
    if not rows:
        return {"assets": [], "mu": PRIORS["etf"][0], "sigma": PRIORS["etf"][1], "returns": [],
                "diversification_ratio": 1.0, "empty": True}
    rets: dict[str, list[float]] = {}
    for r in rows:
        c = histories.get(r["symbol"], [])
        r.update(asset_stats(r["asset_class"], c))
        r["has_history"] = r["asset_class"] != "cash" and len(c) >= 30
        if r["has_history"]:
            rets[r["symbol"]] = simple_returns(c)
    n = len(rows)
    var = 0.0
    for i in range(n):
        for j in range(n):
            if i == j:
                rho = 1.0
            else:
                a, b = rows[i], rows[j]
                prior = _prior_corr(a["asset_class"], b["asset_class"])
                sample = _corr(rets.get(a["symbol"], []), rets.get(b["symbol"], []))
                rho = prior if sample is None else (1 - CORR_SHRINK) * prior + CORR_SHRINK * sample
            var += rows[i]["weight"] * rows[j]["weight"] * rows[i]["sigma"] * rows[j]["sigma"] * rho
    sigma = math.sqrt(max(var, 1e-10))
    mu = sum(r["weight"] * r["mu"] for r in rows)
    wavg_sigma = sum(r["weight"] * r["sigma"] for r in rows)

    # historical weighted daily return series for the holdings that have history
    hist_rows = [r for r in rows if r["has_history"]]
    series: list[float] = []
    if hist_rows:
        length = min(len(rets[r["symbol"]]) for r in hist_rows)
        wsum = sum(r["weight"] for r in hist_rows)
        series = [sum(r["weight"] / wsum * rets[r["symbol"]][-length:][t] for r in hist_rows)
                  for t in range(length)]
    return {"assets": rows, "mu": mu, "sigma": sigma, "returns": series, "empty": False,
            "diversification_ratio": wavg_sigma / sigma if sigma else 1.0}


# ----------------------------------------------------------------------------- Monte Carlo core

def _shock_source(model_returns: list[float], method: str):
    """Returns (callable(rng) -> standardised monthly shock, method actually used)."""
    if method == "bootstrap" and len(model_returns) >= 63:
        m, s = sum(model_returns) / len(model_returns), _sd(model_returns)
        if s > 1e-9:
            z = [(r - m) / s for r in model_returns]
            block = 21

            def draw(rng: random.Random) -> float:
                start = rng.randrange(0, len(z) - block + 1)
                return sum(z[start:start + block]) / math.sqrt(block)
            return draw, "bootstrap"
    return (lambda rng: rng.gauss(0.0, 1.0)), "gbm"


def simulate_factors(mu: float, sigma: float, months: int, n_paths: int, seed: int = 42,
                     inflation: float = 0.0, record: list[int] | None = None,
                     model_returns: list[float] | None = None, method: str = "gbm"):
    """Monthly-step simulation of per-path growth factors.

    With contribution c at each month end, value_t = S0 * A_t + c * B_t where A is cumulative growth
    and B the future value of one unit contributed each month. Returns (A, B, method_used) with A[p][k],
    B[p][k] taken at month ``record[k]``. When ``inflation`` > 0 everything is in today's dollars.
    """
    months = max(1, int(months))
    record = record or [months]
    rec = set(record)
    draw, used = _shock_source(model_returns or [], method)
    rng = random.Random(seed)
    drift = (mu - 0.5 * sigma ** 2) / 12 - math.log1p(inflation) / 12
    sd = sigma / math.sqrt(12)
    A, B = [], []
    for _ in range(n_paths):
        a, b = 1.0, 0.0
        ra, rb = [], []
        for m in range(1, months + 1):
            g = math.exp(drift + sd * draw(rng))
            a *= g
            b = b * g + 1.0
            if m in rec:
                ra.append(a)
                rb.append(b)
        A.append(ra)
        B.append(rb)
    return A, B, used


def project_portfolio(start_value: float, mu: float, sigma: float, years: int = 20,
                      monthly_contribution: float = 0.0, inflation: float = 0.0, n_paths: int = 1000,
                      seed: int = 42, model_returns: list[float] | None = None,
                      method: str = "gbm") -> dict:
    """Fan chart of portfolio value. ``inflation`` is an annual rate; 0 means nominal dollars, > 0 means
    results are expressed in today's dollars (contributions then grow with inflation)."""
    years = max(1, min(int(years), 50))
    n_paths = max(50, min(int(n_paths), 10000))
    start_value = max(float(start_value), 0.0)
    months_at = [12 * y for y in range(1, years + 1)]
    A, B, used = simulate_factors(mu, sigma, years * 12, n_paths, seed, inflation, months_at,
                                  model_returns, method)
    fan = [{"year": 0, **{k: start_value for k in BAND_KEYS}, "contributed": start_value,
            "mean": start_value}]
    finals: dict[int, list[float]] = {}
    for k, y in enumerate(range(1, years + 1)):
        vals = [start_value * A[p][k] + monthly_contribution * B[p][k] for p in range(n_paths)]
        contributed = start_value + monthly_contribution * 12 * y
        fan.append({"year": y, **{b: v for b, v in _bands(vals).items()}, "contributed": contributed,
                    "mean": sum(vals) / n_paths})
        finals[y] = vals
    horizons = []
    for y in HORIZONS:
        if y > years:
            continue
        vals, contributed = finals[y], start_value + monthly_contribution * 12 * y
        horizons.append({"years": y, **_bands(vals), "contributed": contributed,
                         "prob_loss": sum(v < contributed for v in vals) / n_paths,
                         "prob_double": sum(v >= 2 * contributed for v in vals) / n_paths})
    return {"start_value": start_value, "years": years, "monthly_contribution": monthly_contribution,
            "inflation": inflation, "real_dollars": inflation > 0, "paths": n_paths, "seed": seed,
            "method": used, "expected_return": mu, "volatility": sigma, "fan": fan, "horizons": horizons,
            "disclaimer": DISCLAIMER}


def goal_probability(start_value: float, target: float, years: float, monthly_contribution: float,
                     mu: float, sigma: float, inflation: float = 0.0, n_paths: int = 2000, seed: int = 42,
                     desired: float = 0.85, model_returns: list[float] | None = None,
                     method: str = "gbm") -> dict:
    """Probability of reaching ``target`` after ``years`` and the monthly contribution needed to reach
    ``desired`` probability. Target is in today's dollars when ``inflation`` > 0, else nominal.

    Because value = S0*A + c*B per path, the contribution a path needs is closed-form, so the answer for
    ``desired`` is just that quantile across paths (no search, and exactly consistent with the odds)."""
    months = max(1, int(round(years * 12)))
    n_paths = max(100, min(int(n_paths), 10000))
    start_value = max(float(start_value), 0.0)
    A, B, used = simulate_factors(mu, sigma, months, n_paths, seed, inflation, [months], model_returns, method)
    a = [x[0] for x in A]
    b = [x[0] for x in B]

    def prob(c: float) -> float:
        return sum(start_value * a[p] + c * b[p] >= target for p in range(n_paths)) / n_paths

    need = sorted(max(0.0, (target - start_value * a[p]) / b[p]) for p in range(n_paths))
    required = quantile(need, desired)
    finals = sorted(start_value * a[p] + monthly_contribution * b[p] for p in range(n_paths))
    ladder = sorted({round(c, 2) for c in (0.0, monthly_contribution, required * 0.5, required, required * 1.5)})
    p_now = prob(monthly_contribution)
    verdict = ("on track" if p_now >= desired else "borderline" if p_now >= 0.6 else "behind")
    return {"target": target, "years": years, "start_value": start_value,
            "monthly_contribution": monthly_contribution, "inflation": inflation,
            "real_dollars": inflation > 0, "probability": p_now, "verdict": verdict,
            "desired_probability": desired, "required_monthly_for_desired": required,
            "extra_monthly_needed": max(0.0, required - monthly_contribution),
            "final_value": {"p10": quantile(finals, 0.10), "p50": quantile(finals, 0.50),
                            "p90": quantile(finals, 0.90)},
            "probability_by_contribution": [{"monthly": c, "probability": prob(c)} for c in ladder],
            "paths": n_paths, "seed": seed, "method": used, "expected_return": mu, "volatility": sigma,
            "disclaimer": DISCLAIMER}


# ----------------------------------------------------------------------------- per-symbol

def max_drawdown(closes: list[float]) -> float:
    """Worst peak-to-trough fall as a negative fraction (0 if none)."""
    peak, worst = 0.0, 0.0
    for c in closes:
        peak = max(peak, c)
        if peak:
            worst = min(worst, c / peak - 1)
    return worst


def _regime(ratio: float) -> str:
    return "calm" if ratio < 0.75 else "normal" if ratio < 1.25 else "elevated" if ratio < 1.75 else "stressed"


def symbol_forecast(symbol: str, history, asset_class: str = "equity", horizons_days=(30, 90, 180)) -> dict:
    """Trend, momentum, volatility regime, price cones, drawdown, Sharpe-like stat and an outlook label."""
    closes = closes_of(history)
    out = {"symbol": symbol.upper(), "asset_class": asset_class, "disclaimer": DISCLAIMER}
    if len(closes) < 20:
        return {**out, "available": False, "reason": "Not enough price history (need at least 20 days)."}
    n = len(closes)
    last = closes[-1]
    lr = log_returns(closes)
    ann_vol = _sd(lr) * math.sqrt(TRADING_DAYS)
    hist_mu = sum(lr) / len(lr) * TRADING_DAYS + 0.5 * ann_vol ** 2

    # trend: price vs long average, plus regression slope of log price
    s_win = min(50, max(5, n // 3))
    l_win = min(200, max(s_win + 5, int(n * 0.8)))
    sma_s, sma_l = sum(closes[-s_win:]) / s_win, sum(closes[-l_win:]) / min(l_win, n)
    ys = [math.log(c) for c in closes]
    xs = list(range(n))
    mx, my = sum(xs) / n, sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs)
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx
    ss_tot = sum((y - my) ** 2 for y in ys)
    r2 = 1 - sum((y - (my + slope * (x - mx))) ** 2 for x, y in zip(xs, ys)) / ss_tot if ss_tot else 0.0
    vs_long = last / sma_l - 1
    trend_dir = "up" if vs_long > 0.02 and sma_s > sma_l else "down" if vs_long < -0.02 and sma_s < sma_l else "sideways"

    def ret(d):
        return closes[-1] / closes[-1 - d] - 1 if n > d else None
    mom = {"1m": ret(21), "3m": ret(63), "6m": ret(126)}
    mom_vals = [v for v in mom.values() if v is not None]
    mom_score = _clamp(sum(mom_vals) / len(mom_vals) / 0.15, -1, 1) if mom_vals else 0.0

    recent = _sd(lr[-21:]) * math.sqrt(TRADING_DAYS) if len(lr) >= 21 else ann_vol
    ratio = recent / ann_vol if ann_vol else 1.0
    regime = _regime(ratio)
    dd = max_drawdown(closes)
    cur_dd = last / max(closes) - 1
    sharpe = (hist_mu - RISK_FREE) / ann_vol if ann_vol else 0.0

    # cones: blended drift, volatility tilted by the current regime
    p_mu, _ = PRIORS.get(asset_class, PRIORS["equity"])
    mu = (1 - HIST_MU_WEIGHT) * p_mu + HIST_MU_WEIGHT * _clamp(hist_mu, -0.20, 0.30)
    sigma = max(ann_vol * (0.5 + 0.5 * _clamp(ratio, 0.7, 1.5)), 0.01)
    cones = []
    for d in horizons_days:
        t = d / 365
        c, s = (mu - 0.5 * sigma ** 2) * t, sigma * math.sqrt(t)
        cones.append({"days": d, "median": last * math.exp(c),
                      "low_1s": last * math.exp(c - s), "high_1s": last * math.exp(c + s),
                      "low_2s": last * math.exp(c - 2 * s), "high_2s": last * math.exp(c + 2 * s),
                      "prob_up": norm_cdf(c / s)})

    # outlook
    trend_score = _clamp(vs_long / 0.10, -1, 1)
    score = 0.5 * trend_score + 0.5 * mom_score - {"calm": 0.0, "normal": 0.0, "elevated": 0.2, "stressed": 0.4}[regime]
    label = ("Constructive" if score > 0.35 else "Mildly constructive" if score > 0.1 else
             "Neutral" if score >= -0.1 else "Mildly cautious" if score >= -0.35 else "Cautious")
    agree = 1.0 if (trend_score > 0) == (mom_score > 0) and abs(trend_score) > 0.1 and abs(mom_score) > 0.1 else 0.3
    confidence = _clamp(0.4 * agree + 0.3 * min(n / TRADING_DAYS, 1) + 0.3 * _clamp(r2, 0, 1), 0.05, 0.7)
    level = "low" if confidence < 0.4 else "moderate"
    summary = (f"{out['symbol']} is trending {trend_dir} ({vs_long * 100:+.1f}% vs its {l_win}-day average) with "
               f"{regime} volatility ({ann_vol * 100:.0f}% annualised). Outlook: {label.lower()}, {level} confidence "
               f"({confidence * 100:.0f}%). This is a read of recent price behaviour, not a prediction or a guarantee.")
    return {**out, "available": True, "last_price": last, "observations": n,
            "trend": {"direction": trend_dir, "sma_short": sma_s, "sma_long": sma_l, "short_window": s_win,
                      "long_window": l_win, "vs_long_pct": vs_long * 100, "slope_annual_pct": (math.exp(slope * TRADING_DAYS) - 1) * 100,
                      "r_squared": r2},
            "momentum": {"ret_1m_pct": _round(mom["1m"] and mom["1m"] * 100), "ret_3m_pct": _round(mom["3m"] and mom["3m"] * 100),
                         "ret_6m_pct": _round(mom["6m"] and mom["6m"] * 100), "score": mom_score},
            "volatility": {"annual_pct": ann_vol * 100, "recent_annual_pct": recent * 100, "ratio": ratio, "regime": regime},
            "max_drawdown_pct": dd * 100, "current_drawdown_pct": cur_dd * 100,
            "sharpe": sharpe, "sharpe_note": "In-sample return over the history window vs a 4% risk-free rate.",
            "assumed_return_pct": mu * 100, "assumed_volatility_pct": sigma * 100, "cones": cones,
            "outlook": {"label": label, "score": score, "confidence": confidence, "confidence_level": level,
                        "summary": summary,
                        "caveat": "Not a prediction or a guarantee: past price behaviour does not assure future results."}}


# ----------------------------------------------------------------------------- scenarios

SCENARIOS = {
    "financial_crisis": {"label": "2008-style financial crisis", "description": "Equities fall about 50%, crypto 60%, bonds gain.",
                         "shocks": {"equity": -0.50, "etf": -0.45, "crypto": -0.60, "bond": 0.05, "cash": 0.0, "option": -0.80}},
    "rate_shock": {"label": "Rate shock (+200 bp)", "description": "Yields jump; long-duration growth and bonds suffer.",
                   "shocks": {"equity": -0.12, "etf": -0.10, "crypto": -0.25, "bond": -0.12, "cash": 0.0, "option": -0.40},
                   "sector": {"Technology": -0.20, "Communication": -0.15, "Consumer Cyclical": -0.15}},
    "tech_crash": {"label": "Tech crash (-35%)", "description": "Technology sells off 35%, spilling into the rest of the market.",
                   "shocks": {"equity": -0.10, "etf": -0.15, "crypto": -0.40, "bond": 0.02, "cash": 0.0, "option": -0.50},
                   "sector": {"Technology": -0.35, "Communication": -0.25, "Consumer Cyclical": -0.20}},
    "stagflation": {"label": "Stagflation", "description": "High inflation, weak growth: stocks and bonds fall, cash loses purchasing power.",
                    "shocks": {"equity": -0.20, "etf": -0.18, "crypto": -0.30, "bond": -0.10, "cash": -0.03, "option": -0.50},
                    "sector": {"Energy": 0.05, "Consumer Defensive": -0.08}},
    "bull_case": {"label": "Bull case", "description": "Strong growth and falling rates lift risk assets.",
                  "shocks": {"equity": 0.30, "etf": 0.25, "crypto": 0.60, "bond": 0.03, "cash": 0.01, "option": 0.40}},
}


def stress_test(positions: list[dict], scenarios: dict | None = None) -> dict:
    """Apply each scenario's shocks to the actual holdings (sector overrides win over class shocks)."""
    rows = _normalise_positions(positions)
    total = sum(r["value"] for r in rows)
    out = []
    for key, sc in (scenarios or SCENARIOS).items():
        impacts = []
        by_class: dict[str, float] = defaultdict(float)
        for r in rows:
            cls = r["asset_class"]
            shock = sc["shocks"].get(cls, sc["shocks"].get("equity", 0.0))
            if cls in ("equity",) and r.get("sector") in sc.get("sector", {}):
                shock = sc["sector"][r["sector"]]
            delta = r["value"] * shock
            by_class[cls] += delta
            impacts.append({"symbol": r["symbol"], "asset_class": cls, "value": r["value"],
                            "shock_pct": shock * 100, "change": delta})
        change = sum(i["change"] for i in impacts)
        impacts.sort(key=lambda i: i["change"])
        out.append({"key": key, "label": sc["label"], "description": sc["description"],
                    "change": change, "change_pct": change / total * 100 if total else 0.0,
                    "new_value": total + change,
                    "by_class": [{"asset_class": k, "change": v} for k, v in sorted(by_class.items(), key=lambda kv: kv[1])],
                    "worst_hit": impacts[:3] if change < 0 else impacts[-3:][::-1]})
    return {"portfolio_value": total, "scenarios": out, "disclaimer": DISCLAIMER}


# ----------------------------------------------------------------------------- risk

def risk_metrics(positions: list[dict], histories: dict[str, list] | None = None,
                 benchmark: list | None = None) -> dict:
    model = portfolio_model(positions, histories)
    rows = model["assets"]
    if not rows:
        return {"empty": True, "volatility_pct": None, "beta": None, "hhi": None, "top3_weight_pct": None,
                "diversification_score": None, "warnings": ["No positions to analyse."], "disclaimer": DISCLAIMER}
    holdings = [r for r in rows if r["asset_class"] != "cash"]
    cash_pct = sum(r["weight"] for r in rows if r["asset_class"] == "cash") * 100
    hw = sum(r["weight"] for r in holdings)
    hhi = sum((r["weight"] / hw) ** 2 for r in holdings) if hw else 1.0
    eff_n = 1 / hhi if hhi else 1.0
    top3 = sorted((r["weight"] for r in rows), reverse=True)[:3]
    classes = {r["asset_class"] for r in rows if r["weight"] > 0.01}
    div_ratio = model["diversification_ratio"]
    score = 100 * (0.5 * min(1.0, (eff_n - 1) / 9) + 0.3 * min(1.0, (len(classes) - 1) / 3)
                   + 0.2 * _clamp((div_ratio - 1) / 0.5, 0, 1))
    beta = None
    bench = closes_of(benchmark)
    if len(bench) >= 31 and model["returns"]:
        pr, mr = model["returns"], simple_returns(bench)
        n = min(len(pr), len(mr))
        if n >= 30:
            pr, mr = pr[-n:], mr[-n:]
            mm, pm = sum(mr) / n, sum(pr) / n
            var_m = sum((x - mm) ** 2 for x in mr) / (n - 1)
            if var_m > 1e-12:
                beta = sum((x - mm) * (y - pm) for x, y in zip(mr, pr)) / (n - 1) / var_m
    sigma, mu = model["sigma"], model["mu"]
    var95_month = max(0.0, -(mu / 12 - 1.6449 * sigma / math.sqrt(12)))
    warnings = []
    if rows and rows[0]["asset_class"] != "cash" and rows[0]["weight"] > 0.25:
        warnings.append(f"{rows[0]['symbol']} is {rows[0]['weight'] * 100:.0f}% of the portfolio.")
    if sum(top3) > 0.6:
        warnings.append(f"Top 3 positions are {sum(top3) * 100:.0f}% of the portfolio.")
    crypto = sum(r["weight"] for r in rows if r["asset_class"] == "crypto")
    if crypto > 0.1:
        warnings.append(f"Crypto is {crypto * 100:.0f}% of the portfolio and drives much of the volatility.")
    if cash_pct < 3:
        warnings.append("Cash buffer is under 3% of the portfolio.")
    return {"empty": False, "volatility_pct": sigma * 100, "expected_return_pct": mu * 100,
            "beta": beta, "beta_note": "Regression of weighted holdings' daily returns on SPY; null without enough history.",
            "var95_1m_pct": var95_month * 100, "hhi": hhi, "effective_positions": eff_n,
            "top3_weight_pct": sum(top3) * 100, "cash_pct": cash_pct, "asset_classes": sorted(classes),
            "diversification_ratio": div_ratio, "diversification_score": score, "warnings": warnings,
            "positions": [{"symbol": r["symbol"], "weight_pct": r["weight"] * 100, "volatility_pct": r["sigma"] * 100,
                           "expected_return_pct": r["mu"] * 100} for r in rows],
            "disclaimer": DISCLAIMER}


# ----------------------------------------------------------------------------- cash flow

FIXED_CATEGORIES = {"housing", "subscriptions", "utilities", "income", "insurance", "loans", "rent"}


def _d(s) -> date:
    return s if isinstance(s, date) and not isinstance(s, datetime) else date.fromisoformat(str(s)[:10])


def _add_months(d: date, k: int = 1) -> date:
    m = d.month - 1 + k
    y, m = d.year + m // 12, m % 12 + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def cashflow_forecast(transactions: list[dict], liquid_balance: float = 0.0, days: int = 90,
                      today: date | None = None) -> dict:
    """Project the next ``days`` of income and spend. Repeating items (same description at a steady
    interval, or fixed-type categories seen once) are scheduled; everything else becomes an average
    daily rate with a spread taken from the observed day-to-day variation."""
    today = today or date.today()
    days = max(1, min(int(days), 366))
    tx = []
    for t in transactions or []:
        try:
            tx.append({"date": _d(t["date"]), "description": str(t.get("description", "")), "amount": float(t["amount"]),
                       "category": str(t.get("category", "Other"))})
        except (KeyError, ValueError, TypeError):
            continue
    base = {"today": today.isoformat(), "start_balance": liquid_balance, "days": days, "disclaimer": DISCLAIMER}
    if not tx:
        flat = [{"date": (today + timedelta(days=i)).isoformat(), "balance": liquid_balance, "low": liquid_balance,
                 "high": liquid_balance} for i in range(1, days + 1)]
        return {**base, "empty": True, "daily": flat, "upcoming": [], "monthly_income": 0.0, "monthly_spend": 0.0,
                "monthly_net": 0.0, "end_of_month": {"date": _eom(today).isoformat(), "balance": liquid_balance, "low": liquid_balance, "high": liquid_balance},
                "runway_months": None, "runway_months_no_income": None, "recurring": []}
    window = max(1, (max(t["date"] for t in tx) - min(t["date"] for t in tx)).days + 1)
    groups: dict[str, list[dict]] = defaultdict(list)
    for t in tx:
        groups[t["description"].strip().lower()].append(t)

    recurring, variable = [], []
    for g in groups.values():
        g.sort(key=lambda t: t["date"])
        amt = statistics.median(t["amount"] for t in g)
        if len(g) >= 2:
            gaps = [(g[i]["date"] - g[i - 1]["date"]).days for i in range(1, len(g))]
            period = statistics.median(gaps)
            if 6 <= period <= 40 and (len(gaps) < 2 or _sd(gaps) <= 3) and (max(abs(x - amt) for x in (t["amount"] for t in g)) <= abs(amt) * 0.2 + 1):
                recurring.append({"description": g[0]["description"], "amount": amt, "period_days": int(round(period)),
                                  "last": g[-1]["date"], "category": g[0]["category"], "monthly": False})
                continue
        elif g[0]["category"].lower() in FIXED_CATEGORIES:
            recurring.append({"description": g[0]["description"], "amount": amt, "period_days": 30,
                              "last": g[0]["date"], "category": g[0]["category"], "monthly": True})
            continue
        variable.extend(g)

    by_day: dict[date, float] = defaultdict(float)
    for t in variable:
        by_day[t["date"]] += t["amount"]
    start = min(t["date"] for t in tx)
    series = [by_day.get(start + timedelta(days=i), 0.0) for i in range(window)]
    var_mean = sum(series) / window
    var_sd = _sd(series)

    events: list[dict] = []
    horizon_end = today + timedelta(days=days)
    for r in recurring:
        nxt = r["last"]
        for _ in range(400):
            nxt = _add_months(nxt) if r["monthly"] else nxt + timedelta(days=r["period_days"])
            if nxt > today:
                break
        while nxt <= horizon_end:
            events.append({"date": nxt, "description": r["description"], "amount": r["amount"], "category": r["category"]})
            nxt = _add_months(nxt) if r["monthly"] else nxt + timedelta(days=r["period_days"])
    by_event: dict[date, float] = defaultdict(float)
    for e in events:
        by_event[e["date"]] += e["amount"]

    daily, bal = [], liquid_balance
    for i in range(1, days + 1):
        d = today + timedelta(days=i)
        bal += by_event.get(d, 0.0) + var_mean
        spread = 1.2816 * var_sd * math.sqrt(i)
        daily.append({"date": d.isoformat(), "balance": bal, "low": bal - spread, "high": bal + spread})

    def monthly_flows():
        scale = 30.0
        inc = sum(r["amount"] * scale / r["period_days"] for r in recurring if r["amount"] > 0) + max(var_mean, 0) * scale
        spend = -sum(r["amount"] * scale / r["period_days"] for r in recurring if r["amount"] < 0) + max(-var_mean, 0) * scale
        return inc, spend
    m_in, m_out = monthly_flows()
    net = m_in - m_out
    eom = _eom(today)
    if eom <= today:
        eom = _eom(today + timedelta(days=1))
    eom_pt = next((p for p in daily if p["date"] == eom.isoformat()), daily[-1])
    return {**base, "empty": False, "monthly_income": m_in, "monthly_spend": m_out, "monthly_net": net,
            "variable_daily_mean": var_mean, "variable_daily_sd": var_sd,
            "end_of_month": {"date": eom_pt["date"], "balance": eom_pt["balance"], "low": eom_pt["low"], "high": eom_pt["high"]},
            "end_of_horizon": daily[-1],
            "runway_months": liquid_balance / -net if net < 0 and liquid_balance > 0 else None,
            "runway_months_no_income": liquid_balance / m_out if m_out > 0 and liquid_balance > 0 else None,
            "recurring": [{"description": r["description"], "amount": r["amount"], "every_days": r["period_days"] if not r["monthly"] else "monthly",
                           "category": r["category"]} for r in sorted(recurring, key=lambda r: r["amount"])],
            "upcoming": [{**e, "date": e["date"].isoformat()} for e in sorted(events, key=lambda e: e["date"])[:20]],
            "daily": daily}


def _eom(d: date) -> date:
    return date(d.year, d.month, calendar.monthrange(d.year, d.month)[1])


# ----------------------------------------------------------------------------- net worth

def demo_networth_history(end: float, today: date | None = None) -> list[dict]:
    """Same synthetic year of weekly points the dashboard shows in demo mode."""
    today = today or date.today()
    out = []
    for i in range(53):
        f = i / 52
        v = end * (0.78 + 0.22 * f) + end * 0.025 * math.sin(i / 3.1) - end * 0.04 * math.exp(-((i - 18) ** 2) / 20)
        out.append({"taken_at": (today - timedelta(weeks=52 - i)).isoformat(), "net_worth": round(v, 2)})
    if out:
        out[-1]["net_worth"] = end
    return out


def networth_forecast(history: list[dict], years: int = 5, monthly_contribution: float = 0.0,
                      current: float | None = None) -> dict:
    """Extend the net-worth history: fit a log-linear growth rate, measure residual volatility, and fan
    out lognormal bands. Drift is clamped to a sane range; with too little history, fall back to priors."""
    years = max(1, min(int(years), 40))
    pts = []
    for h in history or []:
        try:
            pts.append((_d(h.get("taken_at") or h.get("date")), float(h["net_worth"])))
        except (KeyError, ValueError, TypeError):
            continue
    pts = sorted(p for p in pts if p[1] > 0)
    start_val = current if current is not None else (pts[-1][1] if pts else 0.0)
    drift, vol, basis = 0.05, 0.08, "prior"
    if len(pts) >= 5 and (pts[-1][0] - pts[0][0]).days >= 30:
        t0 = pts[0][0]
        xs = [(d - t0).days / 365 for d, _ in pts]
        ys = [math.log(v) for _, v in pts]
        mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
        sxx = sum((x - mx) ** 2 for x in xs)
        slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx if sxx else 0.0
        steps = [(ys[i] - ys[i - 1], max(xs[i] - xs[i - 1], 1 / 365)) for i in range(1, len(xs))]
        vol = _clamp(_sd([dy - slope * dt for dy, dt in steps]) / math.sqrt(statistics.mean(dt for _, dt in steps)), 0.01, 0.6)
        drift = 0.5 * _clamp(slope, -0.10, 0.25) + 0.5 * 0.05  # half history, half a modest prior
        basis = f"{len(pts)} snapshots over {(pts[-1][0] - pts[0][0]).days} days"
    points = [{"month": 0, **{k: start_val for k in BAND_KEYS}}]
    v = start_val
    mean_path = [v]
    for m in range(1, years * 12 + 1):
        v = v * math.exp(drift / 12) + monthly_contribution
        mean_path.append(v)
    for m in range(12, years * 12 + 1, 12):
        # lognormal spread around the contribution-adjusted expected path
        s = vol * math.sqrt(m / 12)
        med = mean_path[m] * math.exp(-0.5 * s ** 2)
        points.append({"month": m, **{f"p{q}": med * math.exp(Z[q] * s) for q in (5, 25, 50, 75, 95)}})
    last_date = pts[-1][0] if pts else date.today()
    for p in points:
        p["date"] = _add_months(last_date, p["month"]).isoformat()
    return {"start_value": start_val, "years": years, "monthly_contribution": monthly_contribution,
            "annual_drift": drift, "annual_volatility": vol, "basis": basis, "history_points": len(pts),
            "projection": points, "history": [{"date": d.isoformat(), "net_worth": v} for d, v in pts[-60:]],
            "disclaimer": DISCLAIMER}


# ----------------------------------------------------------------------------- hub data loader

def _live_symbol(sym: str, asset_class: str) -> str:
    return f"{sym}-USD" if asset_class == "crypto" and "-" not in sym else sym


def load_inputs(max_symbols: int = 25) -> dict:
    """Pull positions, histories and cash-flow inputs from the hub. Offline this is all demo data."""
    from . import portfolio
    from .market import quotes
    s = portfolio.summary()
    pos = []
    for a in s["accounts"]:
        for h in a["holdings"]:
            pos.append({"symbol": h["symbol"], "value": h["value"], "asset_class": h["asset_class"],
                        "sector": quotes.SECTORS.get(h["symbol"])})
    cash = sum(x["value"] for x in s["allocation"] if x["key"] == "cash")
    if cash > 0:
        pos.append({"symbol": "CASH", "value": cash, "asset_class": "cash", "sector": None})
    rows = _normalise_positions(pos)
    hist = {}
    for r in rows[:max_symbols]:
        if r["asset_class"] != "cash":
            hist[r["symbol"]] = closes_of(quotes.history(_live_symbol(r["symbol"], r["asset_class"]), "1y"))
    liquid = sum(a["balance"] for a in s["accounts"] if a["type"] in ("checking", "savings", "credit"))
    return {"summary": s, "positions": rows, "histories": hist, "benchmark": closes_of(quotes.history("SPY", "1y")),
            "start_value": sum(r["value"] for r in rows), "transactions": s["transactions"],
            "liquid_balance": liquid, "history_source": "live" if quotes.live_available() else "demo"}
