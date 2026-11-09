import numpy as np
import pandas as pd
from typing import TypedDict

from examples.stats.series_helpers import still, to_wide
from examples.utils.frames import empty_timeseries


class CorrelationHistory(TypedDict):
    history: pd.Series
    correlation: pd.Series


def handle(ts: pd.Series, id: str = '', window: int = 36) -> CorrelationHistory:
    '''
    One id's history, and the rolling correlation of its changes with each other id's, such as a
    currency picked in a dagboard against the others.

    The changes are returns, each value over the id's previous one, minus 1, as
    performance.pct_change gives them. The correlation at a timestamp where both ids have a change
    is Pearson's over the last `window` timestamps where both have one, so a stock's weekends
    beside a crypto, or a holiday in one market, are skipped. A window where either id's changes
    don't move, such as a fixed rate's, has no correlation and is left out.

    Args:
        ts: levels, such as prices or exchange rates, indexed by (timestamp, id), with two ids or
            more.
        id: the id to look at; the first id of ts when left empty, as when nothing is selected.
        window: how many timestamps each correlation looks back over; 36 when left empty, three
            years of monthly data. At least 3.

    Returns:
        history: the id's own values, indexed by (timestamp, id).
        correlation: indexed by (timestamp, id), with each other id as the id and a value from -1
            to 1 once `window` changes are there; earlier timestamps are left out.
    '''
    if window < 3:
        raise ValueError(f'correlation_history: window is {window}; it must be 3 or more.')
    wide = to_wide(ts, 'ts')
    if wide.shape[1] < 2:
        raise ValueError('correlation_history: ts must hold two ids or more, to correlate one with the others.')
    columns = [str(c if not isinstance(c, tuple) else '.'.join(map(str, c))) for c in wide.columns]
    wide.columns = columns
    # In the order of ts, which unstacking sorted
    order = [str(i) for i in dict.fromkeys(ts.index.get_level_values(1))] if ts.index.nlevels == 2 else []
    columns = [c for c in order if c in columns] + [c for c in columns if c not in order]
    wide = wide[columns]
    chosen = id or columns[0]
    if chosen not in columns:
        raise KeyError(f'correlation_history: ts has no id {chosen!r}; its ids are {columns}.')
    # Each id's change over its own previous value, so a stock's weekends beside a crypto aren't
    # made up as changes of 0
    changes = pd.DataFrame({c: wide[c].dropna().pct_change(fill_method=None) for c in columns}, index=wide.index)
    changes = changes.replace([np.inf, -np.inf], np.nan)
    rolling = {}
    for other in columns:
        if other != chosen:
            # Over the timestamps where both ids have a change
            both = changes[[chosen, other]].dropna()
            values = both[chosen].rolling(window, min_periods=window).corr(both[other])
            rolling[other] = values.where(~still(both[chosen], window) & ~still(both[other], window))
    correlation = pd.DataFrame(rolling, index=wide.index).dropna(how='all')
    correlation = correlation.rename_axis(index='timestamp', columns='id').stack().dropna() \
        if not correlation.empty else empty_timeseries()
    own = wide[chosen].dropna()
    history = pd.Series(own.to_numpy(dtype=float),
                        index=pd.MultiIndex.from_arrays([own.index, [chosen] * len(own)], names=['timestamp', 'id']))
    return CorrelationHistory(history=history, correlation=correlation.astype(float))


input_fixtures = dict(
    ts=pd.Series(
        [1.10, 0.85, 1.12, 0.86, 1.09, 0.84, 1.11, 0.85, 1.13, 0.87, 1.12, 0.86],
        index=pd.MultiIndex.from_product(
            [pd.date_range('2025-01-31', periods=6, freq='ME', tz='UTC'), ['USD', 'GBP']], names=['timestamp', 'id']),
    ),
    id='USD',
    window=3,
)
