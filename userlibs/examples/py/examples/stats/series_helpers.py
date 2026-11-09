'''
Helpers shared by the stats bricks. This module has no handle(), so it is not a brick.

A timeseries is a pd.Series indexed by (timestamp, id) or (timestamp, id, field), with the
timestamp first. The worker pads it with NaN, so every timestamp has a row for every id.
'''
import numpy as np
import pandas as pd


def to_wide(ts: pd.Series, name: str) -> pd.DataFrame:
    '''
    Return a DataFrame with one row per timestamp, sorted, and one column per series in ts.

    Columns are the ids of a (timestamp, id) series, or the (id, field) pairs of a
    (timestamp, id, field) one. Infinite values become NaN. Series with no value at all,
    such as ids that only padding added, are left out.
    '''
    if not isinstance(ts, pd.Series) or not isinstance(ts.index, pd.MultiIndex) \
            or ts.index.nlevels not in (2, 3):
        raise ValueError(
            f'{name} must be a timeseries: a pd.Series indexed by (timestamp, id) or '
            '(timestamp, id, field)')
    if ts.index.has_duplicates:
        raise ValueError(f'{name} has more than one value for the same timestamp and id')
    values = pd.to_numeric(ts).astype(float).replace([np.inf, -np.inf], np.nan)
    wide = values.unstack(list(range(1, ts.index.nlevels))).sort_index()
    return wide.dropna(axis=1, how='all')


# A spread smaller than this share of the values' size is floating-point rounding, not movement:
# the returns of a balance that accrues a fixed rate differ by about 1e-12 of their size
STILL = 1e-9


def still(values, window: int):
    '''
    Mark where the last `window` values don't move, for a series or each column of a DataFrame.

    They don't move when their standard deviation is at most STILL times the largest of their
    absolute values, so that a constant run, or one that differs only by rounding, counts as
    still. A correlation or beta over such a window divides rounding noise by a variance of
    about 0, so it gives noise or infinity rather than an answer. False until `window` values
    are there.
    '''
    spread = values.rolling(window, min_periods=window).std()
    size = values.abs().rolling(window, min_periods=window).max()
    return spread <= STILL * size


def column_key(column) -> tuple:
    '''The non-timestamp index values of a to_wide column, as a tuple: ("AAPL",) or ("AAPL", "close").'''
    return column if isinstance(column, tuple) else (column,)


def single_series(ts: pd.Series, name: str):
    '''
    Return (key, series) for a timeseries that holds exactly one series.

    key is the tuple of its non-timestamp index values, such as ("AAPL",), and series is
    indexed by timestamp, sorted, with its missing values dropped.
    '''
    wide = to_wide(ts, name)
    if wide.shape[1] != 1:
        labels = ', '.join('.'.join(map(str, column_key(c))) for c in wide.columns)
        raise ValueError(
            f'{name} must hold one series, but it holds {wide.shape[1]}: {labels or "none"}. '
            'Pick one first, for example with utils.series.filter_single.')
    column = wide.columns[0]
    return column_key(column), wide[column].dropna()


def with_key(timestamps, key: tuple, names) -> pd.MultiIndex:
    '''A (timestamp, *key) MultiIndex with the given level names, one row per timestamp.'''
    timestamps = list(timestamps)
    arrays = [timestamps] + [[value] * len(timestamps) for value in key]
    return pd.MultiIndex.from_arrays(arrays, names=list(names))
