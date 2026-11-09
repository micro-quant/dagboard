import contextlib
import datetime
import io
import json
import math
import os
import unittest
import warnings
import zipfile

from unittest.mock import patch

import numpy as np
import pandas as pd
import requests

import examples.feeds.bls.series_ids as series_ids
import examples.feeds.yfinance.client as yfclient
from examples.feeds.bls.bls_ts import handle as bls_ts
from examples.feeds.bls.bls_ts_from_name import handle as bls_ts_from_name
from examples.feeds.fama_and_french.fandf_df import clean_up_content
from examples.feeds.fama_and_french.fandf_df import handle as fandf_df
from examples.feeds.yfinance.close_ts import handle as close_ts
from examples.feeds.yfinance.get_industries_from_sector import handle as get_industries_from_sector
from examples.feeds.yfinance.get_industry_overview import handle as get_industry_overview
from examples.feeds.yfinance.get_sector_overview import handle as get_sector_overview
from examples.feeds.yfinance.get_top_companies_from_industry import handle as get_top_companies_from_industry
from examples.feeds.yfinance.hloc_hourly_ts import handle as hloc_hourly_ts
from examples.feeds.yfinance.hloc_ts import handle as hloc_ts
from examples.feeds.yfinance.info import handle as info
from examples.feeds.yfinance.multi_hloc_ts import handle as multi_hloc_ts

FEEDS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'feeds')
PRICE_FIELDS = ['open', 'high', 'low', 'close', 'Volume']


class Response:
    '''A minimal requests.Response.'''

    def __init__(self, text='', status_code=200, content=None, reason='OK'):
        self.text = text
        self.status_code = status_code
        self.content = text.encode() if content is None else content
        self.reason = reason


def assert_encodable(test, obj):
    '''Checks the shapes faasd-worker's encoder accepts; the tests can't import the worker.

    - values are numbers or bools, or text with no NaN: the encoder can't type a mixed column;
    - index levels have no NaN;
    - a DataFrame's row MultiIndex holds every combination of its levels once, because the
      worker decodes it as the product of the levels.
    '''
    for level in range(obj.index.nlevels):
        test.assertFalse(obj.index.get_level_values(level).isna().any(), f'NaN in index level {level}')
    if isinstance(obj, pd.Series):
        test.assertNotEqual(obj.dtype, object, 'a series of objects')
        return
    if isinstance(obj.index, pd.MultiIndex):
        test.assertTrue(obj.index.is_unique)
        test.assertEqual(len(obj.index), math.prod(len(level.unique()) for level in obj.index.levels),
                         'the row MultiIndex is not the full product of its levels')
    for col in obj.columns:
        if obj[col].dtype == object:
            test.assertTrue(all(isinstance(v, str) for v in obj[col]), f'column {col} mixes text with other values')


def ids_of(ts):
    return set(ts.index.get_level_values('id'))


# ---------------------------------------------------------------- BLS

def bls_payload(series, status='REQUEST_SUCCEEDED', message=()):
    return json.dumps({'status': status, 'message': list(message), 'Results': {'series': series}})


def record(year, period, value):
    return {'year': str(year), 'period': period, 'value': value, 'footnotes': [{}]}


@patch.dict(os.environ, {'BLS_API_KEY': ''})
class TestBlsTs(unittest.TestCase):
    start, end = datetime.date(2024, 1, 1), datetime.date(2024, 12, 31)

    def test_a_gap_gives_nan_in_a_float_series(self):
        payload = bls_payload([
            {'seriesID': 'A', 'data': [record(2024, 'M02', '2.0'), record(2024, 'M01', '1.0')]},
            {'seriesID': 'B', 'data': [record(2024, 'M01', '3.0')]},   # B has no February
        ])
        with patch('requests.post', return_value=Response(payload)) as post:
            ts = bls_ts(['A', 'B'], self.start, self.end)
        self.assertIn('timeout', post.call_args.kwargs)
        self.assertEqual(ts.dtype, np.float64)
        self.assertEqual(ts.index.names, ['timestamp', 'id'])
        self.assertEqual(ts.xs('A', level='id').tolist(), [1.0, 2.0])
        b = ts.xs('B', level='id')
        self.assertEqual(b.iloc[0], 3.0)
        self.assertTrue(math.isnan(b.iloc[1]))
        assert_encodable(self, ts)

    def test_a_dash_value_is_missing(self):
        payload = bls_payload([{'seriesID': 'A', 'data': [record(2024, 'M10', '-'), record(2024, 'M09', '5.5')]}])
        with patch('requests.post', return_value=Response(payload)):
            ts = bls_ts(['A'], self.start, self.end)
        self.assertEqual(ts.iloc[0], 5.5)
        self.assertTrue(math.isnan(ts.iloc[1]))
        assert_encodable(self, ts)

    def test_quarters_half_years_and_years_start_on_their_first_month(self):
        payload = bls_payload([
            {'seriesID': 'Q', 'data': [record(2024, p, str(i)) for i, p in enumerate(['Q01', 'Q02', 'Q03', 'Q04', 'Q05'])]},
            {'seriesID': 'S', 'data': [record(2024, 'S01', '1'), record(2024, 'S02', '2'), record(2024, 'S03', '3')]},
            {'seriesID': 'Y', 'data': [record(2023, 'A01', '7')]},
            {'seriesID': 'M', 'data': [record(2024, 'M12', '1'), record(2024, 'M13', '9')]},
        ])
        with patch('requests.post', return_value=Response(payload)):
            ts = bls_ts(['Q', 'S', 'Y', 'M'], datetime.date(2023, 1, 1), self.end)
        months = lambda id: [t.month for t in ts.xs(id, level='id').dropna().index]
        self.assertEqual(months('Q'), [1, 4, 7, 10])   # Q05, the annual average, is left out
        self.assertEqual(ts.xs('Q', level='id').dropna().tolist(), [0.0, 1.0, 2.0, 3.0])
        self.assertEqual(months('S'), [1, 7])
        self.assertEqual(ts.xs('Y', level='id').dropna().index.tolist(), [pd.Timestamp(2023, 1, 1)])
        self.assertEqual(ts.xs('M', level='id').dropna().tolist(), [1.0])   # M13 left out

    def test_an_error_payload_raises_with_the_status_and_message(self):
        payload = json.dumps({'status': 'REQUEST_NOT_PROCESSED', 'Results': {},
                              'message': ["Daily threshold for the registration key 'test-key' has been reached."]})
        with patch.dict(os.environ, {'BLS_API_KEY': 'test-key'}), \
                patch('requests.post', return_value=Response(payload)):
            with self.assertRaises(RuntimeError) as ctx:
                bls_ts(['A'], self.start, self.end)
        self.assertIn('REQUEST_NOT_PROCESSED', str(ctx.exception))
        self.assertIn('Daily threshold', str(ctx.exception))
        self.assertNotIn('test-key', str(ctx.exception))   # the key is redacted

    def test_an_http_error_raises_with_the_status(self):
        with patch('requests.post', return_value=Response('<html>Service Unavailable</html>', 503)):
            with self.assertRaisesRegex(RuntimeError, 'HTTP 503'):
                bls_ts(['A'], self.start, self.end)

    def test_a_connection_error_keeps_its_cause(self):
        with patch('requests.post', side_effect=requests.ConnectionError('no route')):
            with self.assertRaises(RuntimeError) as ctx:
                bls_ts(['A'], self.start, self.end)
        self.assertIsInstance(ctx.exception.__cause__, requests.ConnectionError)

    def test_no_data_raises_with_the_bls_message(self):
        payload = bls_payload([{'seriesID': 'NOPE', 'data': []}], message=['Series does not exist for Series NOPE'])
        with patch('requests.post', return_value=Response(payload)):
            with self.assertRaisesRegex(LookupError, 'Series does not exist'):
                bls_ts(['NOPE'], self.start, self.end)


BLS_FILES = {
    'ce.seasonal': 'seasonal_code\tseasonal_text\nS\tSeasonally Adjusted\nU\tNot Seasonally Adjusted\n',
    'ce.industry': 'industry_code\tnaics_code\tindustry_name\n00000000\t-\tTotal nonfarm\n05000000\t-\tTotal private\n',
    'ce.datatype': 'data_type_code\tdata_type_text\n01\tALL EMPLOYEES, THOUSANDS\n03\tAVERAGE HOURLY EARNINGS OF ALL EMPLOYEES\n',
    # BLS pads the ids with spaces
    'ce.series': 'series_id                     \tseasonal\tseries_title\n'
                 'CES0000000001                 \tS\tAll employees, thousands, total nonfarm\n'
                 'CEU0500000003                 \tU\tAverage hourly earnings, total private\n',
    'jt.industry': 'industry_code\tindustry_text\n000000\tTotal nonfarm\n',
    'jt.state': 'state_code\tstate_text\n00\tTotal US\n',
    'jt.area': 'area_code\tarea_text\n00000\tTotal US\n',
    'jt.sizeclass': 'sizeclass_code\tsizeclass_text\n00\tAll size classes\n',
    'jt.dataelement': 'dataelement_code\tdataelement_text\nJO\tJob openings\nHI\tHires\n',
    'jt.ratelevel': 'ratelevel_code\tratelevel_text\nL\tLevel\nR\tRate\n',
    'jt.series': 'series_id\tseasonal\nJTS000000000000000JOL\tS\nJTU000000000000000HIR\tU\n',
}
CE_NAME = 'National Employment, Hours, and Earnings | Seasonally Adjusted | Total nonfarm | ALL EMPLOYEES, THOUSANDS'


def bls_get(files=BLS_FILES, failing=None):
    def get(url, headers=None, timeout=None):
        name = url.rsplit('/', 1)[1]
        if name == failing:
            return Response('<html>Access Denied</html>', 403, reason='Forbidden')
        return Response(files[name])
    return get


class TestBlsSeriesIds(unittest.TestCase):

    def setUp(self):
        for cache in (series_ids.series_id_part_dfs, series_ids.published_series_ids, series_ids.all_ids_and_names):
            patcher = patch.dict(cache, clear=True)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_lists_only_the_series_bls_publishes(self):
        out = io.StringIO()
        with patch('requests.get', side_effect=bls_get()) as get, contextlib.redirect_stdout(out):
            result = series_ids.handle('')
        self.assertEqual(result['ids'], ['CES0000000001', 'CEU0500000003', 'JTS000000000000000JOL', 'JTU000000000000000HIR'])
        self.assertEqual(result['names'][0], CE_NAME)
        self.assertEqual(result['names'][3], 'Job Openings and Labor Turnover Survey | Not Seasonally Adjusted | '
                                             'Total nonfarm | Total US | Total US | All size classes | Hires | Rate')
        self.assertEqual(out.getvalue(), '')
        for call in get.call_args_list:
            self.assertIn('timeout', call.kwargs)
            self.assertEqual(call.kwargs['headers'], {'User-Agent': 'microQuant examples (bls series lookup)'})

    def test_search_matches_names_and_ids_ignoring_case(self):
        with patch('requests.get', side_effect=bls_get()):
            self.assertEqual(series_ids.handle('HIRES')['ids'], ['JTU000000000000000HIR'])
            self.assertEqual(series_ids.handle('ces00')['ids'], ['CES0000000001'])
            self.assertEqual(series_ids.handle('nothing like this'), {'ids': [], 'names': []})

    def test_a_failed_download_names_the_file_and_status(self):
        with patch('requests.get', side_effect=bls_get(failing='jt.state')):
            with self.assertRaises(RuntimeError) as ctx:
                series_ids.handle('x')
        self.assertIn("'State'", str(ctx.exception))
        self.assertIn('403', str(ctx.exception))

    def test_from_name_downloads_only_the_survey_lookups(self):
        payload = bls_payload([{'seriesID': 'CES0000000001', 'data': [record(2024, 'M02', '157100'), record(2024, 'M01', '157000')]}])
        with patch('requests.get', side_effect=bls_get()) as get, \
                patch('requests.post', return_value=Response(payload)) as post:
            ts = bls_ts_from_name(CE_NAME, datetime.date(2024, 1, 1), datetime.date(2024, 12, 31))
        self.assertEqual(sorted(c.args[0].rsplit('/', 1)[1] for c in get.call_args_list),
                         ['ce.datatype', 'ce.industry', 'ce.seasonal'])
        self.assertEqual(json.loads(post.call_args.kwargs['data'])['seriesid'], ['CES0000000001'])
        self.assertEqual(ids_of(ts), {CE_NAME})
        self.assertEqual(ts.tolist(), [157000.0, 157100.0])
        assert_encodable(self, ts)

    def test_from_name_rejects_an_unknown_name_clearly(self):
        with patch('requests.get', side_effect=bls_get()):
            with self.assertRaisesRegex(ValueError, 'must start with'):
                bls_ts_from_name('Total nonfarm', datetime.date(2024, 1, 1), datetime.date(2024, 12, 31))
            with self.assertRaisesRegex(ValueError, "'Total farm' is not in 'Industry Codes'"):
                bls_ts_from_name(CE_NAME.replace('Total nonfarm', 'Total farm'),
                                 datetime.date(2024, 1, 1), datetime.date(2024, 12, 31))


# ---------------------------------------------------------------- Fama-French

FF_CSV = ('This file was created by CMPT_ME_BEME_RETS using the 202401 CRSP database.\r\n'
          'The 1-month TBill return is from Ibbotson and Associates, Inc.\r\n\r\n'
          ',Mkt-RF,SMB,HML,RF\r\n'
          '192607,   2.96,  -2.56,  -2.43,   0.22\r\n'
          '192608,   2.64,  -1.17,   3.82,   0.25\r\n\r\n'
          ' Annual Factors: January-December \r\n'
          ',Mkt-RF,SMB,HML,RF\r\n'
          '  1927,  29.47,  -2.46,  -3.75,   3.12\r\n\r\n'
          'Copyright 2024 Kenneth R. French\r\n\r\n')

# A one-factor file, such as F-F_Momentum_Factor_CSV.zip: one comma a line, and a description
# with several commas
MOM_CSV = ('This file was created by CMPT_ME_PRIOR_RETS using the 202401 CRSP database.\r\n'
           'It contains a momentum factor, constructed from six value-weight portfolios formed using independent sorts '
           'on size and prior return of NYSE, AMEX, and NASDAQ stocks.\r\n'
           'Missing data are indicated by -99.99 or -999.\r\n\r\n'
           ',Mom   \r\n'
           '192701,   0.56\r\n'
           '192702,  -1.50\r\n\r\n'
           'Annual Factors:\r\n\r\n'
           ',Mom   \r\n'
           '  1928,  25.53\r\n\r\n'
           'Copyright 2024 Kenneth R. French\r\n\r\n')


def ff_zip(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        for name, content in files.items():
            z.writestr(name, content)
    return buf.getvalue()


class TestFamaFrench(unittest.TestCase):
    url = 'https://example.com/F-F_Research_Data_Factors_CSV.zip'

    def test_the_worker_lists_it(self):
        # faasd-worker only imports bricks from folders with an __init__.py
        self.assertTrue(os.path.isfile(os.path.join(FEEDS_DIR, 'fama_and_french', '__init__.py')))

    def test_reads_every_table_into_an_encodable_frame(self):
        content = ff_zip({'F-F_Research_Data_Factors.CSV': FF_CSV})
        with patch('requests.get', return_value=Response(content=content)) as get:
            df = fandf_df(self.url)
        self.assertIn('timeout', get.call_args.kwargs)
        self.assertEqual(list(df.columns), ['file', 'table', 'period', 'Mkt-RF', 'SMB', 'HML', 'RF'])
        self.assertEqual(df['period'].tolist(), ['192607', '192608', '1927'])
        self.assertEqual(df['table'].tolist()[2], 'Annual Factors: January-December')
        self.assertEqual(df['Mkt-RF'].tolist(), [2.96, 2.64, 29.47])
        self.assertEqual(set(df['file']), {'F-F_Research_Data_Factors.CSV'})
        assert_encodable(self, df)

    def test_reads_a_one_factor_file_and_keeps_its_description_out(self):
        content = ff_zip({'F-F_Momentum_Factor.CSV': MOM_CSV})
        with patch('requests.get', return_value=Response(content=content)):
            df = fandf_df(self.url)
        self.assertEqual(list(df.columns), ['file', 'table', 'period', 'Mom'])
        self.assertEqual(df['period'].tolist(), ['192701', '192702', '1928'])
        self.assertEqual(df['Mom'].tolist(), [0.56, -1.50, 25.53])
        self.assertEqual(df['table'].tolist(), ['Missing data are indicated by -99.99 or -999.'] * 2 + ['Annual Factors:'])
        assert_encodable(self, df)

    def test_reads_a_two_column_table_and_one_without_a_header(self):
        df = clean_up_content(',Mkt-RF,RF\r\n192607,   2.96,   0.22\r\n\r\n')
        self.assertEqual(list(df.columns), ['table', 'period', 'Mkt-RF', 'RF'])
        self.assertEqual(df[['Mkt-RF', 'RF']].values.tolist(), [[2.96, 0.22]])
        df = clean_up_content('Breakpoints\r\n192607,   2.96,   0.22\r\n192608,   2.64,   0.25\r\n\r\n')
        self.assertEqual(list(df.columns), ['table', 'period', '1', '2'])
        self.assertEqual(df['period'].tolist(), ['192607', '192608'])
        with self.assertRaisesRegex(ValueError, 'no table'):
            clean_up_content('Prose, with commas, and more commas, here.\r\n\r\n')

    def test_reads_the_missing_data_markers_as_nan(self):
        # An industry file: Soda has no firms before 1963, and the files write -99.99 or -999 for that
        df = clean_up_content('Missing data are indicated by -99.99 or -999.\r\n\r\n'
                              '  Average Value Weighted Returns -- Monthly\r\n'
                              ',Agric,Soda\r\n'
                              '192607,   2.37, -99.99\r\n'
                              '192608,   2.23, -99.99\r\n'
                              '196301,  -0.50,   3.40\r\n\r\n'
                              '  Number of Firms in Portfolios\r\n'
                              ',Agric,Soda\r\n'
                              '192607,      5,   -999\r\n'
                              '196301,      7,      3\r\n\r\n')
        self.assertEqual(df['period'].tolist(), ['192607', '192608', '196301', '192607', '196301'])
        self.assertEqual(df['Agric'].tolist(), [2.37, 2.23, -0.5, 5.0, 7.0])
        soda = df['Soda'].tolist()
        self.assertTrue(np.isnan(soda[0]) and np.isnan(soda[1]) and np.isnan(soda[3]))
        self.assertEqual([soda[2], soda[4]], [3.4, 3.0])
        self.assertAlmostEqual(df['Soda'].iloc[:3].mean(), 3.4)

    def test_an_http_error_raises_with_the_status(self):
        with patch('requests.get', return_value=Response('not here', 404, reason='Not Found')):
            with self.assertRaisesRegex(RuntimeError, 'HTTP 404'):
                fandf_df(self.url)

    def test_a_file_that_is_not_a_zip_raises(self):
        with patch('requests.get', return_value=Response('<html></html>')):
            with self.assertRaisesRegex(ValueError, 'not a ZIP'):
                fandf_df(self.url)
        with patch('requests.get', return_value=Response(content=ff_zip({'readme.txt': 'hi'}))):
            with self.assertRaisesRegex(ValueError, 'no CSV'):
                fandf_df(self.url)


# ---------------------------------------------------------------- yfinance

def yf_history(n=5, hourly=False, offset=0.0, tz='America/New_York', start='2024-03-11'):
    '''A frame shaped like yfinance's Ticker.history(auto_adjust=False).

    Daily bars are at midnight in the exchange's time zone `tz`, as yfinance 1.7.0 stamps them.
    '''
    if hourly:
        index = pd.date_range(f'{start} 09:30', periods=n, freq='h', tz=tz, name='Datetime')
    else:
        index = pd.DatetimeIndex(pd.bdate_range(start, periods=n).date, name='Date').tz_localize(tz)
    base = 100 + offset + np.arange(n, dtype=float)
    return pd.DataFrame({'Open': base, 'High': base + 1, 'Low': base - 1, 'Close': base + 0.5, 'Adj Close': base + 0.4,
                         'Volume': np.arange(n) * 1000 + 5, 'Dividends': 0.0, 'Stock Splits': 0.0}, index=index)


def yf_multi_history(tickers, ragged=None, start='2024-03-11'):
    '''A frame shaped like yfinance's Tickers.history: (Price, Ticker) columns; `ragged` misses two days.

    Daily bars have no time zone: yf.download drops it for daily intervals (yfinance 1.7.0).
    '''
    frames = {t.upper(): yf_history(offset=10 * i, start=start).tz_localize(None) for i, t in enumerate(tickers)}
    if ragged:
        frames[ragged.upper()] = frames[ragged.upper()].iloc[2:]
    df = pd.concat(frames, axis=1).swaplevel(0, 1, axis=1).sort_index(axis=1)
    df.columns.names = ['Price', 'Ticker']
    return df


class TestYfinancePrices(unittest.TestCase):
    start, end = datetime.date(2024, 3, 11), datetime.date(2024, 3, 15)

    def setUp(self):
        patcher = patch.object(yfclient, '_client', None)  # a fresh cache for each test
        patcher.start()
        self.addCleanup(patcher.stop)
        self.warnings = warnings.catch_warnings()
        self.warnings.__enter__()
        warnings.simplefilter('error', FutureWarning)  # e.g. DataFrame.stack's
        self.addCleanup(self.warnings.__exit__, None, None, None)

    @patch('yfinance.Ticker')
    def test_hloc_ts_returns_ohlc_and_volume(self, Ticker):
        Ticker.return_value.history.return_value = yf_history()
        ts = hloc_ts('AAPL', self.start, self.end)
        self.assertEqual(ids_of(ts), {f'AAPL.{f}' for f in PRICE_FIELDS})
        self.assertEqual(ts.xs('AAPL.close', level='id').tolist(), [100.5, 101.5, 102.5, 103.5, 104.5])
        self.assertEqual(ts.xs('AAPL.Volume', level='id').tolist(), [5.0, 1005.0, 2005.0, 3005.0, 4005.0])
        self.assertIn('timeout', Ticker.return_value.history.call_args.kwargs)
        assert_encodable(self, ts)

    @patch('yfinance.Ticker')
    def test_hloc_hourly_ts_returns_ohlc_not_just_close(self, Ticker):
        Ticker.return_value.history.return_value = yf_history(hourly=True)
        ts = hloc_hourly_ts('AAPL', self.start, self.start)
        self.assertEqual(Ticker.return_value.history.call_args.kwargs['interval'], '1h')
        self.assertEqual(ids_of(ts), {f'AAPL.{f}' for f in PRICE_FIELDS})
        self.assertEqual(ts.xs('AAPL.open', level='id').tolist(), [100.0, 101.0, 102.0, 103.0, 104.0])
        assert_encodable(self, ts)

    @patch('yfinance.Tickers')
    def test_multi_hloc_ts_per_ticker_with_a_ragged_ticker(self, Tickers):
        tickers = ['AAPL', 'MSFT', 'VOD.L']
        Tickers.return_value.history.return_value = yf_multi_history(tickers, ragged='VOD.L')
        ts = multi_hloc_ts(tickers, self.start, self.end)
        self.assertEqual(ids_of(ts), {f'{t}.{f}' for t in tickers for f in PRICE_FIELDS})
        self.assertEqual(ts.xs('AAPL.close', level='id').tolist(), [100.5, 101.5, 102.5, 103.5, 104.5])
        self.assertEqual(ts.xs('MSFT.close', level='id').tolist(), [110.5, 111.5, 112.5, 113.5, 114.5])
        self.assertEqual(ts.xs('VOD.L.close', level='id').tolist(), [122.5, 123.5, 124.5])
        assert_encodable(self, ts)

    @patch('yfinance.Tickers')
    def test_close_ts_keeps_the_tickers_as_given(self, Tickers):
        Tickers.return_value.history.return_value = yf_multi_history(['AAPL', 'msft'], ragged='msft')
        ts = close_ts(['AAPL', 'msft'], self.start, self.end)
        self.assertEqual(ts.index.names, ['timestamp', 'id'])
        self.assertEqual(ids_of(ts), {'AAPL', 'msft'})
        self.assertEqual(ts.xs('msft', level='id').tolist(), [112.5, 113.5, 114.5])
        assert_encodable(self, ts)

    @patch('yfinance.Ticker')
    def test_one_ticker_daily_bars_are_at_midnight_utc_of_the_trading_date(self, Ticker):
        days = [pd.Timestamp(d, tz='UTC') for d in ('2024-07-01', '2024-07-02', '2024-07-03')]
        for ticker, tz in [('VOD.L', 'Europe/London'), ('7203.T', 'Asia/Tokyo'), ('AAPL', 'America/New_York')]:
            with self.subTest(ticker=ticker):
                Ticker.return_value.history.return_value = yf_history(n=3, tz=tz, start='2024-07-01')
                ts = close_ts([ticker], datetime.date(2024, 7, 1), datetime.date(2024, 7, 3))
                self.assertEqual(ts.index.get_level_values('timestamp').tolist(), days)
                assert_encodable(self, ts)

    def test_daily_bars_on_a_midnight_dst_change_keep_their_date(self):
        # Midnight doesn't exist in Santiago on 8 Sep 2024, so yfinance shifts it forward to 01:00
        index = pd.DatetimeIndex(['2024-09-06', '2024-09-09']).tz_localize('America/Santiago')
        index = index.append(pd.DatetimeIndex([pd.Timestamp('2024-09-08 01:00', tz='America/Santiago')]))
        self.assertEqual(yfclient._utc_timestamps(index, '1d').tolist(),
                         [pd.Timestamp(d, tz='UTC') for d in ('2024-09-06', '2024-09-09', '2024-09-08')])

    @patch('yfinance.Tickers')
    @patch('yfinance.Ticker')
    def test_a_ticker_alone_and_in_a_list_share_timestamps(self, Ticker, Tickers):
        Ticker.return_value.history.return_value = yf_history(start='2024-07-01')
        Tickers.return_value.history.return_value = yf_multi_history(['AAPL', 'MSFT'], start='2024-07-01')
        end = datetime.date(2024, 7, 5)
        alone = close_ts(['AAPL'], datetime.date(2024, 7, 1), end)
        listed = close_ts(['AAPL', 'MSFT'], datetime.date(2024, 7, 1), end)
        self.assertEqual(alone.index.get_level_values('timestamp').tolist(),
                         list(pd.date_range('2024-07-01', '2024-07-05', tz='UTC')))
        pd.testing.assert_series_equal(alone, listed.xs('AAPL', level='id', drop_level=False))

    @patch('yfinance.Ticker')
    def test_hourly_bars_keep_their_instant_in_utc(self, Ticker):
        Ticker.return_value.history.return_value = yf_history(n=2, hourly=True)
        ts = hloc_hourly_ts('AAPL', self.start, self.start)
        self.assertEqual(sorted(set(ts.index.get_level_values('timestamp'))),
                         [pd.Timestamp('2024-03-11 13:30', tz='UTC'), pd.Timestamp('2024-03-11 14:30', tz='UTC')])

    @patch('yfinance.Ticker')
    def test_no_prices_raises_and_is_not_cached(self, Ticker):
        Ticker.return_value.history.side_effect = Exception('$NOPE: possibly delisted; no price data found')
        for _ in range(2):
            with self.assertRaisesRegex(LookupError, 'NOPE.*possibly delisted'):
                close_ts(['NOPE'], self.start, self.end)
        self.assertEqual(Ticker.return_value.history.call_count, 2)
        Ticker.return_value.history.side_effect = None
        Ticker.return_value.history.return_value = yf_history()
        self.assertEqual(len(close_ts(['NOPE'], self.start, self.end)), 5)

    @patch('yfinance.Tickers')
    def test_no_prices_for_any_ticker_raises_and_is_not_cached(self, Tickers):
        columns = pd.MultiIndex.from_product([['Adj Close', 'Close', 'High', 'Low', 'Open', 'Volume'], ['A', 'B']],
                                             names=['Price', 'Ticker'])
        Tickers.return_value.history.return_value = pd.DataFrame(columns=columns, index=pd.DatetimeIndex([], name='Date'), dtype=float)
        for _ in range(2):
            with self.assertRaisesRegex(LookupError, 'no 1d prices for A, B'):
                multi_hloc_ts(['A', 'B'], self.start, self.end)
        self.assertEqual(Tickers.return_value.history.call_count, 2)


YF_INFO = {
    'AAPL': {'symbol': 'AAPL', 'shortName': 'Apple Inc.', 'sector': 'Technology', 'industry': 'Consumer Electronics',
             'marketCap': 3.4e12, 'trailingPE': 33.1, 'companyOfficers': [{'name': 'x'}]},
    'MSFT': {'symbol': 'MSFT', 'shortName': 'Microsoft', 'sector': 'Technology', 'industry': 'Software - Infrastructure',
             'marketCap': 3.1e12, 'trailingPE': 35.0},
    'SPY': {'symbol': 'SPY', 'shortName': 'SPDR S&P 500', 'marketCap': None, 'trailingPE': 26.0, 'fundFamily': 'State Street'},
    '^IXIC': {'symbol': '^IXIC', 'shortName': 'NASDAQ Composite', 'regularMarketPrice': 16300.5},
}


class FakeTicker:
    def __init__(self, ticker):
        self.info = dict(YF_INFO[ticker])


class TestYfinanceInfo(unittest.TestCase):

    def test_etfs_and_indices_have_an_empty_sector_and_industry(self):
        with patch('yfinance.Ticker', FakeTicker):
            df = info(['AAPL', 'SPY', '^IXIC'])
        assert_encodable(self, df)
        self.assertEqual(df.index.names, ['sector', 'industry', 'symbol'])
        self.assertEqual(df.loc[('Technology', 'Consumer Electronics', 'AAPL'), 'shortName'], 'Apple Inc.')
        self.assertEqual(df.loc[('', '', 'SPY'), 'fundFamily'], 'State Street')
        self.assertEqual(df.loc[('', '', '^IXIC'), 'regularMarketPrice'], 16300.5)
        self.assertEqual(df.loc[('', '', 'AAPL'), 'shortName'], '')      # a combination that doesn't exist
        self.assertNotIn('companyOfficers', df.columns)                   # only text and numbers

    def test_an_index_alone(self):
        with patch('yfinance.Ticker', FakeTicker):
            df = info(['^IXIC'])
        assert_encodable(self, df)
        self.assertEqual(df.index.tolist(), [('', '', '^IXIC')])

    def test_each_ticker_keeps_its_values(self):
        with patch('yfinance.Ticker', FakeTicker):
            df = info(['AAPL', 'MSFT'])
        assert_encodable(self, df)
        self.assertEqual(df.loc[('Technology', 'Software - Infrastructure', 'MSFT'), 'trailingPE'], 35.0)
        self.assertEqual(df.loc[('Technology', 'Consumer Electronics', 'AAPL'), 'trailingPE'], 33.1)
        self.assertTrue(math.isnan(df.loc[('Technology', 'Consumer Electronics', 'MSFT'), 'trailingPE']))


class FakeDomain:
    '''yfinance's Sector and Industry; the key 'bogus' gets None, as yfinance gives for unknown keys.'''

    def __init__(self, key):
        self.key = key

    def _or_none(self, value):
        return None if self.key == 'bogus' else value

    @property
    def overview(self):
        return self._or_none({'companies_count': 815, 'market_cap': 1.9e13, 'description': 'Technology...', 'market_weight': 0.3})

    @property
    def industries(self):
        return self._or_none(pd.DataFrame({'key': ['semiconductors', 'software-infrastructure'],
                                           'name': ['Semiconductors', 'Software - Infrastructure'],
                                           'market weight': [0.31, 0.29]}).set_index('key'))

    @property
    def top_companies(self):
        return self._or_none(pd.DataFrame({'symbol': ['NVDA', 'AVGO'], 'name': ['NVIDIA', 'Broadcom'],
                                           'rating': [None, 'Buy'], 'market weight': [0.6, 0.2]}).set_index('symbol'))


@patch('yfinance.Sector', FakeDomain)
@patch('yfinance.Industry', FakeDomain)
class TestYfinanceSectors(unittest.TestCase):
    bricks = [get_sector_overview, get_industry_overview, get_industries_from_sector, get_top_companies_from_industry]

    def test_results_are_encodable(self):
        for brick in self.bricks:
            df = brick('technology')
            assert_encodable(self, df)
        df = get_top_companies_from_industry('semiconductors')
        self.assertEqual(df['rating'].tolist(), ['', 'Buy'])
        self.assertEqual(get_sector_overview('technology').loc['technology', 'companies_count'], 815)

    def test_none_from_yfinance_raises_a_clear_error(self):
        for brick in self.bricks:
            out = io.StringIO()
            with contextlib.redirect_stdout(out), self.assertRaisesRegex(LookupError, "'bogus'"):
                brick('bogus')
            self.assertEqual(out.getvalue(), '')


if __name__ == '__main__':
    unittest.main()
