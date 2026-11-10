import base64
import datetime
import json
import logging
import os
import threading
import time
import uuid

import pandas as pd

from examples.db import sql
from examples.utils import web

log = logging.getLogger(__name__)

# BigQuery's REST API, with the requests package only, so no Google SDK: a service account's key
# file, or a user's application default credentials, in a declared secret
CREDENTIALS_VARIABLE = 'BIGQUERY_CREDENTIALS'
BASE_URL = 'https://bigquery.googleapis.com/bigquery/v2'
TOKEN_URL = 'https://oauth2.googleapis.com/token'
SCOPE = 'https://www.googleapis.com/auth/bigquery'
WAIT_MS = 20000  # how long each jobs.query or getQueryResults call waits for the job
DEADLINE_SECONDS = 120  # how long a brick waits for its query in all
PAGE_ROWS = 20000
MAX_ROWS = 1000000  # a query that returns more fails, asking for a LIMIT
MARK = '`'

_tokens = {}  # (access token, when it expires), by a hash of the credentials
_lock = threading.Lock()


def _raw():
    return os.getenv(CREDENTIALS_VARIABLE, '')


def _secrets():
    raw = _raw()
    found = [raw]
    try:
        info = json.loads(raw) if raw else {}
    except ValueError:
        info = {}
    found += [info.get(k, '') for k in ('private_key', 'client_secret', 'refresh_token')]
    found += [token for token, _ in _tokens.values()]
    return [s for s in found if s]


_web = web.Client('BigQuery', BASE_URL, ttl=0, secrets=_secrets)


def credentials():
    '''The parsed credentials, from the BIGQUERY_CREDENTIALS secret.'''
    raw = _raw()
    if not raw:
        raise ConnectionError(f'BigQuery needs the {CREDENTIALS_VARIABLE} secret: set it to the JSON of a service '
                              "account's key file, or of a user's application default credentials. A role such as "
                              'BigQuery Data Viewer with BigQuery Job User lets the bricks read only.')
    try:
        info = json.loads(raw)
    except ValueError as err:
        raise ValueError(f"{CREDENTIALS_VARIABLE} should hold a key file's JSON, which it doesn't.") from err
    if info.get('type') not in ('service_account', 'authorized_user'):
        raise ValueError(f"{CREDENTIALS_VARIABLE} should hold a service account's key file or a user's application "
                         f"default credentials, not credentials of type {info.get('type')!r}.")
    return raw, info


def _b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode()


def _assertion(info, now):
    '''The signed JWT that a service account exchanges for an access token.'''
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    claims = {'iss': info['client_email'], 'scope': SCOPE, 'aud': info.get('token_uri') or TOKEN_URL,
              'iat': now, 'exp': now + 3600}
    signing = _b64(json.dumps({'alg': 'RS256', 'typ': 'JWT'}).encode()) + '.' + _b64(json.dumps(claims).encode())
    key = serialization.load_pem_private_key(info['private_key'].encode(), password=None)
    return signing + '.' + _b64(key.sign(signing.encode(), padding.PKCS1v15(), hashes.SHA256()))


def access_token():
    '''An access token for the credentials, kept until a minute before it expires.'''
    raw, info = credentials()
    key = web.fingerprint(raw)
    with _lock:
        token = _tokens.get(key)
    if token and token[1] > time.time() + 60:
        return token[0]
    now = int(time.time())
    if info['type'] == 'service_account':
        data = {'grant_type': 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion': _assertion(info, now)}
    else:
        data = {'grant_type': 'refresh_token', 'client_id': info.get('client_id', ''),
                'client_secret': info.get('client_secret', ''), 'refresh_token': info.get('refresh_token', '')}
    answer = _web.post_json(info.get('token_uri') or TOKEN_URL, 'an access token', data=data)
    with _lock:
        _tokens[key] = (answer['access_token'], now + int(answer.get('expires_in', 3600)))
    return answer['access_token']


def project_of(project):
    '''The project to run in: project, or the credentials' own.'''
    project = (project or '').strip()
    if project:
        return project
    _, info = credentials()
    found = info.get('project_id') or info.get('quota_project_id')
    if not found:
        raise ValueError('Give the project to run the query in: the credentials name none.')
    return found


def _headers():
    return {'Authorization': f'Bearer {access_token()}'}


def _value(field, cell):
    '''A cell of BigQuery's answer as Python: numbers, booleans, timestamps and dates typed, and
    records and arrays as JSON, encoded once with whatever they hold nested inside.'''
    value = _python(field, cell)
    if isinstance(value, (list, dict)):
        return json.dumps(value, default=str)
    return value


def _python(field, cell):
    '''A cell as Python, with records as dicts and arrays as lists, all the way down.'''
    value = cell.get('v') if isinstance(cell, dict) else cell
    if value is None:
        return None
    kind = field.get('type', 'STRING').upper()
    if field.get('mode') == 'REPEATED':
        item = {**field, 'mode': 'NULLABLE'}
        return [_python(item, v) for v in value]
    if kind in ('RECORD', 'STRUCT'):
        return {f['name']: _python(f, c) for f, c in zip(field.get('fields', []), value.get('f', []))}
    if kind in ('INTEGER', 'INT64'):
        return int(value)
    if kind in ('FLOAT', 'FLOAT64', 'NUMERIC', 'BIGNUMERIC'):
        return float(value)
    if kind in ('BOOLEAN', 'BOOL'):
        return str(value).lower() == 'true'
    if kind == 'TIMESTAMP':
        return pd.Timestamp(int(value), unit='us', tz='UTC')  # formatOptions.useInt64Timestamp: microseconds
    if kind == 'DATE':
        return datetime.date.fromisoformat(value)
    if kind == 'DATETIME':
        return pd.Timestamp(value)
    return value


def frame(answer, rows):
    fields = (answer.get('schema') or {}).get('fields') or []
    return sql.frame([f['name'] for f in fields], ([_value(f, c) for f, c in zip(fields, row.get('f', []))] for row in rows))


def run(statement, params=None, allow_writes=False, project='', location='') -> pd.DataFrame:
    '''The rows of a GoogleSQL statement, with its :name placeholders as BigQuery's named
    parameters, all of type STRING.'''
    sql.check_read_only(statement, allow_writes, backslash=True)
    statement, values = sql.bind(statement, params, 'at', backslash=True)
    project = project_of(project)
    # requestId makes the statement run once however many times the web client posts it, as it
    # does again after a gateway's 502 or 504, which can come once a write has run
    body = {'query': statement, 'useLegacySql': False, 'timeoutMs': WAIT_MS, 'maxResults': PAGE_ROWS,
            'formatOptions': {'useInt64Timestamp': True}, 'requestId': str(uuid.uuid4())}
    if location:
        body['location'] = location
    if values:
        body['parameterMode'] = 'NAMED'
        body['queryParameters'] = [{'name': k, 'parameterType': {'type': 'STRING'}, 'parameterValue': {'value': str(v)}}
                                   for k, v in values.items()]
    deadline = time.monotonic() + DEADLINE_SECONDS
    answer = _web.post_json(f'/projects/{project}/queries', 'the query', body=body, headers=_headers())
    job = answer.get('jobReference') or {}

    def results(page=None):
        if time.monotonic() > deadline:
            raise TimeoutError(f"BigQuery's job {job.get('jobId')} didn't finish in {DEADLINE_SECONDS} s: see it in the "
                               'console, or ask for less.')
        params = {'timeoutMs': WAIT_MS, 'maxResults': PAGE_ROWS, 'formatOptions.useInt64Timestamp': 'true',
                  **({'location': job['location']} if job.get('location') else {}), **({'pageToken': page} if page else {})}
        return _web.get_json(f"/projects/{job.get('projectId', project)}/queries/{job.get('jobId')}", 'the query results',
                             params=params, headers=_headers(), cache=False)

    while not answer.get('jobComplete'):
        answer = results()
    rows = list(answer.get('rows') or [])
    page = answer.get('pageToken')
    while page:
        if len(rows) >= MAX_ROWS:
            break
        more = results(page)
        rows += more.get('rows') or []
        page = more.get('pageToken')
    if page:
        raise ValueError(f'The query returns more than {MAX_ROWS} rows: add a LIMIT, or aggregate in the query.')
    if not answer.get('schema'):
        return pd.DataFrame({'rows_changed': [int(answer.get('numDmlAffectedRows') or 0)]})
    return frame(answer, rows)


def list_tables(schema='', project='') -> pd.DataFrame:
    '''The tables and views of a dataset, or the project's datasets when schema is empty.'''
    project = project_of(project)
    schema = (schema or '').strip()
    if '.' in schema:
        project, schema = schema.rsplit('.', 1)
    rows, page = [], None
    while True:
        params = {'maxResults': 1000, **({'pageToken': page} if page else {})}
        if schema:
            answer = _web.get_json(f'/projects/{project}/datasets/{schema}/tables', f'the tables of {schema}',
                                   params=params, headers=_headers(), cache=False)
            rows += [(schema, t['tableReference']['tableId'], t.get('type', 'TABLE')) for t in answer.get('tables') or []]
        else:
            answer = _web.get_json(f'/projects/{project}/datasets', f'the datasets of {project}', params=params,
                                   headers=_headers(), cache=False)
            rows += [(project, d['datasetReference']['datasetId'], 'dataset') for d in answer.get('datasets') or []]
        page = answer.get('nextPageToken')
        if not page:
            break
    df = sql.frame(['schema', 'name', 'type'], sorted(rows, key=lambda r: r[1]))
    return sql.table_kinds(df) if schema else df


def read(schema, table, columns, where, params, limit, project='', location='') -> pd.DataFrame:
    if not (schema or '').strip() and '.' not in (table or ''):
        raise ValueError('Give the dataset of the table in schema, such as sales, or project.dataset.')
    statement = sql.select(schema, table, columns, where, limit, MARK, backslash=True)
    return run(statement, params, False, project, location)


def call_procedure(procedure, params=None, project='', location='') -> pd.DataFrame:
    args = ', '.join(f':{key}' for key in (params or {}))
    return run(f'CALL {sql.procedure(procedure, MARK)}({args})', params, True, project, location)
