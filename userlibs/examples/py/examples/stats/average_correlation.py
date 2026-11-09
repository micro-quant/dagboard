import warnings

import numpy as np
import pandas as pd

from examples.stats.series_helpers import column_key, still, to_wide
from examples.utils.frames import empty_timeseries


def handle(returns: pd.Series, window: int = 60) -> pd.Series:
    '''
    The average correlation of every pair of ids, such as stocks' daily returns, over a rolling
    window: how much they move together, which rises in a market's stress, when they all move
    with the market.

    Each pair's correlation at a timestamp where both ids have a return is Pearson's over the
    last `window` timestamps where both have one, so a stock's weekends beside a crypto, or a
    holiday in one market, are skipped. A window where either id doesn't move, such as a fixed
    rate's returns, gives that pair no correlation. The average is that of every pair with one,
    each pair once.

    Args:
        returns: a timeseries indexed by (timestamp, id), with two ids or more, such as
            performance.pct_change's.
        window: how many timestamps each correlation looks back over, from 3; 60 when left
            empty, about three months of weekdays.

    Returns:
        A timeseries indexed by (timestamp, id), with the id "average correlation", from -1 to 1,
        at each timestamp where a pair has a correlation, once `window` timestamps are there.
    '''
    if window < 3:
        raise ValueError(f'average_correlation: window is {window}; it must be 3 or more.')
    wide = to_wide(returns, 'returns')
    wide.columns = ['.'.join(map(str, column_key(c))) for c in wide.columns]
    if wide.shape[1] < 2:
        raise ValueError('average_correlation: returns must hold two ids or more.')
    count = wide.shape[1]
    present = wide.notna()
    full = present.all(axis=1).to_numpy()
    values = np.full((len(wide), count * (count - 1) // 2), np.nan)
    if (full == present.any(axis=1).to_numpy()).all():
        # Every id has a return at the same timestamps: every pair at once
        rows = np.flatnonzero(full)
        frame = wide.iloc[rows]
        rolling = frame.rolling(window, min_periods=window).corr()
        upper = np.triu(np.ones((count, count), dtype=bool), 1)
        quiet = still(frame, window).to_numpy()
        quiet = (quiet[:, :, None] | quiet[:, None, :])[:, upper]
        values[rows] = np.where(quiet, np.nan, rolling.to_numpy().reshape(len(rows), count, count)[:, upper])
    else:
        # Each pair over the timestamps where both ids have a return, such as a stock beside a crypto
        pair = 0
        for first in range(count):
            for second in range(first + 1, count):
                both = (present.iloc[:, first] & present.iloc[:, second]).to_numpy()
                rows = np.flatnonzero(both)
                if len(rows) >= window:
                    left, right = wide.iloc[rows, first], wide.iloc[rows, second]
                    correlation = left.rolling(window, min_periods=window).corr(right)
                    correlation = correlation.where(~still(left, window) & ~still(right, window))
                    values[rows, pair] = correlation.to_numpy()
                pair += 1
    with warnings.catch_warnings():
        # A timestamp before the window is full has no pair, so no mean
        warnings.simplefilter('ignore', RuntimeWarning)
        average = np.nanmean(values, axis=1)
    average = pd.Series(average, index=wide.index).dropna()
    if average.empty:
        return empty_timeseries()
    index = pd.MultiIndex.from_arrays([average.index, ['average correlation'] * len(average)], names=['timestamp', 'id'])
    return pd.Series(average.to_numpy(dtype=float), index=index)


input_fixtures = dict(
    returns=pd.Series(
        [0.010, 0.012, -0.004, -0.006, -0.003, 0.001, 0.020, 0.018, 0.009, -0.011, -0.009, -0.004, 0.003, 0.001, 0.002],
        index=pd.MultiIndex.from_product(
            [pd.date_range('2025-01-06', periods=5, freq='B', tz='UTC'), ['BNK1', 'BNK2', 'GLD1']],
            names=['timestamp', 'id'])),
    window=4,
)
