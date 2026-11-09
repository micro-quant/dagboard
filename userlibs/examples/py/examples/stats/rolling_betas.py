import numpy as np
import pandas as pd

from examples.stats.series_helpers import column_key, single_series, still, to_wide, with_key


def handle(dependent: pd.Series, regressors: pd.Series, window:int=14) -> pd.Series:
    '''
    Rolling beta of the dependent series against each regressor, one regressor at a time.

    For each regressor, the beta at a timestamp is cov(dependent, regressor) / var(regressor)
    over the last `window` timestamps where both have a value, which is the slope of an OLS
    fit of dependent on that regressor alone. Timestamps where either is missing are skipped.
    Pass returns, such as performance.pct_change output, not prices.

    Inputs:
        dependent: a timeseries indexed by (timestamp, id) or (timestamp, id, field) that
            holds one series. Use utils.series.filter_single to pick one.
        regressors: a timeseries in the same format with one or more series.
        window: the number of shared timestamps in each window, at least 2 (default 14).

    Returns:
        A timeseries with the index levels of regressors and one series per regressor: its
        beta at each timestamp from its window-th shared timestamp on. A window where the
        regressor doesn't move has no beta.
    '''
    window = int(window)
    if window < 2:
        raise ValueError(f'window must be at least 2, but it is {window}')
    _, y = single_series(dependent, 'dependent')
    wide = to_wide(regressors, 'regressors')

    pieces = []
    for column in wide.columns:
        pair = pd.concat([y.rename('y'), wide[column].rename('x')], axis=1, join='inner').dropna()
        rolling_var = pair['x'].rolling(window).var()
        rolling_cov = pair['y'].rolling(window).cov(pair['x'])
        beta = (rolling_cov / rolling_var).where(~still(pair['x'], window))
        beta = beta.replace([np.inf, -np.inf], np.nan).dropna()
        pieces.append(pd.Series(
            beta.to_numpy(), index=with_key(beta.index, column_key(column), regressors.index.names)))
    if not pieces or all(piece.empty for piece in pieces):
        raise ValueError(
            f'no beta can be computed: a regressor needs {window} timestamps where both it and '
            'dependent have a value, and it must move over them. Use a smaller window or a '
            'longer date range.')
    return pd.concat(pieces).sort_index()


input_fixtures = dict(
    dependent=pd.Series(
        [0.012, -0.007, 0.018, 0.007, -0.009, 0.021, 0.008, -0.009, 0.021, 0.004],
        index=pd.MultiIndex.from_product(
            [pd.bdate_range('2024-01-03', periods=10), ['AAA']], names=['timestamp', 'id'])),
    regressors=pd.Series(
        [0.008, -0.006, 0.016, 0.006, -0.008, 0.016, 0.008, -0.006, 0.015, 0.002,
         -0.002, 0.004, -0.001, 0.003, 0.002, -0.004, 0.001, 0.005, -0.003, 0.001],
        index=pd.MultiIndex.from_tuples(
            [(day, id) for id in ('MKT', 'BND') for day in pd.bdate_range('2024-01-03', periods=10)],
            names=['timestamp', 'id'])),
    window=5,
)
