import numpy as np
import pandas as pd

import examples.logs.access_log as access_log
from examples.utils import frequency

MIN_ERRORS = 3  # a window with fewer errors is never flagged: one or two are noise


def handle(log: str = 'sample', service: str = '', window: str = '5min', threshold: float = 4.0) -> pd.Series:
    '''
    The share of a web server's requests that failed with a 5xx status, per window of time, with
    the windows that stand out flagged as anomalies.

    A window is flagged when it has at least 3 errors and its error rate is more than `threshold`
    standard deviations above the log's: the share of failed requests over the whole log (and
    service), with the deviation a window of its number of requests would have by chance, the
    square root of rate × (1 - rate) / requests. A quiet window needs a higher rate to stand out.

    Args:
        log: "sample" for the sample access log of three made-up services over three days (see
            the README's Sample data), or an http(s) URL of a log in the same format: the
            Combined Log Format followed by service=<name> rt=<seconds>.
        service: one service, such as api, or "all" or empty for every service.
        window: the length of each window, as pandas writes it: 1min, 5min, 15min or 1h.
        threshold: how many standard deviations above the log's error rate flag a window; 4
            when left empty. Lower flags more windows.

    Returns:
        A timeseries indexed by (timestamp, id), each window's start in UTC, with the ids
        error_rate (in %), limit (the rate above which the window is flagged, in %, higher for
        quieter windows) and anomaly (the error rate of a flagged window, missing elsewhere).
        Windows with no request have a rate of 0 and no limit.
    '''
    if threshold <= 0:
        raise ValueError(f'logs.error_rate: threshold is {threshold}; it must be more than 0.')
    rows = access_log.services(access_log.table(log), service)
    try:
        # By its nanoseconds, since pandas 3 makes a day a calendar day, which Timedelta doesn't take
        length = pd.Timedelta(pd.tseries.frequencies.to_offset(frequency.alias(window)).nanos)
    except ValueError as err:
        raise ValueError(f'logs.error_rate: window is {window!r}; give a length such as 1min, 5min, 15min or 1h.') from err
    stats = rows.set_index('timestamp').resample(length)['status'].agg(['size', lambda s: (s >= 500).sum()])
    stats.columns = ['requests', 'errors']
    requests = stats['requests'].where(stats['requests'] > 0)
    rate = (stats['errors'] / requests * 100).fillna(0.0)
    base = stats['errors'].sum() / max(stats['requests'].sum(), 1)
    limit = (base + threshold * np.sqrt(base * (1 - base) / requests)) * 100
    flagged = (rate > limit) & (stats['errors'] >= MIN_ERRORS)
    frame = pd.DataFrame({
        'error_rate': rate.round(3),
        'limit': limit.round(3),
        'anomaly': rate.where(flagged).round(3),
    }, index=pd.Index(rate.index, name='timestamp')).rename_axis(columns='id')
    return frame.stack(future_stack=True).astype(float)


input_fixtures = dict(log='sample', service='api', window='15min')
