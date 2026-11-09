import pandas as pd
from brickutils.series._sample import sample_ts


def handle(ts: pd.Series) -> pd.Series:
    '''
    Trims the start of a timeseries to the first timestamp on which every id and field has a value.

    For each id and field (each combination of the index levels other than the timestamp) it
    finds the first timestamp with a value that isn't NaN, and keeps the rows from the latest of
    those timestamps onwards. Dagboard timeseries are padded with NaN so that every id has a row
    on every timestamp; this drops the leading NaN rows of the ids that start later. An id and
    field without any value is ignored. Rows keep their input order, sorted or not.

    Args:
        ts (pd.Series): A timeseries. Its index has a timestamp level, named "timestamp" or else
            the first level, and usually other levels such as (timestamp, id, field) or
            (timestamp, id).

    Returns:
        pd.Series: The rows of `ts` from the latest first timestamp onwards, with the same index
            levels and names.
    '''
    if ts.empty:
        return ts.copy()
    names = list(ts.index.names)
    ts_level = names.index('timestamp') if 'timestamp' in names else 0
    others = [i for i in range(ts.index.nlevels) if i != ts_level]
    # Number the timestamps in time order, so that timestamps of any dtype compare quickly.
    rank = pd.factorize(ts.index.get_level_values(ts_level), sort=True)[0]
    has_value = ts.notna().to_numpy()
    if not has_value.any():
        return ts.copy()
    valid_rank = pd.Series(rank[has_value], index=ts.index[has_value])
    if others:
        start = valid_rank.groupby(level=others, dropna=False).min().max()
    else:
        start = valid_rank.min()
    return ts[rank >= start]


input_fixtures = dict(ts=sample_ts())
