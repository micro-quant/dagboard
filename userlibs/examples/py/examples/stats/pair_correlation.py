from typing import TypedDict

import pandas as pd

from examples.stats.series_helpers import column_key, still, to_wide
from examples.utils.frames import empty_timeseries


class PairCorrelation(TypedDict):
    rolling: pd.Series
    overall: float


def handle(returns: pd.Series, first: str = '', second: str = '', window: int = 60) -> PairCorrelation:
    '''
    The rolling correlation of a pair of ids, such as two stocks' daily returns, with its
    average, to show how it changes, as when the market's stress makes stocks move together.

    The correlation at a timestamp is Pearson's over the last `window` timestamps where both
    have a value. A window where either id doesn't move, such as a fixed rate's returns, has no
    correlation and is left out.

    Args:
        returns: a timeseries indexed by (timestamp, id), with two ids or more, such as
            performance.pct_change's.
        first: the first id of the pair; the first id of returns when left empty, as when
            nothing is selected.
        second: the second id; the first other id of returns when left empty.
        window: how many timestamps each correlation looks back over, from 3; 60 when left
            empty, about three months of weekdays.

    Returns:
        rolling: indexed by (timestamp, id), with two ids: "<first> and <second>", the rolling
            correlation once `window` timestamps are there, and "average", its mean, at the
            same timestamps.
        overall: the pair's correlation over every timestamp where both have a value, from -1
            to 1, or NaN with fewer than 3 or when either id doesn't move.
    '''
    if window < 3:
        raise ValueError(f'pair_correlation: window is {window}; it must be 3 or more.')
    wide = to_wide(returns, 'returns')
    wide.columns = ['.'.join(map(str, column_key(c))) for c in wide.columns]
    # In the order of returns, which unstacking sorted
    order = [str(i) for i in dict.fromkeys(returns.index.get_level_values(1))]
    ids = [c for c in order if c in wide.columns] + [c for c in wide.columns if c not in order]
    first = first or (ids[0] if ids else '')
    second = second or next((i for i in ids if i != first), '')
    for chosen in (first, second):
        if chosen not in ids:
            raise KeyError(f'pair_correlation: returns has no id {chosen!r}; its ids are {ids}.')
    if first == second:
        raise ValueError(f'pair_correlation: first and second are both {first!r}; pick two ids.')
    pair = wide[[first, second]].dropna()
    moves = len(pair) >= 3 and not (still(pair[first], len(pair)) | still(pair[second], len(pair))).iloc[-1]
    overall = float(pair[first].corr(pair[second])) if moves else float('nan')
    rolling = pair[first].rolling(window, min_periods=window).corr(pair[second])
    rolling = rolling.where(~still(pair[first], window) & ~still(pair[second], window)).dropna()
    if rolling.empty:
        return PairCorrelation(rolling=empty_timeseries(), overall=overall)
    name = f'{first} and {second}'
    lines = pd.DataFrame({name: rolling, 'average': rolling.mean()})
    return PairCorrelation(rolling=lines.rename_axis(index='timestamp', columns='id').stack().astype(float),
                           overall=overall)


input_fixtures = dict(
    returns=pd.Series(
        [0.010, 0.012, -0.004, -0.006, 0.020, 0.018, -0.011, -0.009, 0.003, 0.001, 0.007, 0.004],
        index=pd.MultiIndex.from_product(
            [pd.date_range('2025-01-06', periods=6, freq='B', tz='UTC'), ['BNK1', 'BNK2']], names=['timestamp', 'id'])),
    first='BNK1',
    second='BNK2',
    window=3,
)
