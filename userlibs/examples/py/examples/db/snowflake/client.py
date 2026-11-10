import datetime
import logging
import os
import re
import time
import uuid

import pandas as pd

from examples.db import sql
from examples.utils import web

log = logging.getLogger(__name__)

# Snowflake's SQL API, with the requests package only, so no Snowflake connector: a programmatic
# access token in a declared secret
TOKEN_VARIABLE = 'SNOWFLAKE_TOKEN'
TIMEOUT_SECONDS = 110  # how long Snowflake may run a statement, under the 150 s a dagboard's call is given
DEADLINE_SECONDS = 120  # how long a brick waits for its statement in all
POLL_SECONDS = 1
ACCOUNT = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.-]*$')
EPOCH = datetime.date(1970, 1, 1)


def _token():
    return os.getenv(TOKEN_VARIABLE, '')


_web = web.Client('Snowflake', ttl=0, secrets=lambda: [_token()])


def base_url(account):
    '''https://<account>.snowflakecomputing.com, from an account identifier such as myorg-myaccount
    or xy12345.eu-central-1, or the account's URL.'''
    account = (account or '').strip()
    account = re.sub(r'^https?://', '', account).split('/')[0]
    account = re.sub(r'\.snowflakecomputing\.com$', '', account, flags=re.IGNORECASE)
    if not account or not ACCOUNT.match(account):
        raise ValueError("Give the Snowflake account's identifier, such as myorg-myaccount, or its URL.")
    return f'https://{account}.snowflakecomputing.com'


def _headers():
    token = _token()
    if not token:
        raise ConnectionError(f'Snowflake needs the {TOKEN_VARIABLE} secret: set it to a programmatic access token, '
                              "made in Snowsight under the user's settings. A role that may only read keeps the "
                              'bricks from writing.')
    return {'Authorization': f'Bearer {token}', 'X-Snowflake-Authorization-Token-Type': 'PROGRAMMATIC_ACCESS_TOKEN'}


def _timestamp(text):
    seconds, _, fraction = text.split(' ')[0].partition('.')
    nanos = int((fraction + '000000000')[:9]) if fraction else 0
    sign = -1 if seconds.startswith('-') else 1
    return pd.Timestamp(int(seconds) * 10 ** 9 + sign * nanos, unit='ns', tz='UTC')


def _value(column, value):
    '''A value of Snowflake's answer, which is text, as Python: numbers, booleans, dates and
    timestamps typed. TIMESTAMP_TZ and _LTZ are instants, and _NTZ a wall clock time read as UTC.'''
    if value is None:
        return None
    kind = (column.get('type') or 'text').lower()
    if kind == 'fixed':
        return int(value) if not column.get('scale') else float(value)
    if kind == 'real':
        return float(value)
    if kind == 'boolean':
        return value.lower() == 'true'
    if kind == 'date':
        return EPOCH + datetime.timedelta(days=int(value))
    if kind.startswith('timestamp'):
        return _timestamp(value)
    if kind == 'time':
        seconds = float(value)
        return (datetime.datetime.min + datetime.timedelta(seconds=seconds)).time().isoformat()
    return value


def _frame(meta, rows):
    columns = meta.get('rowType') or []
    return sql.frame([c['name'] for c in columns], ([_value(c, v) for c, v in zip(columns, row)] for row in rows))


def run(account, statement, params=None, allow_writes=False, warehouse='', database='', role='') -> pd.DataFrame:
    '''The rows of a statement, with its :name placeholders as bound values, of type TEXT.'''
    sql.check_read_only(statement, allow_writes, backslash=True)
    statement, values = sql.bind(statement, params, 'qmark', backslash=True)
    url = base_url(account)
    body = {'statement': statement, 'timeout': TIMEOUT_SECONDS}
    for key, value in (('warehouse', warehouse), ('database', database), ('role', role)):
        if value and value.strip():
            body[key] = value.strip()
    if values:
        body['bindings'] = {str(i + 1): {'type': 'TEXT', 'value': None if v is None else str(v)} for i, v in enumerate(values)}
    if allow_writes and sql.statements(statement, backslash=True) > 1:
        body['parameters'] = {'MULTI_STATEMENT_COUNT': '0'}
    deadline = time.monotonic() + DEADLINE_SECONDS
    # requestId, with retry=true on the posts after the first, as the web client sends again after a
    # gateway's 502 or 504, which can come once a write has run: Snowflake doesn't run it again then
    answer = _web.request('POST', f'{url}/api/v2/statements', 'the statement', body=body, headers=_headers(), cache=False,
                          accept=(200, 202), params={'requestId': str(uuid.uuid4())}, retry_params={'retry': 'true'})
    handle = answer.get('statementHandle')
    while answer.get('resultSetMetaData') is None and handle:
        if time.monotonic() > deadline:
            raise TimeoutError(f"Snowflake's statement {handle} didn't finish in {DEADLINE_SECONDS} s.")
        time.sleep(POLL_SECONDS)
        answer = _web.request('GET', f'{url}/api/v2/statements/{handle}', 'the statement', headers=_headers(), cache=False,
                              accept=(200, 202))
    meta = answer.get('resultSetMetaData') or {}
    rows = list(answer.get('data') or [])
    for partition in range(1, len(meta.get('partitionInfo') or [])):
        more = _web.get_json(f'{url}/api/v2/statements/{handle}', f'part {partition + 1} of the results',
                             params={'partition': partition}, headers=_headers(), cache=False)
        rows += more.get('data') or []
    return _frame(meta, rows)


def _name(part):
    '''A name as Snowflake keeps it: an unquoted simple one in capitals.'''
    part = part.strip()
    if part.startswith('"') and part.endswith('"'):
        return part[1:-1].replace('""', '"')
    return part.upper() if sql.SIMPLE_NAME.match(part) else part


def list_tables(account, schema='', warehouse='', database='', role='') -> pd.DataFrame:
    schema = (schema or '').strip()
    catalog, schema = schema.rsplit('.', 1) if '.' in schema else ('', schema)
    tables = f'{sql.quote(catalog)}.information_schema.tables' if catalog else 'information_schema.tables'
    statement = (f'SELECT table_schema AS "schema", table_name AS "name", table_type AS "type" FROM {tables} '
                 "WHERE table_schema <> 'INFORMATION_SCHEMA'" + (' AND table_schema = :schema' if schema else '') +
                 ' ORDER BY 1, 2')
    df = run(account, statement, {'schema': _name(schema)} if schema else None, False, warehouse, database, role)
    return sql.table_kinds(df)


def read(account, schema, table, columns, where, params, limit, warehouse='', database='', role='') -> pd.DataFrame:
    statement = sql.select(schema, table, columns, where, limit, backslash=True)
    return run(account, statement, params, False, warehouse, database, role)


def call_procedure(account, procedure, params=None, warehouse='', database='', role='') -> pd.DataFrame:
    args = ', '.join(f':{key}' for key in (params or {}))
    return run(account, f'CALL {sql.procedure(procedure)}({args})', params, True, warehouse, database, role)
