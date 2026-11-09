'''
Dataframes shaped the way faasd-worker delivers them, for the dataframe brick tests.
Not a brick; the worker skips files that start with "_".
'''
import numpy as np
import pandas as pd


def as_delivered(values):
    '''Floats as the worker delivers them: float32 precision, in float64 columns.'''
    return np.asarray(values, dtype=np.float32).astype(np.float64)


def selected_rows() -> pd.DataFrame:
    '''
    Rows that a table widget emits, such as "Selected Values" in stored dagboard 46.

    - The row index is (Date, Ticker). Its Date level is a UTC DatetimeIndex in nanoseconds,
      as the worker delivers it.
    - Three tickers, one with a dot in its name, and two fields.
    - MSFT is ragged: it has no row on the second date, so its values there are NaN padding.
    '''
    day1, day2 = pd.Timestamp("2024-09-27", tz="UTC"), pd.Timestamp("2024-09-30", tz="UTC")
    index = pd.MultiIndex.from_arrays(
        [pd.DatetimeIndex([day1, day1, day1, day2, day2, day2]).as_unit('ns'),
         ["AAPL", "MSFT", "VOD.L", "AAPL", "MSFT", "VOD.L"]],
        names=["Date", "Ticker"])
    return pd.DataFrame({
        "Close": as_delivered([227.79, 428.02, 72.5, 233.0, np.nan, 73.1]),
        "Volume": as_delivered([34e6, 16e6, 2e6, 54e6, np.nan, 3e6]),
    }, index=index)


def clicked_row() -> pd.DataFrame:
    '''One row with a named text index, as the industries table in stored dagboard 84 emits on click.'''
    return pd.DataFrame({
        "name": ["Semiconductors"],
        "symbol": ["^YH31130020"],
        "market weight": as_delivered([0.28258708]),
    }, index=pd.Index(["semiconductors"], name="key"))
