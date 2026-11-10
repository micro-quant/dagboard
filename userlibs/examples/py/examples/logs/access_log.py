'''Shared code for the logs bricks: the sample web-server access log, and the parser that turns a
log into a table. This module has no handle, so the worker doesn't list it as a brick.

The sample log is synthetic: about 50,000 requests to three made-up services (web, api and auth)
over three days, from 2025-06-02 to 2025-06-04 UTC, from documentation IP addresses (RFC 5737),
with a daily traffic cycle and three incidents:
- api, 2025-06-02 14:20 to 14:50: a bad deploy, with 5xx errors on the orders endpoints;
- auth, 2025-06-03 08:10 to 08:35: a database failover, with 503s and slow logins;
- web, 2025-06-04 16:00 to 16:40: slow pages, with 504 timeouts.
It's generated in code from a fixed seed, using only random.Random's random(), whose sequence
Python keeps the same across versions, so every run gives the same lines and no file ships.

A log line is the Combined Log Format with the service and the response time appended, as nginx
writes them with a custom log_format:

    203.0.113.7 - - [02/Jun/2025:14:21:07 +0000] "GET /api/v1/orders HTTP/1.1" 500 512 "-" "curl/8.5.0" service=api rt=0.845
'''
import functools
import math
import random
import re
from datetime import datetime, timedelta, timezone

import pandas as pd

import examples.utils.selected as selected_
from examples.utils import web

SAMPLE = 'sample'
START = datetime(2025, 6, 2, tzinfo=timezone.utc)
DAYS = 3
REQUESTS = 50_000
SEED = 1397

LINE = re.compile(
    r'^(?P<ip>\S+) \S+ \S+ \[(?P<time>[^\]]+)\] "(?P<method>[A-Z]+) (?P<path>\S+) [^"]*" (?P<status>\d{3}) '
    r'(?P<bytes>\d+|-) "[^"]*" "[^"]*" service=(?P<service>\S+) rt=(?P<rt>[\d.]+)\s*$')
COLUMNS = ['timestamp', 'service', 'ip', 'method', 'path', 'endpoint', 'status', 'bytes', 'latency_ms']

# service -> (share of the traffic, [(method, path or a template with {id} or {slug}, weight, median ms)])
ENDPOINTS = {
    'web': (0.45, [
        ('GET', '/', 30, 40), ('GET', '/pricing', 8, 55), ('GET', '/docs/{slug}', 20, 70),
        ('GET', '/blog/{slug}', 12, 65), ('GET', '/static/app.js', 25, 12), ('GET', '/search', 5, 180),
    ]),
    'api': (0.40, [
        ('GET', '/api/v1/orders', 20, 90), ('POST', '/api/v1/orders', 10, 160), ('GET', '/api/v1/orders/{id}', 25, 45),
        ('GET', '/api/v1/quotes', 25, 35), ('GET', '/api/v1/portfolio', 12, 210), ('DELETE', '/api/v1/orders/{id}', 3, 70),
    ]),
    'auth': (0.15, [
        ('POST', '/auth/login', 20, 240), ('POST', '/auth/token', 45, 30), ('GET', '/auth/session', 30, 15),
        ('POST', '/auth/logout', 5, 20),
    ]),
}
SLUGS = ['getting-started', 'dagboards', 'bricks', 'widgets', 'pricing-faq', 'release-notes', 'python', 'sql']
AGENTS = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)',
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)', 'curl/8.5.0', 'python-requests/2.32.3']
# (service, start, minutes, endpoints hit or None for all, share of 5xx, status, latency factor)
INCIDENTS = [
    ('api', datetime(2025, 6, 2, 14, 20, tzinfo=timezone.utc), 30, {'/api/v1/orders', '/api/v1/orders/{id}'}, 0.45, 500, 2.5),
    ('auth', datetime(2025, 6, 3, 8, 10, tzinfo=timezone.utc), 25, None, 0.6, 503, 6.0),
    ('web', datetime(2025, 6, 4, 16, 0, tzinfo=timezone.utc), 40, None, 0.25, 504, 8.0),
]


def table(log=SAMPLE) -> pd.DataFrame:
    '''The log as a table, one row per request, sorted by time, with the columns timestamp (UTC),
    service, ip, method, path, endpoint (the path with ids and slugs replaced, such as
    /api/v1/orders/{id}), status, bytes and latency_ms. `log` is "sample" for the sample log, or
    an http(s) URL of a log in the format above. Kept per process, so the bricks of one dagboard
    parse it once; don't change what it returns.'''
    return _table((log or SAMPLE).strip())


@functools.lru_cache(maxsize=4)
def _table(log):
    if log == SAMPLE:
        lines = sample_lines()
    elif log.lower().startswith(('http://', 'https://')):
        lines = _client.get_bytes(log, f'the log {log}').decode('utf-8', 'replace').splitlines()
    else:
        raise ValueError(f'logs: log is {log!r}; give "sample" for the sample log, or an http(s) URL of a log.')
    return parse(lines)


_client = web.Client('The log server', ttl=600)


def parse(lines) -> pd.DataFrame:
    '''The table of `lines`, as table() describes it. Lines that don't match the format are
    skipped; a log with none that do raises ValueError.'''
    rows = []
    for line in lines:
        match = LINE.match(line)
        if match:
            rows.append(match.groupdict())
    if not rows:
        raise ValueError('logs: no line of the log matches the format: the Combined Log Format followed by '
                         'service=<name> rt=<seconds>.')
    frame = pd.DataFrame(rows)
    out = pd.DataFrame({
        'timestamp': pd.to_datetime(frame['time'], format='%d/%b/%Y:%H:%M:%S %z', utc=True),
        'service': frame['service'],
        'ip': frame['ip'],
        'method': frame['method'],
        'path': frame['path'],
        'endpoint': frame['path'].map(endpoint),
        # int64, not int: Pyodide's int is 32 bits, where a response of 2 GiB or more would wrap
        'status': frame['status'].astype('int64'),
        'bytes': pd.to_numeric(frame['bytes'].replace('-', '0')).astype('int64'),
        'latency_ms': (frame['rt'].astype(float) * 1000).round(1),
    })
    return out.sort_values('timestamp', kind='stable').reset_index(drop=True)


ID = re.compile(r'/\d+(?=/|$)')


def endpoint(path):
    '''A path's endpoint: without its query, numeric ids as {id}, and the docs' and blog's pages as {slug}.'''
    path = path.split('?', 1)[0]
    path = ID.sub('/{id}', path)
    for prefix in ('/docs/', '/blog/'):
        if path.startswith(prefix) and len(path) > len(prefix):
            return prefix + '{slug}'
    return path


def services(frame, service):
    '''The rows of one service, or all of them when service is empty or "all".'''
    service = (service or '').strip()
    if service in ('', 'all'):
        return frame
    known = sorted(frame['service'].unique())
    if service not in known:
        raise ValueError(f'logs: the log has no service {service!r}; its services are {known}.')
    return frame[frame['service'] == service]


def within(rows, selected):
    '''The rows in the window a time chart's Selected Range bounds: from its first timestamp up to
    the step after its last, so the last window of a chart of windows counts whole; all of them
    when nothing is selected.'''
    bounds = selected_.span(selected)
    if bounds is None:
        return rows
    start, end = bounds
    stamps = selected.index.get_level_values('timestamp' if 'timestamp' in selected.index.names else 0)
    unique = pd.to_datetime(pd.Index(stamps).unique(), utc=True).sort_values()
    if len(unique) > 1:
        return rows[(rows['timestamp'] >= start) & (rows['timestamp'] < end + (unique[1] - unique[0]))]
    return rows[(rows['timestamp'] >= start) & (rows['timestamp'] <= end)]


def sample_lines():
    '''The sample log's lines, in time order.'''
    rng = random.Random(SEED)
    seconds = DAYS * 86400
    lines = []
    for _ in range(REQUESTS):
        # The traffic peaks at 14:00 UTC and is lowest at 02:00: accept a uniform time with that weight
        while True:
            offset = rng.random() * seconds
            hour = (offset % 86400) / 3600
            if rng.random() < 0.55 + 0.45 * math.cos((hour - 14) / 24 * 2 * math.pi):
                break
        lines.append((offset, _request(rng, START + timedelta(seconds=offset))))
    lines.sort(key=lambda pair: pair[0])
    return [line for _, line in lines]


def _request(rng, when):
    service = _pick(rng, [(name, share) for name, (share, _) in ENDPOINTS.items()])
    method, template, median = _pick(rng, [((m, p, ms), w) for m, p, w, ms in ENDPOINTS[service][1]])
    path = template.replace('{id}', str(1000 + int(rng.random() * 9000))).replace('{slug}', SLUGS[int(rng.random() * len(SLUGS))])
    factor, status = 1.0, None
    for name, start, minutes, hit, share, code, slower in INCIDENTS:
        if name == service and start <= when < start + timedelta(minutes=minutes) and (hit is None or template in hit):
            factor = slower
            if rng.random() < share:
                status = code
    if status is None:
        status = _status(rng, method)
    latency = median * factor * math.exp(0.6 * _normal(rng))
    if status >= 500 and status != 504:
        latency *= 0.4 + rng.random()
    if status == 504:
        latency = 30000 + rng.random() * 200
    size = 0 if status in (204, 304) else int(200 + rng.random() * (4000 if service == 'web' else 1500))
    ip = f"{['192.0.2', '198.51.100', '203.0.113'][int(rng.random() * 3)]}.{1 + int(rng.random() * 254)}"
    agent = AGENTS[int(rng.random() * len(AGENTS))]
    return (f'{ip} - - [{when.strftime("%d/%b/%Y:%H:%M:%S")} +0000] "{method} {path} HTTP/1.1" {status} {size} '
            f'"-" "{agent}" service={service} rt={latency / 1000:.3f}')


def _status(rng, method):
    draw = rng.random()
    if draw < 0.003:
        return 500
    if draw < 0.004:
        return 502
    if draw < 0.012:
        return 404
    if draw < 0.018:
        return 401
    if draw < 0.022:
        return 429
    if draw < 0.026:
        return 400
    if method == 'GET' and draw < 0.08:
        return 304
    if method == 'POST':
        return 201
    if method == 'DELETE':
        return 204
    return 200


def _pick(rng, weighted):
    total = sum(weight for _, weight in weighted)
    draw = rng.random() * total
    for value, weight in weighted:
        draw -= weight
        if draw < 0:
            return value
    return weighted[-1][0]


def _normal(rng):
    '''A standard normal draw, by Box-Muller from random() alone.'''
    return math.sqrt(-2 * math.log(1 - rng.random())) * math.cos(2 * math.pi * rng.random())
