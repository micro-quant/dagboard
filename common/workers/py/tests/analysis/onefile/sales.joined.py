import pandas as pd
from typing import TypedDict

from dagboard import brick, line_chart, number, select, tab

SALES_CSV = "data/sales/sales.csv"


class Totals(TypedDict):
    units: float
    revenue: float


def in_region(sales: pd.DataFrame, region: str) -> pd.DataFrame:
    return sales if region == "all" else sales[sales["region"] == region]


@brick
def regions() -> list[str]:
    """The regions to pick from: all, then each region of the sales rows."""
    return ["all", *sorted(pd.read_csv(SALES_CSV)["region"].unique())]


@brick
def sales() -> pd.DataFrame:
    """The sales rows."""
    return pd.read_csv(SALES_CSV)


@brick
def totals(sales: pd.DataFrame, region: str = "all") -> Totals:
    """The units sold and the revenue, in one region or in all."""
    rows = in_region(sales, region)
    return {"units": float(rows["units"].sum()), "revenue": float((rows["units"] * rows["price"]).sum())}


@brick
def daily(sales: pd.DataFrame, region: str = "all") -> pd.Series:
    """The units sold each day, as a timeseries."""
    rows = in_region(sales, region)
    units = rows.groupby("date")["units"].sum().astype(float)
    index = pd.MultiIndex.from_arrays([pd.to_datetime(units.index), ["units"] * len(units)], names=["timestamp", "id"])
    return pd.Series(units.to_numpy(), index=index)


region = select("Region", options=regions, default="all")
totals_4 = totals(sales, region)
tab(
    "Sales",
    number("Total units", totals_4.units),
    number("Revenue", totals_4.revenue, format="$0,0.00"),
    line_chart("Daily units", daily(sales, region)),
)
