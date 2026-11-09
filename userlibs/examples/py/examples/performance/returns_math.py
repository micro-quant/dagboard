'''
Helpers shared by the performance bricks. This module has no handle, so it is not a brick.

Returns are fractions (0.01 = 1%) in a series indexed by (timestamp, id).
'''
import re

import pandas as pd
import numpy as np


def check_periods(brick: str, rolling_period: int = None, periods_per_year: int = None) -> None:
    '''
    Raises ValueError, naming the brick and the parameter, for a rolling_period below 2, since a window of one
    return has no standard deviation, or a periods_per_year below 1. None skips a check.
    '''
    if rolling_period is not None and rolling_period < 2:
        raise ValueError(f'{brick}: rolling_period is {rolling_period}; give 2 or more periods.')
    if periods_per_year is not None and periods_per_year < 1:
        raise ValueError(f'{brick}: periods_per_year is {periods_per_year}; give 1 or more, such as 252 for daily '
                         'returns or 12 for monthly ones.')


def per_period_rate(annual_rate: float, periods_per_year: int = 252) -> float:
    '''Converts an annual rate (0.04 = 4%) to the compounded rate of one period: (1 + rate) ** (1 / periods_per_year) - 1'''
    periods = 1 if periods_per_year is None else periods_per_year
    return (1 + annual_rate) ** (1 / periods) - 1


def _spread(values: pd.Series, returns: pd.Series) -> pd.Series:
    '''values, computed over returns.dropna(), put back on the index of returns, with NaN where a return is missing'''
    present = returns.notna().to_numpy()
    if present.all():
        return values
    res = pd.Series(np.nan, index=returns.index, name=values.name)
    res.iloc[np.flatnonzero(present)] = values.to_numpy()
    return res


def rolling_sharpe(returns: pd.Series, rolling_period: int = 14, periods_per_year: int = 252, annualize: bool = True, risk_free_rate: float = 0.0) -> pd.Series:
    '''
    Rolling Sharpe ratio of one series of returns: the mean of the excess returns over each window,
    divided by their standard deviation, times sqrt(periods_per_year) when annualize is True.
    risk_free_rate is annual and is converted to a per-period rate with per_period_rate.
    A window is the last rolling_period returns the series has: missing returns, such as a stock's
    weekends beside a crypto, are skipped, and the result is NaN where the return is missing.
    '''
    excess = returns.dropna() - per_period_rate(risk_free_rate, periods_per_year)
    res = excess.rolling(rolling_period).mean() / excess.rolling(rolling_period).std()
    if annualize:
        res = res * np.sqrt(1 if periods_per_year is None else periods_per_year)
    return _spread(res, returns)


def rolling_sortino(returns: pd.Series, rolling_period: int = 14, periods_per_year: int = 252, annualize: bool = True, risk_free_rate: float = 0.0) -> pd.Series:
    '''
    Rolling Sortino ratio of one series of returns: the mean of the excess returns over each window,
    divided by their downside deviation sqrt(sum(min(excess, 0) ** 2) / rolling_period), times
    sqrt(periods_per_year) when annualize is True. A window without a negative excess return has no
    downside deviation, so its ratio is NaN.
    risk_free_rate is annual and is converted to a per-period rate with per_period_rate.
    A window is the last rolling_period returns the series has: missing returns, such as a stock's
    weekends beside a crypto, are skipped, and the result is NaN where the return is missing.
    '''
    excess = returns.dropna() - per_period_rate(risk_free_rate, periods_per_year)
    downside = (
        excess.rolling(rolling_period).apply(
            lambda x: (x[x < 0] ** 2).sum(), raw=True
        )
        / rolling_period
    )
    res = excess.rolling(rolling_period).mean() / np.sqrt(downside.where(downside > 0))
    if annualize:
        res = res * np.sqrt(1 if periods_per_year is None else periods_per_year)
    return _spread(res, returns)


def rolling_volatility(returns: pd.Series, rolling_period: int = 14, periods_per_year: int = 252) -> pd.Series:
    '''
    Rolling volatility of one series of returns: their standard deviation over each window, times
    sqrt(periods_per_year). A window is the last rolling_period returns the series has: missing
    returns are skipped, and the result is NaN where the return is missing.
    '''
    res = returns.dropna().rolling(rolling_period).std() * np.sqrt(periods_per_year)
    return _spread(res, returns)


def compsum(returns):
    """Calculates rolling compounded returns"""
    return returns.add(1).cumprod() - 1


def to_prices(returns, base=1e5):
    """Converts returns series to price data"""
    returns = returns.copy().fillna(0).replace([np.inf, -np.inf], float("NaN"))
    return base + base * compsum(returns)


def drawdowns(returns, base=1e5):
    """
    Calculates the drawdown at each period, as a fraction (-0.05 = 5% below the peak).
    The peak includes the starting capital, so a first return of -5% is a drawdown of -5%.
    """
    prices = to_prices(returns, base)
    peaks = np.maximum(np.maximum.accumulate(prices), base)
    dd = prices / peaks - 1.0
    return dd.replace([np.inf, -np.inf, -0], 0)


# Frequency aliases that pandas 2.2 deprecated, and the ones that replace them
_FREQUENCY_ALIASES = {
    'M': 'ME', 'BM': 'BME', 'SM': 'SME', 'CBM': 'CBME',
    'Q': 'QE', 'BQ': 'BQE',
    'A': 'YE', 'Y': 'YE', 'BA': 'BYE', 'BY': 'BYE',
    'H': 'h', 'BH': 'bh', 'CBH': 'cbh',
    'T': 'min', 'S': 's', 'L': 'ms', 'U': 'us', 'N': 'ns',
}


def frequency_alias(freq: str) -> str:
    '''Replaces a deprecated pandas frequency alias with the current one: 'M' -> 'ME', '2Q' -> '2QE', 'A-DEC' -> 'YE-DEC', 'H' -> 'h'. Other aliases are returned unchanged.'''
    match = re.fullmatch(r'(\d*)([A-Z]+)(-\w+)?', freq.strip())
    if match is None or match.group(2) not in _FREQUENCY_ALIASES:
        return freq
    return match.group(1) + _FREQUENCY_ALIASES[match.group(2)] + (match.group(3) or '')


def datetime_timestamps(series: pd.Series) -> pd.Series:
    '''
    Returns series with its timestamp level as a DatetimeIndex, which pandas needs to group by time.
    The worker delivers that level as a UTC DatetimeIndex, but a caller in Python may pass object
    timestamps. The series itself is returned when the level is already a DatetimeIndex, and a
    converted copy otherwise.
    '''
    index = series.index
    level = index.names.index('timestamp')
    values = index.levels[level]
    if isinstance(values, pd.DatetimeIndex):
        return series
    aware = any(getattr(value, 'tzinfo', None) is not None for value in values)
    return series.set_axis(index.set_levels(pd.to_datetime(values, utc=aware), level=level))


def ids_of(series: pd.Series) -> list:
    '''The ids of a (timestamp, id) series that have at least one value, in the order they appear'''
    return list(series.dropna().index.unique(level='id'))


def select_id(series: pd.Series, id: str) -> pd.Series:
    '''The values of one id, indexed by timestamp. Raises ValueError when the id is not in the series.'''
    if id not in series.index.unique(level='id'):
        known = ', '.join(str(i) for i in series.index.unique(level='id'))
        raise ValueError(f"id {id!r} is not in the series; its ids are: {known}")
    return series.xs(id, level='id')


def sample_returns(ids=('AAA', 'BBB', 'CCC'), periods: int = 64, start: str = '2024-01-02') -> pd.Series:
    '''Deterministic daily returns (fractions) indexed by (timestamp, id), used as sample input by the bricks'''
    t = np.arange(periods)
    market = 0.0005 + 0.009 * np.sin(0.7 * t) + 0.004 * np.cos(2.9 * t)
    values = np.column_stack([
        (0.6 + 0.4 * k) * market + 0.006 * np.sin((1.3 + 0.4 * k) * t + k)
        for k in range(len(ids))
    ])
    timestamps = pd.bdate_range(start, periods=periods, tz='UTC')
    index = pd.MultiIndex.from_product([timestamps, list(ids)], names=['timestamp', 'id'])
    return pd.Series(values.ravel(), index=index)


def sample_prices(ids=('AAA', 'BBB', 'CCC'), periods: int = 64, start: str = '2024-01-02') -> pd.Series:
    '''Deterministic daily prices indexed by (timestamp, id), starting near 100, used as sample input by the bricks'''
    return (1 + sample_returns(ids, periods, start)).groupby(level='id').cumprod() * 100
