import pandas as pd
import examples.performance.returns_math as retmath
from examples.utils import frequency

def handle(returns:pd.Series, freq:str='ME') -> pd.Series:
    '''
    Compounds each id's returns over calendar periods: (1 + r1) * (1 + r2) * ... - 1, in percent.

    Args:
        returns: periodic returns as fractions (0.01 = 1%), indexed by (timestamp, id).
        freq: a pandas frequency alias for the periods: 'ME' months (default), 'QE' quarters,
            'YE' years, 'W' weeks, '3D' three days. The old aliases 'M', 'Q', 'A' and 'Y', and
            lowercase ones such as '3d', still work.

    Returns:
        A series indexed by (period end, id) with each period's compounded return in percent
        (1.5 = 1.5%). A period in which an id has no returns is NaN.
    '''
    alias = frequency.alias(freq)
    try:
        pd.tseries.frequencies.to_offset(alias)
    except (TypeError, ValueError):
        raise ValueError(f"aggregate_returns: freq is {freq!r}; give a pandas frequency alias such as 'ME' (months), "
                         "'QE' (quarters), 'YE' (years), 'W' (weeks) or '3D' (three days).") from None
    returns = retmath.datetime_timestamps(returns)
    time_grper = pd.Grouper(level='timestamp', freq=alias)
    symb_grper = pd.Grouper(level='id')
    agg_return = lambda returns: (returns.add(1).prod(min_count=1) - 1)*100
    return returns.groupby([
            time_grper,
            symb_grper,
        ]).apply(agg_return)

input_fixtures = dict(returns=retmath.sample_returns())
