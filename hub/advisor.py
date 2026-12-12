"""Money moves: what to keep, trim, let go of and add, from the positions Ferminal can see.

Looks through every fund to the stocks inside it, so overlap (two funds that hold the same
companies) and hidden concentration (AAPL held directly and again inside three funds) show up.
Compares the mix with a long-horizon target and ranks the moves by the dollars they touch.
Read-only research: it suggests, it never trades.
"""
from collections import defaultdict

from . import portfolio

IRA_LIMIT = 7500  # IRS: unchanged for 2026 and 2027

# What sits inside the common funds: approximate top-holding weights (%), sector weights (%),
# where the money is (us / intl / em), company size, and asset type. Index weights drift a little
# month to month; these are close enough to judge overlap and exposure.
SP500_TOP = {"NVDA": 7.5, "MSFT": 6.5, "AAPL": 6.3, "AMZN": 3.9, "META": 2.9, "AVGO": 2.6, "GOOGL": 2.1, "GOOG": 1.7,
             "TSLA": 2.0, "BRK-B": 1.6, "JPM": 1.5, "LLY": 1.2, "V": 1.0, "NFLX": 0.8, "XOM": 0.8, "COST": 0.8,
             "WMT": 0.8, "MA": 0.8, "ORCL": 0.7, "UNH": 0.6}
SP500_SECTORS = {"Technology": 34, "Financials": 13, "Consumer cyclical": 10.5, "Communication": 10, "Healthcare": 9,
                 "Industrials": 8, "Consumer staples": 5, "Energy": 3, "Utilities": 2.5, "Real estate": 2, "Materials": 2}
FAMILIES = {
    "sp500": {"label": "S&P 500", "top": SP500_TOP, "sectors": SP500_SECTORS, "size": {"large": 100}},
    "us_total": {"label": "Total US market", "top": {k: v * 0.86 for k, v in SP500_TOP.items()}, "sectors": SP500_SECTORS,
                 "size": {"large": 74, "small": 26}},
    "nasdaq100": {"label": "Nasdaq-100", "top": {"NVDA": 9, "MSFT": 8, "AAPL": 8, "AMZN": 5.5, "AVGO": 5, "META": 3.6,
                  "GOOGL": 2.7, "GOOG": 2.5, "TSLA": 3, "NFLX": 1.9, "COST": 2.4, "PLTR": 2, "AMD": 1.6, "CSCO": 1.4},
                  "sectors": {"Technology": 52, "Communication": 15, "Consumer cyclical": 13, "Consumer staples": 5, "Healthcare": 5,
                              "Industrials": 4, "Utilities": 1}, "size": {"large": 100}},
    "us_growth": {"label": "US large growth", "top": {"NVDA": 12, "MSFT": 11, "AAPL": 11, "AMZN": 6.5, "META": 5, "AVGO": 4.5,
                  "GOOGL": 3.5, "GOOG": 3, "TSLA": 3.5, "LLY": 2, "V": 1.6, "MA": 1.4, "NFLX": 1.4, "COST": 1.4},
                  "sectors": {"Technology": 50, "Consumer cyclical": 16, "Communication": 13, "Financials": 7, "Healthcare": 5,
                              "Industrials": 5, "Consumer staples": 2, "Real estate": 2}, "size": {"large": 100}},
    "tech": {"label": "US technology", "top": {"NVDA": 16, "AAPL": 14, "MSFT": 12, "AVGO": 5, "ORCL": 2, "AMD": 1.7, "CRM": 1.6,
             "CSCO": 1.6, "IBM": 1.5}, "sectors": {"Technology": 100}, "size": {"large": 90, "small": 10}},
    "semis": {"label": "Semiconductors", "top": {"NVDA": 20, "TSM": 10, "AVGO": 8, "AMD": 5, "ASML": 5, "QCOM": 4, "MU": 4, "INTC": 3},
              "sectors": {"Technology": 100}, "size": {"large": 100}, "region": {"us": 80, "intl": 10, "em": 10}},
    "dividend": {"label": "US dividend", "top": {"ABBV": 4, "CVX": 4, "HD": 4, "KO": 4, "PEP": 4, "VZ": 4, "AMGN": 4, "CSCO": 4,
                 "BMY": 4, "MO": 4, "TXN": 4, "LMT": 4}, "sectors": {"Energy": 19, "Consumer staples": 19, "Healthcare": 16,
                 "Industrials": 12, "Financials": 9, "Technology": 9, "Consumer cyclical": 8, "Communication": 5, "Materials": 3},
                 "size": {"large": 100}},
    "high_div": {"label": "US dividend growth", "top": {"JPM": 4, "AVGO": 4, "MSFT": 3.5, "AAPL": 3.5, "XOM": 2.8, "JNJ": 2.2, "HD": 2,
                 "PG": 2, "ABBV": 2, "WMT": 1.9}, "sectors": {"Financials": 21, "Technology": 18, "Healthcare": 12, "Industrials": 13,
                 "Consumer staples": 12, "Energy": 8, "Consumer cyclical": 6, "Utilities": 5, "Materials": 3, "Communication": 2},
                 "size": {"large": 100}},
    "intl_dev": {"label": "International developed", "top": {"ASML": 1.3}, "region": {"intl": 100},
                 "sectors": {"Financials": 22, "Industrials": 18, "Healthcare": 10, "Consumer cyclical": 10, "Technology": 9,
                             "Consumer staples": 8, "Materials": 7, "Energy": 4, "Communication": 4, "Utilities": 3, "Real estate": 2},
                 "size": {"large": 85, "small": 15}},
    "intl_total": {"label": "Total international", "top": {"TSM": 2.5, "ASML": 1}, "region": {"intl": 75, "em": 25},
                   "sectors": {"Financials": 22, "Industrials": 15, "Technology": 14, "Consumer cyclical": 11, "Healthcare": 8,
                               "Consumer staples": 7, "Materials": 7, "Communication": 6, "Energy": 5, "Utilities": 3, "Real estate": 2},
                   "size": {"large": 85, "small": 15}},
    "em": {"label": "Emerging markets", "top": {"TSM": 9, "BABA": 2.5, "PDD": 1}, "region": {"em": 100},
           "sectors": {"Technology": 24, "Financials": 23, "Consumer cyclical": 13, "Communication": 10, "Materials": 7, "Industrials": 7,
                       "Energy": 5, "Consumer staples": 5, "Healthcare": 4, "Utilities": 2}, "size": {"large": 90, "small": 10}},
    "global": {"label": "Whole world", "top": {k: v * 0.6 for k, v in SP500_TOP.items()} | {"TSM": 0.9},
               "region": {"us": 63, "intl": 28, "em": 9}, "sectors": {"Technology": 26, "Financials": 16, "Consumer cyclical": 11,
               "Industrials": 11, "Healthcare": 10, "Communication": 8, "Consumer staples": 6, "Energy": 4, "Materials": 4,
               "Utilities": 2.5, "Real estate": 2}, "size": {"large": 88, "small": 12}},
    "small": {"label": "US small companies", "top": {}, "sectors": {"Industrials": 18, "Financials": 18, "Consumer cyclical": 14,
              "Technology": 12, "Healthcare": 12, "Energy": 7, "Real estate": 7, "Materials": 6, "Consumer staples": 3, "Utilities": 3},
              "size": {"small": 100}},
    "mid": {"label": "US mid-size companies", "top": {}, "sectors": {"Industrials": 18, "Financials": 16, "Technology": 14,
            "Consumer cyclical": 12, "Healthcare": 10, "Real estate": 8, "Materials": 6, "Utilities": 6, "Energy": 5, "Consumer staples": 5},
            "size": {"small": 100}},
    "innovation": {"label": "Active innovation", "top": {"TSLA": 10, "COIN": 8, "ROKU": 7, "PLTR": 6, "HOOD": 5, "SHOP": 5, "CRSP": 4},
                   "sectors": {"Technology": 45, "Healthcare": 20, "Financials": 15, "Communication": 10, "Consumer cyclical": 10},
                   "size": {"large": 50, "small": 50}},
    "covered_call": {"label": "Covered-call income", "top": {k: v * 0.6 for k, v in SP500_TOP.items()}, "sectors": SP500_SECTORS,
                     "size": {"large": 100}},
    "financials": {"label": "US financials", "top": {"BRK-B": 12, "JPM": 10, "V": 8, "MA": 6}, "sectors": {"Financials": 100}, "size": {"large": 100}},
    "energy": {"label": "US energy", "top": {"XOM": 23, "CVX": 16}, "sectors": {"Energy": 100}, "size": {"large": 100}},
    "health": {"label": "US healthcare", "top": {"LLY": 12, "UNH": 7, "JNJ": 6, "ABBV": 6}, "sectors": {"Healthcare": 100}, "size": {"large": 100}},
    "us_value": {"label": "US large value", "top": {"BRK-B": 3.5, "JPM": 3, "XOM": 2.2, "JNJ": 1.8, "WMT": 1.6, "PG": 1.6, "UNH": 1.5,
                 "ABBV": 1.4, "HD": 1.3, "BAC": 1.2}, "sectors": {"Financials": 22, "Healthcare": 15, "Industrials": 14, "Consumer staples": 9,
                 "Energy": 8, "Technology": 9, "Utilities": 5, "Communication": 4, "Consumer cyclical": 5, "Materials": 4, "Real estate": 5},
                 "size": {"large": 100}},
    "fund": {"label": "Fund", "size": {"large": 100}},   # a fund Ferminal has no look-through data for
    "bonds": {"label": "Bonds", "asset": "bonds"},
    "tbills": {"label": "Treasury bills", "asset": "cash"},
    "reit": {"label": "Real estate (REITs)", "asset": "real_estate"},
    "gold": {"label": "Gold", "asset": "gold"},
    "bitcoin": {"label": "Bitcoin", "asset": "crypto"},
}
# ticker: (family, expense ratio %)
FUNDS = {
    "VOO": ("sp500", .03), "SPY": ("sp500", .0945), "IVV": ("sp500", .03), "SPLG": ("sp500", .02), "FXAIX": ("sp500", .015),
    "SWPPX": ("sp500", .02), "VFIAX": ("sp500", .04), "VTI": ("us_total", .03), "ITOT": ("us_total", .03), "SCHB": ("us_total", .03),
    "FSKAX": ("us_total", .015), "FZROX": ("us_total", 0), "SWTSX": ("us_total", .03), "VTSAX": ("us_total", .04),
    "QQQ": ("nasdaq100", .20), "QQQM": ("nasdaq100", .15), "VUG": ("us_growth", .04), "SCHG": ("us_growth", .04),
    "SPYG": ("us_growth", .04), "IWF": ("us_growth", .19), "MGK": ("us_growth", .07), "VGT": ("tech", .09), "XLK": ("tech", .08),
    "FTEC": ("tech", .084), "SMH": ("semis", .35), "SOXX": ("semis", .35), "SCHD": ("dividend", .06), "VYM": ("high_div", .06),
    "DGRO": ("high_div", .08), "VIG": ("high_div", .05), "VEA": ("intl_dev", .03), "IEFA": ("intl_dev", .07), "SCHF": ("intl_dev", .03),
    "SWISX": ("intl_dev", .06), "VXUS": ("intl_total", .05), "IXUS": ("intl_total", .07), "FZILX": ("intl_total", 0),
    "VTIAX": ("intl_total", .09), "VWO": ("em", .07), "IEMG": ("em", .09), "SCHE": ("em", .07), "VT": ("global", .06),
    "VB": ("small", .05), "IJR": ("small", .06), "IWM": ("small", .19), "AVUV": ("small", .25), "VBR": ("small", .07),
    "SCHA": ("small", .04), "VO": ("mid", .04), "IJH": ("mid", .05), "ARKK": ("innovation", .75), "JEPI": ("covered_call", .35),
    "JEPQ": ("covered_call", .35), "XLF": ("financials", .08), "XLE": ("energy", .08), "XLV": ("health", .08),
    "BND": ("bonds", .03), "AGG": ("bonds", .03), "SCHZ": ("bonds", .03), "FXNAX": ("bonds", .025), "BNDX": ("bonds", .07),
    "SGOV": ("tbills", .09), "BIL": ("tbills", .1356), "SHV": ("tbills", .15), "USFR": ("tbills", .15), "VNQ": ("reit", .13),
    "SCHH": ("reit", .07), "GLD": ("gold", .40), "IAU": ("gold", .25), "IBIT": ("bitcoin", .25), "FBTC": ("bitcoin", .25),
    "GBTC": ("bitcoin", 1.5), "VOOG": ("us_growth", .07), "IVW": ("us_growth", .18), "IWY": ("us_growth", .20), "SPMO": ("us_growth", .13),
    "SCHX": ("sp500", .03), "VV": ("sp500", .04), "MGC": ("sp500", .07), "IWB": ("sp500", .15), "RSP": ("sp500", .20),
    "SPTM": ("us_total", .03), "IWV": ("us_total", .20), "ESGV": ("us_total", .09), "VTV": ("us_value", .04), "VOOV": ("us_value", .10),
    "SPYV": ("us_value", .04), "IWD": ("us_value", .19), "SCHV": ("us_value", .04), "DIA": ("us_value", .16), "IXN": ("tech", .41),
    "SCHM": ("mid", .04), "QQQJ": ("mid", .15), "VXF": ("small", .05), "VIOO": ("small", .07), "SPSM": ("small", .03),
    "SPDW": ("intl_dev", .03), "EFA": ("intl_dev", .32), "VSS": ("intl_total", .07), "EEM": ("em", .70), "ACWI": ("global", .32),
    "SPGM": ("global", .09), "VTWAX": ("global", .10), "TLT": ("bonds", .15), "IEF": ("bonds", .15), "VTEB": ("bonds", .03),
    "SCHP": ("bonds", .03), "VGIT": ("bonds", .04), "IUSB": ("bonds", .06), "BOXX": ("tbills", .19), "SPAXX": ("tbills", .42),
    "VMFXX": ("tbills", .11), "SWVXX": ("tbills", .34),
}
FUND_WORDS = (" ETF", " INDEX", " FUND", " TRUST", " PORTFOLIO", "ISHARES", "VANGUARD", "SPDR", "INVESCO")
# the cheapest broad fund to swap into, by family
CHEAPEST = {"sp500": "VOO", "us_total": "VTI", "nasdaq100": "QQQM", "us_growth": "SCHG", "tech": "VGT", "intl_total": "VXUS",
            "intl_dev": "VEA", "em": "VWO", "small": "VB", "bitcoin": "IBIT", "gold": "IAU", "innovation": "SCHG", "semis": "VGT"}
# how much of one family's money sits in the same companies as another's (by weight), for the pairs
# whose top holdings alone would understate it
PAIR_OVERLAP = {frozenset(("sp500", "us_total")): 86, frozenset(("sp500", "us_growth")): 55, frozenset(("sp500", "nasdaq100")): 45,
                frozenset(("nasdaq100", "us_growth")): 70, frozenset(("us_total", "us_growth")): 48, frozenset(("us_total", "nasdaq100")): 40,
                frozenset(("tech", "nasdaq100")): 55, frozenset(("tech", "us_growth")): 50, frozenset(("sp500", "tech")): 32,
                frozenset(("us_total", "tech")): 28, frozenset(("sp500", "global")): 60, frozenset(("us_total", "global")): 62,
                frozenset(("intl_total", "intl_dev")): 75, frozenset(("intl_total", "em")): 25, frozenset(("intl_total", "global")): 37,
                frozenset(("sp500", "covered_call")): 60, frozenset(("sp500", "high_div")): 35, frozenset(("us_total", "small")): 8,
                frozenset(("tech", "semis")): 40}

SECTOR = {
    **dict.fromkeys(["AAPL", "MSFT", "NVDA", "AVGO", "ORCL", "AMD", "CRM", "CSCO", "IBM", "INTC", "QCOM", "MU", "TXN", "ADBE", "NOW",
                     "PLTR", "TSM", "ASML", "SHOP", "SNOW", "NET", "CRWD", "PANW", "SMCI", "ARM", "DELL", "ANET", "INTU", "UBER"], "Technology"),
    **dict.fromkeys(["GOOGL", "GOOG", "META", "NFLX", "DIS", "VZ", "T", "TMUS", "RDDT", "SPOT", "ROKU"], "Communication"),
    **dict.fromkeys(["AMZN", "TSLA", "HD", "MCD", "NKE", "SBUX", "LOW", "BKNG", "CMG", "BABA", "PDD", "MELI", "RIVN", "LCID", "GME", "F", "GM"], "Consumer cyclical"),
    **dict.fromkeys(["JPM", "BAC", "WFC", "GS", "MS", "V", "MA", "PYPL", "SQ", "XYZ", "COIN", "HOOD", "SOFI", "BRK-B", "BRK.B", "AXP", "C", "SCHW", "NU", "BLK"], "Financials"),
    **dict.fromkeys(["LLY", "UNH", "JNJ", "ABBV", "PFE", "MRK", "AMGN", "BMY", "NVO", "TMO", "ISRG", "CRSP", "HIMS", "MRNA"], "Healthcare"),
    **dict.fromkeys(["WMT", "COST", "PG", "KO", "PEP", "MO", "PM", "TGT", "CELH"], "Consumer staples"),
    **dict.fromkeys(["XOM", "CVX", "OXY", "COP"], "Energy"),
    **dict.fromkeys(["BA", "CAT", "GE", "LMT", "RTX", "HON", "UPS", "DE", "RKLB"], "Industrials"),
    **dict.fromkeys(["NEE", "DUK", "SO", "CEG", "VST"], "Utilities"),
    **dict.fromkeys(["O", "PLD", "AMT"], "Real estate"),
}
STOCK_REGION = {**dict.fromkeys(["TSM", "BABA", "PDD", "NU", "MELI"], "em"),
                **dict.fromkeys(["ASML", "NVO", "SHOP", "SONY", "TM", "SAP", "ARM", "SPOT"], "intl")}

# a long-horizon mix close to world market weights: what "enough exposure" is measured against
TARGET = [("us_large", "US large companies", 50), ("us_small", "US mid and small companies", 10),
          ("intl", "International developed", 22), ("em", "Emerging markets", 8), ("bonds", "Bonds", 0),
          ("other", "Real estate, gold, crypto", 0), ("cash", "Cash in brokerage", 0)]
GAP_FILL = {"intl": ("VXUS", "every developed and emerging market outside the US in one fund, 0.05% a year"),
            "us_small": ("AVUV", "US small companies with a value tilt, 0.25% a year; VB is the plain 0.05% version")}


def _family(h: dict) -> str | None:
    """The fund family, "fund" for a fund not in the table (never treat a fund as a single stock), else None."""
    f = FUNDS.get(h["symbol"].upper())
    if f:
        return f[0]
    name = f" {h.get('name') or ''}".upper()
    return "fund" if h.get("asset_class") in ("etf", "mutual_fund", "collective_investment") or any(w in name for w in FUND_WORDS) else None


def analyze(s: dict | None = None) -> dict:
    s = s or portfolio.summary()
    holdings = [h for h in s["top_holdings"] if h["value"] > 0]
    invested = sum(h["value"] for h in holdings)
    brokerage_cash = sum(a["cash"] for a in s["accounts"] if a["type"] in ("brokerage", "retirement", "crypto"))
    total = invested + max(0.0, brokerage_cash)
    if not holdings:
        return {"ready": False, "moves": _cash_moves(s, []), "holdings": [], "overlaps": [], "exposure": None}
    w = {h["symbol"]: h["value"] / total * 100 for h in holdings}

    # ---- look through every fund to the stocks inside ----
    look = defaultdict(lambda: {"direct": 0.0, "via": defaultdict(float)})
    sectors, mix = defaultdict(float), defaultdict(float)
    for h in holdings:
        sym, pct, fam = h["symbol"], w[h["symbol"]], _family(h)
        if fam:
            F = FAMILIES[fam]
            for t, tw in F.get("top", {}).items():
                look[t]["via"][sym] += pct * tw / 100
            for sec, sw in F.get("sectors", {}).items():
                sectors[sec] += pct * sw / 100
            asset = F.get("asset")
            if asset in ("bonds", "cash"):
                mix[asset] += pct
            elif asset:
                mix["other"] += pct
            else:
                reg = F.get("region", {"us": 100})
                size = F.get("size", {"large": 100})
                us = reg.get("us", 0) / 100
                mix["us_large"] += pct * us * size.get("large", 0) / 100
                mix["us_small"] += pct * us * size.get("small", 0) / 100
                mix["intl"] += pct * reg.get("intl", 0) / 100
                mix["em"] += pct * reg.get("em", 0) / 100
        elif h.get("asset_class") == "crypto" or sym.endswith("-USD"):
            mix["other"] += pct
        elif h.get("asset_class") == "bond":
            mix["bonds"] += pct
        else:
            look[sym]["direct"] += pct
            sectors[SECTOR.get(sym, "Other")] += pct
            mix[{"em": "em", "intl": "intl"}.get(STOCK_REGION.get(sym), "us_large")] += pct
    mix["cash"] += max(0.0, brokerage_cash) / total * 100
    lookthrough = sorted(({"symbol": k, "pct": v["direct"] + sum(v["via"].values()), "direct_pct": v["direct"],
                           "via": sorted(((f, p) for f, p in v["via"].items()), key=lambda x: -x[1])} for k, v in look.items()),
                         key=lambda r: -r["pct"])
    eff = 1 / sum((r["pct"] / 100) ** 2 for r in lookthrough) if lookthrough else 0

    intl_all = mix.get("intl", 0) + mix.get("em", 0)
    gaps = {"intl": 30 - intl_all, "us_small": 10 - mix.get("us_small", 0)}
    gap_key = max(gaps, key=gaps.get) if max(gaps.values()) > 6 else None
    gap_fill = GAP_FILL[gap_key][0] if gap_key else None

    # ---- overlap between every pair of funds ----
    funds = [h for h in holdings if _family(h) and "top" in FAMILIES[_family(h)]]
    overlaps = []
    for i, a in enumerate(funds):
        for b in funds[i + 1:]:
            fa, fb = _family(a), _family(b)
            if fa == fb:
                pct = 100
            else:
                ta, tb = FAMILIES[fa]["top"], FAMILIES[fb]["top"]
                pct = max(PAIR_OVERLAP.get(frozenset((fa, fb)), 0), sum(min(ta[k], tb[k]) for k in ta.keys() & tb.keys()))
            if pct >= 25:
                overlaps.append({"a": a["symbol"], "b": b["symbol"], "pct": round(pct), "same_index": fa == fb})
    overlaps.sort(key=lambda o: -o["pct"])

    # ---- a verdict for every holding ----
    verdict = {}
    moves = []
    by_sym = {h["symbol"]: h for h in holdings}

    def tax_note(h):
        if not _taxable(h):
            return "It sits in a retirement account, so selling costs no tax."
        if h["gain"] > 0:
            return f"Selling realizes a {_m(h['gain'])} gain. To avoid that, stop adding to it and send new money elsewhere."
        if h["gain"] < 0:
            return f"Selling realizes a {_m(-h['gain'])} loss you can deduct. Wait 31 days before buying it back (wash-sale rule)."
        return ""

    for o in overlaps:
        if o["pct"] < 80:
            continue
        a, b = by_sym[o["a"]], by_sym[o["b"]]
        ea, eb = FUNDS[a["symbol"]][1], FUNDS[b["symbol"]][1]
        # keep the bigger one, unless the smaller is clearly cheaper and tracks the same index
        a_wins = ea < eb if o["same_index"] and abs(ea - eb) >= 0.05 else a["value"] >= b["value"]
        keep, drop = (a, b) if a_wins else (b, a)
        if drop["symbol"] in verdict:
            continue
        same = "the same index as" if o["same_index"] else f"{o['pct']}% the same companies as"
        apart = not set(keep["accounts"]) & set(drop["accounts"])
        verdict[drop["symbol"]] = ("let_go", f"{same} {keep['symbol']}, so it adds no exposure")
        swap = f" In that account, put the money into {gap_fill} instead, which adds exposure you're missing." if gap_fill else ""
        moves.append(_move("let_go", drop["symbol"], drop["value"],
                           f"Let go of {drop['symbol']}" + ("" if apart and gap_fill else f", fold it into {keep['symbol']}"),
                           f"{drop['symbol']} is {same} {keep['symbol']}. Holding both adds a second fee and no new exposure." + (swap if apart else ""),
                           tax_note(drop), 90 + o["pct"] / 10))

    for h in holdings:
        sym = h["symbol"]
        f = FUNDS.get(sym)
        if f and f[1] >= 0.3 and sym not in verdict:
            alt = CHEAPEST.get(f[0])
            if alt and alt != sym:
                fee = h["value"] * (f[1] - FUNDS[alt][1]) / 100
                verdict[sym] = ("let_go", f"costs {f[1]:.2f}% a year; {alt} covers similar ground for {FUNDS[alt][1]:.2f}%")
                moves.append(_move("let_go", sym, h["value"], f"Swap {sym} for {alt}",
                                   f"{sym} charges {f[1]:.2f}% a year, {_m(h['value'] * f[1] / 100)} on what you hold. {alt} charges {FUNDS[alt][1]:.2f}%, "
                                   f"saving {_m(fee)} a year, about {_m(fee * _fv_factor(30))} over 30 years at 7%.", tax_note(h), 70 + min(20, fee)))

    for r in lookthrough[:8]:
        if r["pct"] <= 10:
            break
        h = by_sym.get(r["symbol"])
        excess = (r["pct"] - 10) / 100 * total
        via = ", ".join(f for f, _ in r["via"][:3])
        if h and h["symbol"] not in verdict and r["direct_pct"] > 0:
            verdict[h["symbol"]] = ("trim", f"{r['pct']:.1f}% of your money once the funds are counted, over the 10% line")
            moves.append(_move("trim", h["symbol"], min(excess, h["value"]), f"Trim {h['symbol']} to 10%",
                               f"{h['symbol']} is {r['direct_pct']:.1f}% of your money directly"
                               + (f" and {r['pct'] - r['direct_pct']:.1f}% more through {via}, {r['pct']:.1f}% in all" if via else "")
                               + f". Your rule: send new money to broad index funds until no single stock is over 10%.",
                               tax_note(h), 80 + r["pct"]))

    for h in holdings:
        sym = h["symbol"]
        if sym in verdict:
            continue
        r = next((x for x in lookthrough if x["symbol"] == sym), None)
        if not _family(h) and r and r["via"] and h["value"] / total < 0.01:
            verdict[sym] = ("let_go", f"under 1% of your money, and you already own it through {r['via'][0][0]}")
            moves.append(_move("let_go", sym, h["value"], f"Let go of the small {sym} position",
                               f"{sym} is {w[sym]:.1f}% of your money and already sits inside {r['via'][0][0]}. At this size it can't move the result either way.",
                               tax_note(h), 30))
        elif h["gain"] < -200 and _taxable(h):
            verdict[sym] = ("harvest", f"down {_m(-h['gain'])}; selling banks a tax loss")
            moves.append(_move("harvest", sym, h["value"], f"Harvest the {_m(-h['gain'])} loss in {sym}",
                               f"{sym} is {h['gain_pct']:.0f}% below what you paid. Selling turns that into a loss that offsets gains plus up to $3,000 of income this year. "
                               f"If you still want the exposure, buy a similar fund, not the same one, for 31 days.", "", 40 + min(30, -h["gain"] / 100)))
        else:
            fam = _family(h)
            reason = ("a fund Ferminal has no holdings data for yet, so its overlap isn't counted" if fam == "fund"
                      else f"broad, low-cost core: {FAMILIES[fam]['label']} at {FUNDS[sym][1]:.2f}% a year" if fam in ("sp500", "us_total", "global")
                      else f"adds {FAMILIES[fam]['label'].lower()} exposure the rest doesn't cover" if fam in ("intl_total", "intl_dev", "em", "small", "mid", "bonds", "reit")
                      else f"{FAMILIES[fam]['label']} fund, {FUNDS[sym][1]:.2f}% a year" if fam else f"{w[sym]:.1f}% of your money, under the 10% line")
            verdict[sym] = ("keep", reason)

    # ---- gaps: exposure the mix is missing ----
    exposure = []
    for key, label, target in TARGET:
        exposure.append({"key": key, "label": label, "pct": round(mix.get(key, 0), 1), "target": target})
    if gaps["intl"] > 6:
        moves.append(_move("add", "VXUS", gaps["intl"] / 100 * total, "Add international: VXUS",
                           f"Only {intl_all:.0f}% of your money is outside the US; a long-horizon mix near world market weights holds about 30%. "
                           f"VXUS is {GAP_FILL['intl'][1]}. Point new contributions here until the gap closes, no selling needed.", "", 60 + gaps["intl"]))
    if gaps["us_small"] > 6:
        moves.append(_move("add", "AVUV", gaps["us_small"] / 100 * total, "Add small companies: AVUV",
                           f"US mid and small companies are {mix.get('us_small', 0):.0f}% of your money against about 10% in the market. "
                           f"AVUV is {GAP_FILL['us_small'][1]}. Send part of new money here.", "", 50 + gaps["us_small"]))
    tech = sectors.get("Technology", 0)
    if tech > 40:
        moves.append(_move("balance", None, (tech - 35) / 100 * total, f"Technology is {tech:.0f}% of everything",
                           f"Counting what sits inside your funds, {tech:.0f}% of your money rides on technology companies; the S&P 500 itself is about 34%. "
                           "One bad year for tech moves your whole net worth. New money into VXUS or SCHD balances it without selling.", "", 55 + tech / 4))
    if mix["cash"] > 10 and brokerage_cash > 100:
        moves.append(_move("deploy", None, brokerage_cash, f"Put {_m(brokerage_cash)} of idle brokerage cash to work",
                           f"Cash is {mix['cash']:.0f}% of your brokerage money and earns little unless it's in a money-market sweep. "
                           "Unless it's waiting for a planned buy, move it into your core index fund or SGOV.", "", 50 + mix["cash"] / 2))

    moves += _cash_moves(s, holdings)
    moves.sort(key=lambda m: -m["priority"])
    for i, m in enumerate(moves):
        m["id"] = f"{m['kind']}:{m['symbol'] or i}"

    weighted_er = sum(h["value"] * FUNDS[h["symbol"]][1] for h in holdings if h["symbol"] in FUNDS) / total
    rows = [{"symbol": h["symbol"], "name": h["name"], "value": h["value"], "weight": round(w[h["symbol"]], 2),
             "gain": h["gain"], "verdict": verdict[h["symbol"]][0], "reason": verdict[h["symbol"]][1],
             "fund": FAMILIES[_family(h)]["label"] if _family(h) else None, "er": FUNDS.get(h["symbol"], (None, None))[1]}
            for h in holdings]
    return {
        "ready": True, "total": round(total, 2), "moves": moves, "holdings": rows, "overlaps": overlaps,
        "exposure": {"mix": exposure, "sectors": sorted(({"name": k, "pct": round(v, 1)} for k, v in sectors.items() if v >= 0.5), key=lambda x: -x["pct"]),
                     "lookthrough": [{**r, "pct": round(r["pct"], 2), "direct_pct": round(r["direct_pct"], 2), "via": [[f, round(p, 2)] for f, p in r["via"]]} for r in lookthrough[:12]],
                     "effective_bets": round(eff, 1)},
        "fees": {"weighted_er": round(weighted_er, 3), "per_year": round(total * weighted_er / 100, 2),
                 "thirty_years": round(total * weighted_er / 100 * _fv_factor(30), 2)},
    }


def _taxable(h: dict) -> bool:
    return any(t != "retirement" for t in h.get("account_types") or ["brokerage"])


def _cash_moves(s: dict, holdings: list) -> list:
    """Moves for the money that isn't invested yet: the emergency fund and the Roth IRA."""
    out = []
    bank = sum(a["balance"] for a in s["accounts"] if a["type"] in ("checking", "savings"))
    spend = -s["cashflow"]["out"]
    if s["accounts"] and spend > 0:
        months = bank / spend
        if months < 3:
            out.append(_move("save", None, 3 * spend - bank, "Build a three-month cushion before investing more",
                             f"Checking and savings cover {months:.1f} months of what you spent in the last 30 days ({_m(spend)}). "
                             "Three months keeps a surprise bill from forcing a sale at a bad price.", "", 85))
        elif months > 9 and holdings is not None:
            spare = bank - 6 * spend
            out.append(_move("deploy", None, spare, f"Move {_m(spare)} of spare bank cash to work",
                             f"Your bank accounts hold {months:.0f} months of spending. Six is plenty; the rest is losing ground to inflation. "
                             "A Roth IRA is the first place it should go.", "", 65))
    if s["accounts"] and not any(a["type"] == "retirement" for a in s["accounts"]):
        out.append(_move("open", None, IRA_LIMIT, "Open a Roth IRA",
                         f"No retirement account is linked. A Roth IRA takes up to ${IRA_LIMIT:,} a year (2026 and 2027) once you have earned income, "
                         "and everything it grows into comes out tax-free in retirement. Robinhood and Schwab both offer one; fill it with a broad index fund.",
                         "", 75))
    return out


def _move(kind, symbol, amount, title, why, tax, priority) -> dict:
    return {"kind": kind, "symbol": symbol, "amount": round(max(0.0, amount or 0), 2), "title": title, "why": why,
            "tax": tax, "priority": round(priority, 1)}


def _fv_factor(years: int, r: float = 0.07) -> float:
    """What $1 a year left invested grows to: the true cost of a yearly fee."""
    return ((1 + r) ** years - 1) / r


def _m(v: float) -> str:
    return f"${v:,.0f}"


def context_for_agents() -> str:
    """Percentages and tickers only: agents never see dollar balances."""
    try:
        a = analyze()
    except Exception:
        return ""
    if not a.get("ready"):
        return ""
    mix = ", ".join(f"{e['label']} {e['pct']:.0f}% (target {e['target']}%)" for e in a["exposure"]["mix"] if e["pct"] or e["target"])
    ov = "; ".join(f"{o['a']}/{o['b']} {o['pct']}% overlap" for o in a["overlaps"][:4])
    moves = "; ".join(m["title"].split(":")[0] for m in a["moves"][:5] if "$" not in m["title"])
    return f"Mix with funds looked through: {mix}. Fund overlaps: {ov or 'none'}. Ferminal's current moves: {moves}."
