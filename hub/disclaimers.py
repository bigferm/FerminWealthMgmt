"""Single source for the standard disclaimers used by the product APIs (brief, alerts, rebalance,
assets, health). Keep wording here so every response says the same thing."""

EDUCATIONAL = "Educational information only, not financial, tax, investment or legal advice."
NOT_A_RECOMMENDATION = "Nothing here is a recommendation to buy or sell any security. Fermin Terminal cannot place trades."
DATA_DELAYED = "Market data may be delayed or sample data; account data is only as fresh as your last sync."
FORECASTS_NOT_PREDICTIONS = "Forecasts and projections are scenario analysis based on assumptions, not predictions or guarantees."
TAX_ESTIMATE = ("Tax figures are rough estimates from editable assumptions; holding periods are unknown unless stated. "
                "Confirm with a tax professional.")
NO_TRADES = "Educational what-if only: this tool never executes trades."

STANDARD = [EDUCATIONAL, DATA_DELAYED, FORECASTS_NOT_PREDICTIONS]


def combined(*extra: str) -> str:
    return " ".join([*STANDARD, *extra])


def block(*extra: str) -> dict:
    """Fields to merge into an API response: one display string plus the individual statements."""
    items = [*STANDARD, *extra]
    return {"disclaimer": " ".join(items), "disclaimers": items}
