import pandas as pd

import examples.logs.access_log as access_log
from examples.utils import frequency

CLASSES = ['2xx', '3xx', '4xx', '5xx']


def handle(log: str = 'sample', service: str = '', window: str = '1h') -> pd.Series:
    '''
    How many of a web server's requests ended in each class of HTTP status, per window of time,
    for a stacked bar chart.

    Args:
        log: "sample" for the sample access log, or an http(s) URL of a log in its format (see
            logs.error_rate).
        service: one service, such as api, or "all" or empty for every service.
        window: the length of each window, as pandas writes it, such as 15min, 1h or 1D; 1h when
            left empty.

    Returns:
        A timeseries indexed by (timestamp, id), each window's start in UTC, with the ids 2xx,
        3xx, 4xx and 5xx and the number of requests as the value.
    '''
    rows = access_log.services(access_log.table(log), service)
    try:
        # By its nanoseconds, since pandas 3 makes a day a calendar day, which Timedelta doesn't take
        length = pd.Timedelta(pd.tseries.frequencies.to_offset(frequency.alias(window) or '1h').nanos)
    except ValueError as err:
        raise ValueError(f'logs.status_codes: window is {window!r}; give a length such as 15min, 1h or 1D.') from err
    kind = (rows['status'] // 100).map(lambda n: f'{n}xx')
    counts = rows.assign(kind=kind).set_index('timestamp').groupby([pd.Grouper(freq=length), 'kind']).size()
    table = counts.unstack('kind').reindex(columns=CLASSES).fillna(0.0)
    table.index.name = 'timestamp'
    return table.rename_axis(columns='id').stack(future_stack=True).astype(float)


input_fixtures = dict(log='sample', service='auth', window='1h')
