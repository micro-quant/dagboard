import contextlib
import gzip
import inspect
import io
import os
import tempfile
import typing
import unittest
from unittest.mock import patch

import numpy as np
import pandas as pd
import requests

from examples.utils.df.complete_multiindex import complete_multiindex
from examples.utils.df.convert_to_ts import handle as convert_to_ts
from examples.utils.df.fill_na_with_defaults import fill_na_with_defaults
from examples.utils.df.filter_cols import handle as filter_cols
from examples.utils.df.inner_merge import handle as inner_merge
from examples.utils.df.read_csv import handle as read_csv
from examples.utils.df.replace_col_values import handle as replace_col_values
from examples.utils.df.replace_values import handle as replace_values
from examples.utils.timeseries.change import handle as change
from examples.utils.timeseries.month_by_year import handle as month_by_year
from examples.utils.timeseries.remove_na import handle as remove_na
from examples.math import power, sqrt, square, sum as math_sum
from examples.graph import minimum_spanning_tree, weight_matrix_to_arcs
from examples.graph.vol_surface import gaussian_mixture_surface, ripple_surface, sinc, wave_interaction_surface


def worker_timeseries(values, timestamps):
    """A timeseries shaped the way faasd-worker delivers it: a (timestamp, id, field)
    MultiIndex whose timestamp level is a UTC DatetimeIndex in nanoseconds,
    padded with NaN to the full product of its levels.

    values maps (id, field) to a list with one value per timestamp, None where missing."""
    stamps = pd.DatetimeIndex([pd.Timestamp(t, tz='UTC') for t in timestamps]).as_unit('ns')
    ids = sorted({key[0] for key in values})
    fields = sorted({key[1] for key in values})
    index = pd.MultiIndex.from_product([stamps, ids, fields], names=['timestamp', 'id', 'field'])
    data = [
        np.nan if values.get((i, f)) is None or values[(i, f)][n] is None else values[(i, f)][n]
        for n in range(len(stamps)) for i in ids for f in fields
    ]
    return pd.Series(data, index=index, dtype=float)


def positions_frame():
    """Positions indexed like pms.get_positions: (fund, manager, strategy, substrategy, symbol)."""
    index = pd.MultiIndex.from_product(
        [['AlphaFund', 'BetaFund'], ['Smith', 'Johnson'], ['Equities'], ['Momentum', 'Value'], ['AAPL', 'MSFT']],
        names=['fund', 'manager', 'strategy', 'substrategy', 'symbol'])
    return pd.DataFrame({'quantity': np.arange(len(index)) + 1}, index=index)


class EncodableMixin:
    def assertEncodable(self, value):
        """The checks of faasd-worker's encoder that these bricks used to fail: real
        numbers, string labels, unique indexes, and no stray 'index' column."""
        if isinstance(value, dict):
            for key, item in value.items():
                self.assertIsInstance(key, str)
                self.assertEncodable(item)
        elif isinstance(value, pd.DataFrame):
            self.assertTrue(all(isinstance(col, str) for col in value.columns), value.columns)
            self.assertNotIn('index', value.columns)
            self.assertTrue(value.index.is_unique)
            for col in value.columns:
                self.assertFalse(pd.api.types.is_complex_dtype(value[col]))
        elif isinstance(value, pd.Series):
            self.assertTrue(value.index.is_unique)
            self.assertFalse(pd.api.types.is_complex_dtype(value))
        elif isinstance(value, list):
            for item in value:
                self.assertEncodable(item)
        else:
            self.assertIsInstance(value, (str, bool, int, float, np.integer, np.floating))


class TestFilterCols(EncodableMixin, unittest.TestCase):
    def setUp(self):
        self.df = pd.DataFrame({
            'fund': ['F1', 'F1', 'F1', 'F2'],
            'manager': ['M1', 'M1', 'M2', 'M1'],
            'symbol': ['AAPL', 'MSFT', 'AAPL', 'AAPL'],
            'quantity': [100, 50, 20, 70],
        })

    def test_ordinary_columns(self):
        before = self.df.copy()
        out = filter_cols(self.df, ['fund', 'manager'])
        self.assertEncodable(out)
        self.assertEqual(out.to_dict('records'), [
            {'fund': 'F1', 'manager': 'M1'}, {'fund': 'F1', 'manager': 'M2'}, {'fund': 'F2', 'manager': 'M1'}])
        pd.testing.assert_frame_equal(self.df, before)

    def test_index_levels(self):
        out = filter_cols(positions_frame(), ['fund', 'manager'])
        self.assertEncodable(out)
        self.assertEqual(list(out.columns), ['fund', 'manager'])
        self.assertEqual(len(out), 4)

    def test_sample_csv(self):
        raw = read_csv('positions.csv')
        out = filter_cols(raw, ['fund'])
        self.assertEncodable(out)
        self.assertEqual(sorted(out['fund']), sorted(raw['fund'].unique()))

    def test_exclude_keeps_rows_and_index(self):
        df = self.df.set_index('symbol', append=True)
        out = filter_cols(df, ['manager'], exclude=True)
        self.assertEncodable(out)
        self.assertEqual(list(out.columns), ['fund', 'quantity'])
        self.assertEqual(len(out), len(df))
        self.assertTrue(out.index.equals(df.index))

    def test_exclude_index_level(self):
        pos = positions_frame()
        out = filter_cols(pos, ['fund'], exclude=True)
        self.assertEncodable(out)
        self.assertEqual(list(out.columns), ['manager', 'strategy', 'substrategy', 'symbol', 'quantity'])
        self.assertEqual(len(out), len(pos))

    def test_missing_column(self):
        with self.assertRaisesRegex(KeyError, 'nope'):
            filter_cols(self.df, ['nope'])


class TestReadCsv(EncodableMixin, unittest.TestCase):
    def test_fixture_from_any_working_folder(self):
        from examples.utils.df import read_csv as module
        previous = os.getcwd()
        with tempfile.TemporaryDirectory() as empty:
            os.chdir(empty)
            try:
                df = read_csv(module.input_fixtures['csv_location'])
            finally:
                os.chdir(previous)
        self.assertEncodable(df)
        self.assertGreater(len(df), 0)
        self.assertTrue({'fund', 'manager', 'strategy', 'substrategy', 'symbol'} <= set(df.columns))

    def test_every_sample_file(self):
        from examples.utils.df import read_csv as module
        names = sorted(name for name in os.listdir(module.DATA_DIR) if name.endswith('.csv'))
        self.assertEqual(names, ['co2_mauna_loa_monthly.csv', 'ecb_euro_rates_monthly.csv',
                                 'football_premier_league_2023_24.csv', 'health_daily.csv',
                                 'position_timeseries.csv', 'positions.csv'])
        for name in names:
            self.assertGreater(len(read_csv(name)), 0, name)
            # the docstring is where a dagboard's author finds them
            self.assertIn(name, read_csv.__doc__)

    def test_local_paths_are_refused(self):
        for location in ('/etc/hostname', '../examples/examples/data/positions.csv', 'file:///etc/hostname', '..', ''):
            with self.assertRaises(ValueError, msg=location):
                read_csv(location)
        with self.assertRaisesRegex(FileNotFoundError, 'positions.csv'):
            read_csv('nope.csv')

    def response(self, status, content):
        response = requests.Response()
        response.status_code, response._content = status, content
        return response

    def test_urls_are_read_with_requests(self):
        # requests works under Pyodide in a browser, where pandas' own download can't
        with patch('requests.get', return_value=self.response(200, 'a,b\n1,é\n'.encode())) as get:
            df = read_csv('https://example.com/data.csv')
        get.assert_called_once()
        self.assertEqual(get.call_args.args, ('https://example.com/data.csv',))
        pd.testing.assert_frame_equal(df, pd.DataFrame({'a': [1], 'b': ['é']}))
        self.assertEncodable(df)

    def test_compressed_urls_are_decompressed(self):
        with patch('requests.get', return_value=self.response(200, gzip.compress(b'a\n1\n2\n'))):
            df = read_csv('https://example.com/data.csv.gz?raw=1')
        self.assertEqual(df['a'].tolist(), [1, 2])

    def test_download_failures(self):
        with patch('requests.get', return_value=self.response(404, b'Not Found')):
            with self.assertRaisesRegex(RuntimeError, 'HTTP 404: Not Found'):
                read_csv('https://example.com/data.csv')
        with patch('requests.get', side_effect=requests.ConnectionError('refused')):
            with self.assertRaisesRegex(RuntimeError, 'could not be reached: refused'):
                read_csv('https://example.com/data.csv')


class TestInnerMerge(EncodableMixin, unittest.TestCase):
    def setUp(self):
        self.full = pd.DataFrame({
            'fund': ['F1', 'F1', 'F2', 'F2'],
            'manager': ['M1', 'M2', 'M1', 'M2'],
            'quantity': [100, 50, 20, 70],
        })

    def test_no_shared_keys(self):
        with self.assertRaisesRegex(ValueError, 'share none of the keys'):
            inner_merge(self.full, pd.DataFrame({'x': [1]}), ['fund'])

    def test_sub_holds_some_keys(self):
        out = inner_merge(self.full, pd.DataFrame({'fund': ['F1']}), ['fund', 'manager'])
        self.assertEncodable(out)
        self.assertEqual(out['quantity'].tolist(), [100, 50])

    def test_index_levels_are_kept(self):
        out = inner_merge(positions_frame(), pd.DataFrame({'fund': ['AlphaFund'], 'manager': ['Smith']}), ['fund', 'manager'])
        self.assertEncodable(out)
        self.assertEqual(list(out.columns), ['fund', 'manager', 'strategy', 'substrategy', 'symbol', 'quantity'])
        self.assertEqual(len(out), 4)


class TestReplaceValues(EncodableMixin, unittest.TestCase):
    def test_column(self):
        df = pd.DataFrame({'symbol': ['AAPL', 'XOM'], 'sector': ['Tech', 'Energy']})
        before = df.copy()
        out = replace_col_values(df, 'sector', {'Tech': 'Technology'})
        self.assertEncodable(out)
        self.assertEqual(list(out.columns), ['symbol', 'sector'])
        self.assertEqual(out['sector'].tolist(), ['Technology', 'Energy'])
        pd.testing.assert_frame_equal(df, before)
        pd.testing.assert_frame_equal(out, replace_values(df, 'sector', {'Tech': 'Technology'}))

    def test_index_level(self):
        pos = positions_frame()
        out = replace_values(pos, 'symbol', {'MSFT': 'MSFT.O'})
        self.assertEncodable(out)
        self.assertEqual(out.index.names, pos.index.names)
        self.assertEqual(sorted(out.index.get_level_values('symbol').unique()), ['AAPL', 'MSFT.O'])
        self.assertEqual(out['quantity'].tolist(), pos['quantity'].tolist())


class TestConvertToTs(EncodableMixin, unittest.TestCase):
    def test_does_not_change_input(self):
        df = pd.DataFrame({'date': ['2025-01-02', '2025-01-02', '2025-01-03'], 'AAPL': [1.0, 2.0, 3.0]})
        before = df.copy()
        out = convert_to_ts(df, 'date', ['AAPL'])
        pd.testing.assert_frame_equal(df, before)
        self.assertEncodable(out)
        self.assertEqual(out.index.names, ['timestamp', 'id'])
        self.assertEqual(out.tolist(), [3.0, 3.0])

    def test_missing_cells_stay_missing(self):
        csv = ('date,AAPL,MSFT\n2025-01-02,185.6,418.6\n2025-01-03,,423.4\n'
               '2025-01-06,186.0,n/a\n2025-01-06,1.0,\n')
        out = convert_to_ts(pd.read_csv(io.StringIO(csv)), 'date', ['AAPL', 'MSFT'])
        self.assertEncodable(out)
        self.assertEqual(len(out), 6)
        self.assertTrue(np.isnan(out[(pd.Timestamp('2025-01-03'), 'AAPL')]))
        self.assertTrue(np.isnan(out[(pd.Timestamp('2025-01-06'), 'MSFT')]))
        self.assertEqual(out[(pd.Timestamp('2025-01-06'), 'AAPL')], 187.0)  # repeated rows still sum
        self.assertEqual(int((out == 0).sum()), 0)
        self.assertFalse(remove_na(out).isna().any())
        self.assertLess(len(remove_na(out)), len(out))

    def test_offsets_across_a_clock_change(self):
        # A local export writes each time with its offset, which changes when the clocks go forward
        csv = 'time,kwh\n2024-03-31T01:00:00+01:00,1.0\n2024-03-31T03:00:00+02:00,2.0\n'
        out = convert_to_ts(pd.read_csv(io.StringIO(csv)), 'time', ['kwh'])
        self.assertEncodable(out)
        self.assertEqual(list(out.index.get_level_values('timestamp')),
                         [pd.Timestamp('2024-03-31T00:00:00Z'), pd.Timestamp('2024-03-31T01:00:00Z')])
        self.assertEqual(out.tolist(), [1.0, 2.0])


class TestRemoveNa(EncodableMixin, unittest.TestCase):
    def test_worker_shaped_timeseries(self):
        days = ['2025-01-02', '2025-01-03', '2025-01-06', '2025-01-07', '2025-01-08']
        ts = worker_timeseries({
            ('AAPL', 'close'): [185.6, 184.3, 186.0, 187.1, 188.0],
            ('AAPL', 'volume'): [1e6, 1.1e6, 0.9e6, 1.2e6, 1e6],
            ('MSFT', 'close'): [418.6, None, 427.9, 425.0, 424.1],
            ('MSFT', 'volume'): [2e6, 2.1e6, 1.9e6, 2.2e6, 2e6],
            ('VOD.L', 'close'): [None, None, 70.1, 70.4, 70.2],   # ragged: starts later
            ('VOD.L', 'volume'): [None, None, 5e6, 5.1e6, 5.2e6],
        }, days)
        before = ts.copy()
        out = remove_na(ts)
        pd.testing.assert_series_equal(ts, before)
        self.assertEncodable(out)
        self.assertFalse(out.isna().any())
        kept = [pd.Timestamp(d, tz='UTC') for d in days[2:]]
        for ticker in ('AAPL', 'MSFT', 'VOD.L'):
            per_ticker = out.xs(ticker, level='id')
            self.assertEqual(sorted(per_ticker.index.get_level_values('timestamp').unique()), kept)
            self.assertEqual(len(per_ticker), 2 * len(kept))
        self.assertEqual(out.xs(('VOD.L', 'close'), level=('id', 'field')).tolist(), [70.1, 70.4, 70.2])

    def test_single_index(self):
        s = pd.Series([1.0, np.nan, 3.0], index=pd.date_range('2025-01-01', periods=3, tz='UTC'))
        self.assertEqual(remove_na(s).tolist(), [1.0, 3.0])


class TestChange(EncodableMixin, unittest.TestCase):
    def test_worker_shaped_timeseries(self):
        days = ['2025-01-02', '2025-01-03', '2025-01-06', '2025-01-07']
        ts = worker_timeseries({
            ('AAPL', 'close'): [185.0, 186.0, 188.0, 187.0],
            ('MSFT', 'close'): [418.0, None, 428.0, 425.0],
            ('VOD.L', 'close'): [None, None, 70.0, 71.0],   # ragged: starts later
        }, days)
        before = ts.copy()
        out = change(ts, 2)
        pd.testing.assert_series_equal(ts, before)
        self.assertEncodable(out)
        self.assertEqual(out.index.names, ['timestamp', 'id', 'field'])
        self.assertEqual(out.xs('AAPL', level='id').tolist(), [3.0, 1.0])
        # steps count the padded dates, so a missing value leaves out the changes it is part of
        self.assertEqual(out.xs('MSFT', level='id').tolist(), [10.0])
        self.assertNotIn('VOD.L', out.index.get_level_values('id'))

    def test_twelve_months(self):
        months = pd.date_range('2000-01-01', periods=24, freq='MS', tz='UTC')
        seasonal = 3 * np.sin(np.arange(24) * np.pi / 6)
        ts = pd.Series(370 + 0.15 * np.arange(24) + seasonal,
                       index=pd.MultiIndex.from_arrays([months, ['co2'] * 24], names=['timestamp', 'id']))
        out = change(ts.iloc[::-1], 12)  # in any order
        self.assertEqual(len(out), 12)
        self.assertEqual(out.index.get_level_values('timestamp').min(), months[12])
        np.testing.assert_allclose(out.to_numpy(), 1.8)

    def test_bad_inputs(self):
        from examples.utils.timeseries import change as module
        ts = module.input_fixtures['ts']
        with self.assertRaisesRegex(ValueError, '1 or more'):
            change(ts, 0)
        with self.assertRaisesRegex(ValueError, r'\(timestamp, id\)'):
            change(pd.Series([1.0, 2.0]), 1)

    def test_docstring_and_fixtures(self):
        from examples.utils.timeseries import change as module
        self.assertTrue(module.handle.__doc__)
        self.assertEqual(module.handle(**module.input_fixtures).round(2).tolist(), [1.8, 0.25, -0.18, -0.01])


class TestMonthByYear(EncodableMixin, unittest.TestCase):
    def test_monthly_series_keeps_its_values(self):
        months = [pd.Timestamp(t, tz='UTC') for t in ('2024-11-01', '2024-12-01', '2025-01-01')]
        index = pd.MultiIndex.from_product([pd.Index(months, dtype=object), ['a', 'b']], names=['timestamp', 'id'])
        ts = pd.Series([1.0, 10.0, 2.0, np.nan, 3.0, 30.0], index=index)
        out = month_by_year(ts)
        self.assertEncodable(out)
        self.assertEqual(out.index.names, ['Year', 'id'])
        self.assertEqual(list(out.index), [(2024, 'a'), (2024, 'b'), (2025, 'a'), (2025, 'b')])
        self.assertEqual(list(out.columns), ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                                             'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])
        self.assertEqual(out.loc[(2024, 'a'), ['Nov', 'Dec']].tolist(), [1.0, 2.0])
        self.assertEqual(out.loc[(2024, 'b'), 'Nov'], 10.0)
        self.assertTrue(np.isnan(out.loc[(2024, 'b'), 'Dec']))
        self.assertEqual(out.loc[(2025, 'b'), 'Jan'], 30.0)
        self.assertTrue(out.loc[(2025, 'a'), 'Feb':].isna().all())

    def test_daily_values_are_averaged(self):
        days = pd.date_range('2025-03-30', periods=4, freq='D', tz='UTC')
        ts = pd.Series([1.0, 3.0, 5.0, 7.0], index=pd.MultiIndex.from_arrays([days, ['x'] * 4], names=['timestamp', 'id']))
        out = month_by_year(ts)
        self.assertEqual(out.loc[(2025, 'x'), ['Mar', 'Apr']].tolist(), [2.0, 6.0])

    def test_fields_are_kept_apart(self):
        ts = worker_timeseries({
            ('AAPL', 'close'): [185.0, 190.0],
            ('AAPL', 'volume'): [5e7, 6e7],
            ('MSFT', 'close'): [418.0, None],
        }, ['2024-01-01', '2024-02-01'])
        out = month_by_year(ts)
        self.assertEncodable(out)
        self.assertEqual(out.index.names, ['Year', 'id', 'field'])
        self.assertEqual(out.loc[(2024, 'AAPL', 'close'), ['Jan', 'Feb']].tolist(), [185.0, 190.0])
        self.assertEqual(out.loc[(2024, 'AAPL', 'volume'), ['Jan', 'Feb']].tolist(), [5e7, 6e7])
        self.assertEqual(out.loc[(2024, 'MSFT', 'close'), 'Jan'], 418.0)
        self.assertTrue(np.isnan(out.loc[(2024, 'MSFT', 'close'), 'Feb']))
        self.assertNotIn((2024, 'MSFT', 'volume'), out.index)

    def test_unnamed_level_is_refused(self):
        index = pd.MultiIndex.from_arrays(
            [pd.date_range('2024-01-01', periods=2, freq='MS', tz='UTC'), ['a', 'a'], ['x', 'y']],
            names=['timestamp', 'id', None])
        with self.assertRaisesRegex(ValueError, 'distinct names'):
            month_by_year(pd.Series([1.0, 2.0], index=index))

    def test_docstring_and_fixtures(self):
        from examples.utils.timeseries import month_by_year as module
        self.assertTrue(module.handle.__doc__)
        out = module.handle(**module.input_fixtures)
        self.assertEqual(out.shape, (2, 12))
        self.assertEqual(out.loc[(1958, 'average'), 'Mar'], 315.71)


def copy_on_write():
    '''Copy-on-write for the block: pandas 3 always has it and deprecates the option that turns it
    on, which pandas 4 removes, so the option is set only on older pandas.'''
    if int(pd.__version__.split('.')[0]) >= 3:
        return contextlib.nullcontext()
    return pd.option_context('mode.copy_on_write', True)


class TestFillNaWithDefaults(unittest.TestCase):
    def frame(self):
        return pd.DataFrame({
            'name': ['Apple', None, 'Exxon'],
            'flag': [True, None, False],
            'price': [1.0, np.nan, 3.0],
        }, index=pd.Index(['AAPL', 'MSFT', 'XOM'], name='symbol'))

    def check(self, out):
        self.assertEqual(out['name'].tolist(), ['Apple', '', 'Exxon'])
        self.assertEqual(out['flag'].tolist(), [True, False, False])
        self.assertTrue(np.isnan(out['price'].iloc[1]))

    def test_fills(self):
        self.check(fill_na_with_defaults(self.frame()))

    def test_fills_under_copy_on_write(self):
        # copy-on-write is the default in pandas 3, where an in-place fillna on df[col] does nothing
        with copy_on_write():
            self.check(fill_na_with_defaults(self.frame()))

    def test_with_complete_multiindex(self):
        df = pd.DataFrame({
            'sector': ['Tech', 'Tech', 'Energy'], 'industry': ['Software', 'Hardware', 'Oil'],
            'symbol': ['MSFT', 'AAPL', 'XOM'], 'name': ['Microsoft', 'Apple', 'Exxon'],
        }).set_index(['sector', 'industry', 'symbol'])
        with copy_on_write():
            out = fill_na_with_defaults(complete_multiindex(df))
        self.assertEqual(len(out), 2 * 3 * 3)
        self.assertFalse(out['name'].isna().any())
        self.assertEqual(out.loc[('Tech', 'Software', 'MSFT'), 'name'], 'Microsoft')
        self.assertEqual(out.loc[('Energy', 'Software', 'MSFT'), 'name'], '')


class TestMath(EncodableMixin, unittest.TestCase):
    def test_sqrt_of_negative(self):
        with self.assertRaisesRegex(ValueError, 'negative'):
            sqrt.handle(-4.0)

    def test_sqrt(self):
        self.assertEqual(sqrt.handle(16.0), 4.0)
        self.assertEncodable(sqrt.handle(2.0))

    def test_power(self):
        self.assertEqual(power.handle(-2.0, 3.0), -8.0)
        self.assertEqual(square.handle(3.0), 9.0)
        self.assertEqual(math_sum.handle(1.5, 2.0), 3.5)
        with self.assertRaisesRegex(ValueError, 'not a real number'):
            power.handle(-8.0, 1 / 3)

    def test_docstrings_and_fixtures(self):
        for module in (power, sqrt, square, math_sum):
            self.assertTrue(module.handle.__doc__, module.__name__)
            required = [p for p in inspect.signature(module.handle).parameters.values() if p.default is p.empty]
            self.assertTrue(all(p.name in module.input_fixtures for p in required), module.__name__)


class TestGraph(EncodableMixin, unittest.TestCase):
    def setUp(self):
        self.corr = pd.DataFrame(
            [[1, 0.8, 0.5, -0.2], [0.8, 1, 0.6, 0.1], [0.5, 0.6, 1, 0.3], [-0.2, 0.1, 0.3, 1]],
            columns=list('ABCD'), index=list('ABCD'))

    def edges(self, df):
        return {frozenset((s, e)) for s, e in zip(df['start'], df['end'])}

    def test_correlations_keep_strongest_links(self):
        arcs = weight_matrix_to_arcs.handle(self.corr, absolute_weights=True)
        out = minimum_spanning_tree.handle(arcs, maximum=True)
        self.assertEncodable(out)
        self.assertEqual(self.edges(out), {frozenset('AB'), frozenset('BC'), frozenset('CD')})

    def test_minimum_by_default(self):
        arcs = weight_matrix_to_arcs.handle(self.corr, absolute_weights=True)
        out = minimum_spanning_tree.handle(arcs)
        self.assertEqual(self.edges(out), {frozenset('AD'), frozenset('BD'), frozenset('CD')})
        self.assertAlmostEqual(out['weight'].sum(), 0.6)

    def test_first_three_columns(self):
        arcs = pd.DataFrame({'from': ['A', 'B', 'A'], 'to': ['B', 'C', 'C'], 'w': [1.0, 2.0, 5.0]})
        out = minimum_spanning_tree.handle(arcs)
        self.assertEqual(list(out.columns), ['start', 'end', 'weight'])
        self.assertEqual(self.edges(out), {frozenset('AB'), frozenset('BC')})

    def test_self_arcs_kept_when_asked(self):
        weights = pd.DataFrame([[1, 0.8, 0.5], [0.8, 1, 0.6], [0.5, 0.6, 1]], columns=list('ABC'), index=list('ABC'))
        for directed, count in ((False, 6), (True, 9)):
            arcs = weight_matrix_to_arcs.handle(weights, directed_arcs=directed, skip_self_arcs=False)
            self.assertEqual(len(arcs), count)
            self.assertEqual(sorted(arcs.loc[arcs['start'] == arcs['end'], 'start']), ['A', 'B', 'C'])
        self.assertEqual(len(weight_matrix_to_arcs.handle(weights)), 3)

    def test_a_pair_given_twice_keeps_the_arc_the_tree_picks(self):
        # Directed arcs of a matrix that isn't symmetric: A to B weighs 0.1, B to A 0.9
        weights = pd.DataFrame([[0, 0.1, 0.5], [0.9, 0, 0.4], [0.5, 0.4, 0]], columns=list('ABC'), index=list('ABC'))
        arcs = weight_matrix_to_arcs.handle(weights, directed_arcs=True)
        lightest = minimum_spanning_tree.handle(arcs)
        self.assertEqual(self.edges(lightest), {frozenset('AB'), frozenset('BC')})
        self.assertAlmostEqual(lightest['weight'].sum(), 0.5)
        heaviest = minimum_spanning_tree.handle(arcs, maximum=True)
        self.assertEqual(self.edges(heaviest), {frozenset('AB'), frozenset('AC')})
        self.assertAlmostEqual(heaviest['weight'].sum(), 1.4)

    def test_no_arcs(self):
        arcs = weight_matrix_to_arcs.handle(pd.DataFrame(np.eye(3), columns=list('XYZ'), index=list('XYZ')))
        self.assertEqual(list(arcs.columns), ['start', 'end', 'weight', 'directed'])
        out = minimum_spanning_tree.handle(arcs)
        self.assertEqual(len(out), 0)
        self.assertEqual(list(out.columns), ['start', 'end', 'weight'])
        # Unless the zeros are kept, as distances' are
        arcs = weight_matrix_to_arcs.handle(pd.DataFrame(np.eye(3), columns=list('XYZ'), index=list('XYZ')), keep_zero=True)
        self.assertEqual(arcs['weight'].tolist(), [0.0, 0.0, 0.0])

    def test_weight_matrix_to_arcs_type_hints(self):
        hints = typing.get_type_hints(weight_matrix_to_arcs.handle)
        for name in ('absolute_weights', 'directed_arcs', 'skip_self_arcs', 'keep_zero'):
            self.assertIs(hints[name], bool)

    def test_vol_surfaces_do_not_print(self):
        for module in (gaussian_mixture_surface, ripple_surface, sinc, wave_interaction_surface):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                s = module.handle(4)
            self.assertEqual(out.getvalue(), '', module.__name__)
            self.assertTrue(module.handle.__doc__, module.__name__)
            self.assertEncodable(s)
            self.assertEqual(s.index.names, ['x', 'y'])
            self.assertEqual(len(s), 16)


if __name__ == '__main__':
    unittest.main()
