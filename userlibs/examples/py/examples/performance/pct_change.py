import numpy as np
import pandas as pd
import examples.performance.returns_math as retmath

def handle(ts: pd.Series) -> pd.Series:
    '''
    Returns of each id's prices from one period to the next: price / previous price - 1.

    Args:
        ts: prices indexed by (timestamp, id), at any frequency.

    Returns:
        A series indexed by (timestamp, id) with returns as fractions (0.01 = 1%), one per period of
        the input: daily returns for daily prices, hourly returns for hourly prices. Each return is
        over the id's own previous price, so a timestamp where the id has no price, such as a
        stock's weekend beside a crypto, has no return and is left out, and the next return spans
        the gap. Each id's first period, and periods after a price of zero, have no return and are
        left out.
    '''
    prices = ts.dropna()
    returns = prices.groupby(level='id').pct_change(fill_method=None)
    return returns.replace([np.inf, -np.inf], np.nan).dropna()

input_fixtures = dict(ts=retmath.sample_prices())
