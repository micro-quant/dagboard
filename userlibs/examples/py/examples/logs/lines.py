import pandas as pd

import examples.logs.access_log as access_log


def handle(log: str = 'sample', service: str = '', selected: pd.Series = None, status: str = '5xx',
           limit: int = 100) -> pd.DataFrame:
    '''
    A web server's log lines in the window a viewer selected on a time chart of the log, or the
    whole log: the latest first, as a table.

    Args:
        log: "sample" for the sample access log, or an http(s) URL of a log in its format (see
            logs.error_rate).
        service: one service, such as api, or "all" or empty for every service.
        selected: a time chart's Selected Range, such as logs.error_rate's chart's, whose first
            and last timestamps bound the window (the last one's whole window included); None
            or empty for the whole log.
        status: which requests to keep: a class such as 5xx or 4xx, a status such as 503, or
            "all" or empty for every request; 5xx when left empty.
        limit: how many lines to keep at most, the latest; 100 when left empty.

    Returns:
        A DataFrame with one row per request, latest first, with the columns time (UTC, as
        text: 2025-06-02 14:21:07), service, ip, method, path, status, bytes and latency_ms.
    '''
    rows = access_log.within(access_log.services(access_log.table(log), service), selected)
    wanted = (status or '').strip().lower()
    if wanted not in ('', 'all'):
        if len(wanted) == 3 and wanted.endswith('xx') and wanted[0].isdigit():
            rows = rows[rows['status'] // 100 == int(wanted[0])]
        elif wanted.isdigit():
            rows = rows[rows['status'] == int(wanted)]
        else:
            raise ValueError(f'logs.lines: status is {status!r}; give a class such as 5xx, a status such as 503, or all.')
    latest = rows.sort_values('timestamp', ascending=False, kind='stable').head(max(int(limit), 1))
    return pd.DataFrame({
        'time': latest['timestamp'].dt.strftime('%Y-%m-%d %H:%M:%S'),
        'service': latest['service'],
        'ip': latest['ip'],
        'method': latest['method'],
        'path': latest['path'],
        # int64, not int: Pyodide's int is 32 bits, where a response of 2 GiB or more would wrap
        'status': latest['status'].astype('int64'),
        'bytes': latest['bytes'].astype('int64'),
        'latency_ms': latest['latency_ms'].astype(float),
    }).reset_index(drop=True)


input_fixtures = dict(log='sample', service='api', status='5xx', limit=20)
