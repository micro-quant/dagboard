import unittest
import pandas as pd
from .select_cell import handle, input_fixtures
from ._frames_for_tests import selected_rows

class TestSelectCell(unittest.TestCase):
    def setUp(self):
        self.df = input_fixtures['df']
        self.colIdx = input_fixtures['colIdx']
        self.rowIdx = input_fixtures['rowIdx']

    def test_handle(self):
        result = handle(self.df, self.colIdx, self.rowIdx)
        self.assertEqual(result, ['x', 'a'])

    def test_selected_rows_per_ticker(self):
        # (Date, Ticker) index with a UTC DatetimeIndex date level; MSFT is NaN padding on day 2
        rows = selected_rows()
        for position, ticker in [(3, 'AAPL'), (4, 'MSFT'), (5, 'VOD.L')]:
            self.assertEqual(handle(rows, 0, position), ['Close', '2024-09-30T00:00:00+00:00', ticker])
        self.assertEqual(handle(rows, -1, 0), ['Volume', '2024-09-27T00:00:00+00:00', 'AAPL'])

    def test_integer_labels_give_text(self):
        result = handle(pd.DataFrame([[1.0]], index=[7], columns=[2024]), 0, 0)
        self.assertEqual(result, ['2024', '7'])
        self.assertTrue(all(isinstance(x, str) for x in result))

    def test_multi_index_columns(self):
        df = pd.DataFrame([[1.0, 2.0]], index=['r'], columns=pd.MultiIndex.from_tuples([('MSFT', 'close'), ('MSFT', 'open')]))
        self.assertEqual(handle(df, 1, 0), ['MSFT', 'open', 'r'])

    def test_handle_invalid_colIdx(self):
        with self.assertRaises(IndexError):
            handle(self.df, 1, self.rowIdx)

    def test_handle_invalid_rowIdx(self):
        with self.assertRaises(IndexError):
            handle(self.df, self.colIdx, 1)

    def test_handle_empty_dataframe(self):
        empty_df = pd.DataFrame()
        with self.assertRaises(IndexError):
            handle(empty_df, self.colIdx, self.rowIdx)
