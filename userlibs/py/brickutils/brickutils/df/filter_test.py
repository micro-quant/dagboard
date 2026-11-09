import unittest
import pandas as pd
from .filter import handle, input_fixtures
from ._frames_for_tests import selected_rows

class TestFilter(unittest.TestCase):
    def test_fixture(self):
        result = handle(**input_fixtures)
        self.assertEqual(list(result.columns), ['close'])
        self.assertEqual(list(result.index), ['MSFT', 'VOD.L'])
        self.assertEqual(result.loc['MSFT', 'close'], 428.02)

    def test_keeps_the_order_of_the_names(self):
        result = handle(input_fixtures['df'], columns=['volume', 'close'], rows=['VOD.L', 'AAPL'])
        self.assertEqual(list(result.columns), ['volume', 'close'])
        self.assertEqual(list(result.index), ['VOD.L', 'AAPL'])

    def test_selected_rows_keeps_every_ticker(self):
        # (Date, Ticker) index with a UTC DatetimeIndex date level; MSFT is NaN padding on day 2
        rows = selected_rows()
        before = rows.copy()
        result = handle(rows, columns=['Close'])
        self.assertEqual(list(result.columns), ['Close'])
        pd.testing.assert_series_equal(result['Close'], rows['Close'])
        self.assertTrue(pd.isna(result.loc[(rows.index[4][0], 'MSFT'), 'Close']))
        pd.testing.assert_frame_equal(rows, before)

    def setUp(self):
        self.df = pd.DataFrame({
            'a': [1, 2, 3],
            'b': [4, 5, 6],
            'c': [7, 8, 9]
        }, index=['x', 'y', 'z'])

    def test_handle_filter_columns(self):
        result = handle(self.df, columns=['a', 'c'])
        expected = pd.DataFrame({
            'a': [1, 2, 3],
            'c': [7, 8, 9]
        }, index=['x', 'y', 'z'])
        pd.testing.assert_frame_equal(result, expected)

    def test_handle_filter_rows(self):
        result = handle(self.df, rows=['x', 'z'])
        expected = pd.DataFrame({
            'a': [1, 3],
            'b': [4, 6],
            'c': [7, 9]
        }, index=['x', 'z'])
        pd.testing.assert_frame_equal(result, expected)

    def test_handle_filter_columns_and_rows(self):
        result = handle(self.df, columns=['a', 'c'], rows=['x', 'z'])
        expected = pd.DataFrame({
            'a': [1, 3],
            'c': [7, 9]
        }, index=['x', 'z'])
        pd.testing.assert_frame_equal(result, expected)

    def test_handle_no_filter(self):
        result = handle(self.df)
        pd.testing.assert_frame_equal(result, self.df)

    def test_handle_invalid_column(self):
        result = handle(self.df, columns=['invalid_col'])
        pd.testing.assert_frame_equal(result, pd.DataFrame(index=['x', 'y', 'z']), check_column_type=False)

    def test_handle_invalid_row(self):
        result = handle(self.df, rows=['invalid_row'])
        pd.testing.assert_frame_equal(result, pd.DataFrame({
            'a': [],
            'b': [],
            'c': []
        }), check_index_type=False, check_dtype=False)