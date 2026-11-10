"""The database Link Bricks over HTTP, BigQuery's REST API and Snowflake's SQL API, answered by a
fake of each. The single-user app leaves them out until it gives bricks secrets (pyproject.toml's
browser-exclude), so a browser skips this file."""
import base64
import json
import os
import unittest
from unittest.mock import patch

import pandas as pd

# The bricks first, so that a browser's run skips this file at their import, before the import of
# cryptography, which it doesn't load, fails
import examples.db.bigquery.client as bigquery
import examples.db.snowflake.client as snowflake
from examples.db.bigquery.call_procedure import handle as bq_call_procedure
from examples.db.bigquery.list_tables import handle as bq_list_tables
from examples.db.bigquery.query import handle as bq_query
from examples.db.bigquery.read_table import handle as bq_read_table
from examples.db.snowflake.list_tables import handle as sf_list_tables
from examples.db.snowflake.query import handle as sf_query
from examples.db.snowflake.read_table import handle as sf_read_table

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from .http_fakes import FakeWeb, Response

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
SERVICE_ACCOUNT = {
    'type': 'service_account', 'project_id': 'my-project', 'client_email': 'reader@my-project.iam.gserviceaccount.com',
    'private_key': KEY.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                     serialization.NoEncryption()).decode(),
    'token_uri': 'https://oauth2.googleapis.com/token',
}
USER = {'type': 'authorized_user', 'client_id': 'id', 'client_secret': 'shh', 'refresh_token': 'refresh-me',
        'quota_project_id': 'user-project'}
BQ = 'https://bigquery.googleapis.com/bigquery/v2'
SCHEMA = {'fields': [{'name': 'corpus', 'type': 'STRING'}, {'name': 'words', 'type': 'INTEGER'},
                     {'name': 'share', 'type': 'FLOAT'}, {'name': 'ok', 'type': 'BOOLEAN'},
                     {'name': 'at', 'type': 'TIMESTAMP'}, {'name': 'day', 'type': 'DATE'},
                     {'name': 'tags', 'type': 'STRING', 'mode': 'REPEATED'},
                     {'name': 'meta', 'type': 'RECORD', 'fields': [{'name': 'n', 'type': 'INTEGER'}]}]}


def row(*cells):
    return {'f': [{'v': c} for c in cells]}


def unb64(text):
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


class TestBigQuery(unittest.TestCase):

    def setUp(self):
        bigquery._tokens.clear()
        patcher = patch.dict(os.environ, {'BIGQUERY_CREDENTIALS': json.dumps(SERVICE_ACCOUNT)})
        patcher.start()
        self.addCleanup(patcher.stop)

    def token(self, request):
        return Response({'access_token': 'ya29.token', 'expires_in': 3600})

    def test_signs_in_as_the_service_account_and_pages_through_the_rows(self):
        pages = {None: {'rows': [row('hamlet', '32446', '0.5', 'true', '1704164645000000', '2024-01-02', [{'v': 'a'}], {'f': [{'v': '1'}]})],
                        'pageToken': 'p2'},
                 'p2': {'rows': [row('kinglear', '27000', None, 'false', None, None, [], None)]}}
        answers = {
            'https://oauth2.googleapis.com/token': self.token,
            f'{BQ}/projects/my-project/queries/job1': lambda r: Response({'jobComplete': True, 'schema': SCHEMA,
                                                                          **pages[r.params.get('pageToken')]}),
            f'{BQ}/projects/my-project/queries': Response({'jobComplete': False, 'jobReference': {'projectId': 'my-project',
                                                                                                  'jobId': 'job1', 'location': 'US'}}),
        }
        with FakeWeb(answers) as fake:
            df = bq_query('SELECT * FROM `bigquery-public-data.samples.shakespeare` WHERE corpus = :corpus', params={'corpus': 'hamlet'})
        self.assertEqual(df['corpus'].tolist(), ['hamlet', 'kinglear'])
        self.assertEqual(df['words'].tolist(), [32446, 27000])
        self.assertEqual(df['ok'].tolist(), [True, False])
        self.assertEqual(str(df['at'].iloc[0]), '2024-01-02 03:04:05+00:00')
        self.assertEqual(df['tags'].tolist(), ['["a"]', '[]'])
        self.assertEqual(df['meta'].iloc[0], '{"n": 1}')
        self.assertTrue(pd.isna(df['meta'].iloc[1]))  # NaN in pandas 3's text columns, None in pandas 2's

        token, submit, *polls = fake.requests
        self.assertEqual(token.data['grant_type'], 'urn:ietf:params:oauth:grant-type:jwt-bearer')
        header, claims, signature = token.data['assertion'].split('.')
        KEY.public_key().verify(unb64(signature), f'{header}.{claims}'.encode(), padding.PKCS1v15(), hashes.SHA256())
        self.assertEqual(json.loads(unb64(claims))['iss'], SERVICE_ACCOUNT['client_email'])
        self.assertEqual(submit.headers['Authorization'], 'Bearer ya29.token')
        self.assertEqual(submit.body['query'], 'SELECT * FROM `bigquery-public-data.samples.shakespeare` WHERE corpus = @corpus')
        self.assertEqual(submit.body['queryParameters'], [{'name': 'corpus', 'parameterType': {'type': 'STRING'},
                                                           'parameterValue': {'value': 'hamlet'}}])
        self.assertFalse(submit.body['useLegacySql'])
        self.assertEqual([p.params.get('pageToken') for p in polls], [None, 'p2'])
        self.assertEqual(polls[0].params['location'], 'US')

    def test_keeps_the_token_until_it_expires_and_signs_in_as_a_user_too(self):
        answers = {'https://oauth2.googleapis.com/token': self.token,
                   f'{BQ}/projects/': Response({'jobComplete': True, 'schema': {'fields': [{'name': 'n', 'type': 'INT64'}]},
                                                'rows': [row('1')]})}
        with FakeWeb(answers) as fake:
            bq_query('SELECT 1 AS n')
            bq_query('SELECT 1 AS n')
        self.assertEqual([r.path for r in fake.requests].count('https://oauth2.googleapis.com/token'), 1)
        with patch.dict(os.environ, {'BIGQUERY_CREDENTIALS': json.dumps(USER)}), FakeWeb(answers) as fake:
            self.assertEqual(bq_query('SELECT 1 AS n')['n'].tolist(), [1])
        self.assertEqual(fake.requests[0].data, {'grant_type': 'refresh_token', 'client_id': 'id', 'client_secret': 'shh',
                                                 'refresh_token': 'refresh-me'})
        self.assertEqual(fake.requests[1].path, f'{BQ}/projects/user-project/queries')

    def test_encodes_nested_records_and_arrays_once(self):
        schema = {'fields': [
            {'name': 'event_params', 'type': 'RECORD', 'mode': 'REPEATED',
             'fields': [{'name': 'key', 'type': 'STRING'}, {'name': 'n', 'type': 'INTEGER'}]},
            {'name': 'rec', 'type': 'RECORD', 'fields': [{'name': 'tags', 'type': 'STRING', 'mode': 'REPEATED'},
                                                         {'name': 'ts', 'type': 'TIMESTAMP'}]},
            {'name': 'items', 'type': 'RECORD', 'mode': 'REPEATED',
             'fields': [{'name': 'id', 'type': 'STRING'}, {'name': 'sizes', 'type': 'INTEGER', 'mode': 'REPEATED'}]},
            {'name': 'nums', 'type': 'INTEGER', 'mode': 'REPEATED'}]}
        cells = row([{'v': {'f': [{'v': 'page'}, {'v': '3'}]}}, {'v': {'f': [{'v': 'src'}, {'v': None}]}}],
                    {'f': [{'v': [{'v': 'a'}, {'v': 'b'}]}, {'v': '1700000000000000'}]},
                    [{'v': {'f': [{'v': 'x'}, {'v': [{'v': '1'}, {'v': '2'}]}]}}],
                    [{'v': '1'}, {'v': '2'}])
        df = bigquery.frame({'schema': schema}, [cells])
        self.assertEqual(json.loads(df['event_params'].iloc[0]), [{'key': 'page', 'n': 3}, {'key': 'src', 'n': None}])
        self.assertEqual(json.loads(df['rec'].iloc[0]), {'tags': ['a', 'b'], 'ts': '2023-11-14 22:13:20+00:00'})
        self.assertEqual(json.loads(df['items'].iloc[0]), [{'id': 'x', 'sizes': [1, 2]}])
        self.assertEqual(json.loads(df['nums'].iloc[0]), [1, 2])

    def test_lists_datasets_and_tables_and_reads_a_table(self):
        answers = {'https://oauth2.googleapis.com/token': self.token,
                   f'{BQ}/projects/my-project/datasets/sales/tables': Response({'tables': [
                       {'tableReference': {'tableId': 'orders'}, 'type': 'TABLE'},
                       {'tableReference': {'tableId': 'eu_orders'}, 'type': 'VIEW'}]}),
                   f'{BQ}/projects/my-project/datasets': Response({'datasets': [{'datasetReference': {'datasetId': 'sales'}}]}),
                   f'{BQ}/projects/my-project/queries': Response({'jobComplete': True, 'schema': {'fields': []}, 'rows': []})}
        with FakeWeb(answers) as fake:
            self.assertEqual(bq_list_tables().to_dict('records'), [{'schema': 'my-project', 'name': 'sales', 'type': 'dataset'}])
            self.assertEqual(bq_list_tables(schema='sales')['type'].tolist(), ['view', 'table'])
            bq_read_table('orders', schema='sales', columns=['order id'], where='region = :r', params={'r': 'EU'}, limit=5)
        self.assertEqual(fake.requests[-1].body['query'], 'SELECT `order id` FROM sales.orders WHERE region = @r\nLIMIT 5')
        with self.assertRaisesRegex(ValueError, 'Give the dataset'):
            bq_read_table('orders')

    def test_refuses_writes_unless_allowed_and_counts_changed_rows(self):
        with self.assertRaisesRegex(PermissionError, 'starts with DELETE'):
            bq_query('DELETE FROM sales.orders WHERE TRUE')
        answers = {'https://oauth2.googleapis.com/token': self.token,
                   f'{BQ}/projects/my-project/queries': Response({'jobComplete': True, 'numDmlAffectedRows': '3'})}
        with FakeWeb(answers) as fake:
            self.assertEqual(bq_call_procedure('sales.refresh', {'month': '2024-01'}).to_dict('list'), {'rows_changed': [3]})
        self.assertEqual(fake.requests[-1].body['query'], 'CALL sales.refresh(@month)')

    def test_a_write_posted_again_after_a_gateway_error_keeps_its_request_id(self):
        answers = iter([Response({'error': {'message': 'Bad Gateway'}}, 502),
                        Response({'jobComplete': True, 'numDmlAffectedRows': '3'}),
                        Response({'jobComplete': True, 'numDmlAffectedRows': '3'})])
        with FakeWeb({'https://oauth2.googleapis.com/token': self.token,
                      f'{BQ}/projects/my-project/queries': lambda r: next(answers)}) as fake:
            self.assertEqual(bq_call_procedure('sales.refresh').to_dict('list'), {'rows_changed': [3]})
            bq_call_procedure('sales.refresh')
        first, again, other = [r.body['requestId'] for r in fake.requests if r.method == 'POST' and 'query' in (r.body or {})]
        self.assertEqual(first, again)  # BigQuery runs it once
        self.assertNotEqual(first, other)

    def test_names_the_secret_it_needs_and_keeps_the_key_out_of_errors(self):
        with patch.dict(os.environ, {'BIGQUERY_CREDENTIALS': ''}), self.assertRaisesRegex(ConnectionError, 'BIGQUERY_CREDENTIALS'):
            bq_query('SELECT 1')
        with patch.dict(os.environ, {'BIGQUERY_CREDENTIALS': '{"type": "external_account"}'}), self.assertRaisesRegex(ValueError, 'external_account'):
            bq_query('SELECT 1')
        failure = Response({'error': 'invalid_grant', 'error_description': 'Token refresh-me has been expired or revoked.'}, 400)
        with patch.dict(os.environ, {'BIGQUERY_CREDENTIALS': json.dumps(USER)}), \
                FakeWeb({'https://oauth2.googleapis.com/token': failure}), self.assertRaises(Exception) as caught:
            bq_query('SELECT 1')
        self.assertEqual(str(caught.exception), 'BigQuery returned HTTP 400 for an access token: Token *** has been expired or revoked.')

    def test_refuses_a_query_that_returns_too_many_rows(self):
        answers = {'https://oauth2.googleapis.com/token': self.token,
                   f'{BQ}/projects/my-project/queries/': Response({'jobComplete': True, 'rows': [row('1')] * 3, 'pageToken': 'more'}),
                   f'{BQ}/projects/my-project/queries': Response({'jobComplete': True, 'schema': {'fields': [{'name': 'n'}]},
                                                                  'rows': [row('1')] * 3, 'pageToken': 'p',
                                                                  'jobReference': {'jobId': 'j'}})}
        with FakeWeb(answers), patch.object(bigquery, 'MAX_ROWS', 5), self.assertRaisesRegex(ValueError, 'more than 5 rows: add a LIMIT'):
            bq_query('SELECT n FROM t')


SF = 'https://myorg-myaccount.snowflakecomputing.com/api/v2/statements'
ROW_TYPE = [{'name': 'O_ORDERKEY', 'type': 'fixed', 'scale': 0}, {'name': 'O_TOTALPRICE', 'type': 'fixed', 'scale': 2},
            {'name': 'O_ORDERDATE', 'type': 'date'}, {'name': 'SHIPPED', 'type': 'boolean'},
            {'name': 'AT', 'type': 'timestamp_ltz'}, {'name': 'NOTE', 'type': 'text'}, {'name': 'RATE', 'type': 'real'}]


class TestSnowflake(unittest.TestCase):

    def setUp(self):
        patcher = patch.dict(os.environ, {'SNOWFLAKE_TOKEN': 'pat-secret'})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_waits_for_the_statement_and_reads_every_partition(self):
        polls = iter([Response({'statementHandle': 'h1', 'message': 'Asynchronous execution in progress.'}, 202),
                      Response({'statementHandle': 'h1', 'resultSetMetaData': {'rowType': ROW_TYPE, 'partitionInfo': [{}, {}]},
                                'data': [['1', '172799.49', '19723', 'true', '1704164645.123000000 1440', 'first', '1.5']]})])
        answers = {
            f'{SF}/h1?partition=1': Response({'data': [['2', '38426.09', '19724', 'false', None, None, None]]}),
            f'{SF}/h1': lambda r: next(polls),
            SF: Response({'statementHandle': 'h1', 'message': 'Asynchronous execution in progress.'}, 202),
        }
        with FakeWeb(answers) as fake:
            df = sf_query('SELECT * FROM ORDERS WHERE O_ORDERSTATUS = :status AND NOTE <> \'a:b\'', account='myorg-myaccount',
                          params={'status': 'F'}, warehouse='WH', database='SNOWFLAKE_SAMPLE_DATA')
        self.assertEqual(df['O_ORDERKEY'].tolist(), [1, 2])
        self.assertEqual(df['O_TOTALPRICE'].tolist(), [172799.49, 38426.09])
        self.assertEqual([str(d) for d in df['O_ORDERDATE']], ['2024-01-01', '2024-01-02'])
        self.assertEqual(df['SHIPPED'].tolist(), [True, False])
        self.assertEqual(str(df['AT'].iloc[0]), '2024-01-02 03:04:05.123000+00:00')
        self.assertEqual(df['NOTE'].iloc[0], 'first')
        self.assertTrue(pd.isna(df['NOTE'].iloc[1]))  # NaN in pandas 3's text columns, None in pandas 2's
        submit = fake.requests[0]
        self.assertEqual(submit.headers['Authorization'], 'Bearer pat-secret')
        self.assertEqual(submit.headers['X-Snowflake-Authorization-Token-Type'], 'PROGRAMMATIC_ACCESS_TOKEN')
        self.assertEqual(submit.body['statement'], "SELECT * FROM ORDERS WHERE O_ORDERSTATUS = ? AND NOTE <> 'a:b'")
        self.assertEqual(submit.body['bindings'], {'1': {'type': 'TEXT', 'value': 'F'}})
        self.assertEqual((submit.body['warehouse'], submit.body['database']), ('WH', 'SNOWFLAKE_SAMPLE_DATA'))
        self.assertNotIn('role', submit.body)
        self.assertEqual([r.method for r in fake.requests], ['POST', 'GET', 'GET', 'GET'])

    def test_lists_tables_and_reads_one(self):
        meta = {'rowType': [{'name': 'schema', 'type': 'text'}, {'name': 'name', 'type': 'text'}, {'name': 'type', 'type': 'text'}]}
        answers = {SF: lambda r: Response({'statementHandle': 'h', 'resultSetMetaData': meta,
                                           'data': [['TPCH_SF1', 'ORDERS', 'BASE TABLE'], ['TPCH_SF1', 'V', 'VIEW']]})}
        with FakeWeb(answers) as fake:
            self.assertEqual(sf_list_tables(account='https://myorg-myaccount.snowflakecomputing.com/', schema='snowflake_sample_data.tpch_sf1')
                             ['type'].tolist(), ['table', 'view'])
            sf_read_table('ORDERS', account='myorg-myaccount', schema='TPCH_SF1', columns=['O_ORDERKEY'], limit=10)
        listed, read = fake.requests
        self.assertIn('FROM snowflake_sample_data.information_schema.tables', listed.body['statement'])
        self.assertEqual(listed.body['bindings'], {'1': {'type': 'TEXT', 'value': 'TPCH_SF1'}})
        self.assertEqual(read.body['statement'], 'SELECT O_ORDERKEY FROM TPCH_SF1.ORDERS LIMIT 10')

    def test_sends_several_statements_only_when_writes_are_allowed(self):
        with self.assertRaisesRegex(PermissionError, 'more than one statement'):
            sf_query('SELECT 1; SELECT 2', account='a')
        answers = {SF: Response({'statementHandle': 'h', 'resultSetMetaData': {'rowType': []}, 'data': []})}
        with FakeWeb(answers) as fake:
            sf_query('DELETE FROM T; INSERT INTO T VALUES (1)', account='myorg-myaccount', allow_writes=True)
        self.assertEqual(fake.requests[0].body['parameters'], {'MULTI_STATEMENT_COUNT': '0'})

    def test_a_write_posted_again_after_a_gateway_error_keeps_its_request_id(self):
        answers = iter([Response({'message': 'Bad Gateway'}, 502),
                        Response({'statementHandle': 'h', 'resultSetMetaData': {'rowType': []}, 'data': []}),
                        Response({'statementHandle': 'i', 'resultSetMetaData': {'rowType': []}, 'data': []})])
        with FakeWeb({SF: lambda r: next(answers)}) as fake:
            sf_query('INSERT INTO T VALUES (1)', account='myorg-myaccount', allow_writes=True)
            sf_query('INSERT INTO T VALUES (1)', account='myorg-myaccount', allow_writes=True)
        first, again, other = [r.params for r in fake.requests]
        self.assertEqual(again['requestId'], first['requestId'])  # with retry=true, Snowflake doesn't run it again
        self.assertEqual((first.get('retry'), again.get('retry'), other.get('retry')), (None, 'true', None))
        self.assertNotEqual(other['requestId'], first['requestId'])

    def test_names_the_secret_and_the_account_it_needs_and_keeps_the_token_out_of_errors(self):
        with patch.dict(os.environ, {'SNOWFLAKE_TOKEN': ''}), self.assertRaisesRegex(ConnectionError, 'SNOWFLAKE_TOKEN'):
            sf_query('SELECT 1', account='a')
        with self.assertRaisesRegex(ValueError, "account's identifier"):
            sf_query('SELECT 1', account='bad account!')
        with FakeWeb({SF: Response({'message': 'Invalid token pat-secret'}, 401)}), self.assertRaises(Exception) as caught:
            sf_query('SELECT 1', account='myorg-myaccount')
        self.assertIn('HTTP 401', str(caught.exception))
        self.assertNotIn('pat-secret', str(caught.exception))
        self.assertEqual(snowflake.base_url('xy12345.eu-central-1'), 'https://xy12345.eu-central-1.snowflakecomputing.com')


if __name__ == '__main__':
    unittest.main()
