import unittest
import pandas as pd
from brickutils.df.rows.get_row_index_value_as_str import handle, input_fixtures
from brickutils.df._frames_for_tests import selected_rows, clicked_row


class TestGetRowIndexValueAsStr(unittest.TestCase):
    def setUp(self):
        self.df = input_fixtures['df']
        self.row_index_idx = input_fixtures['row_index_idx']

    def test_handle(self):
        self.assertEqual(handle(self.df, self.row_index_idx), 'id-1')

    def test_handle_multi_index(self):
        self.assertEqual(handle(self.df, 1), 'id-2')
        self.assertEqual(handle(self.df, -1), 'id-2')

    def test_selected_row_per_ticker(self):
        # rows a widget emits: (Date, Ticker) index, a UTC DatetimeIndex date level, MSFT ragged
        rows = selected_rows()
        for position, ticker in [(3, 'AAPL'), (4, 'MSFT'), (5, 'VOD.L')]:
            row = rows.iloc[[position]]
            self.assertEqual(handle(row, 1), ticker)
            self.assertEqual(handle(row, 0), '2024-09-30T00:00:00+00:00')

    def test_handle_single_index(self):
        single_index_df = pd.DataFrame({"id": ["id-1"], "value": [123]}).set_index("id")
        self.assertEqual(handle(single_index_df, 0), 'id-1')
        self.assertEqual(handle(clicked_row(), 0), 'semiconductors')

    def test_handle_integer_index(self):
        result = handle(pd.DataFrame({"v": [1.0]}, index=[7]), 0)
        self.assertIsInstance(result, str)
        self.assertEqual(result, '7')

    def test_handle_datetime_index(self):
        df = pd.DataFrame({"v": [1.0]}, index=pd.DatetimeIndex(["2024-01-01"]))
        self.assertEqual(handle(df, 0), '2024-01-01T00:00:00')
        df_utc = pd.DataFrame({"v": [1.0]}, index=pd.Index([pd.Timestamp("2024-01-01", tz="UTC")], dtype=object))
        self.assertEqual(handle(df_utc, 0), '2024-01-01T00:00:00+00:00')

    def test_handle_single_index_invalid_index(self):
        single_index_df = pd.DataFrame({"id": ["id-1"], "value": [123]}).set_index("id")
        with self.assertRaises(IndexError) as context:
            handle(single_index_df, 1)
        self.assertTrue('index out of range' in str(context.exception))

    def test_handle_invalid_row_index_idx(self):
        with self.assertRaises(IndexError):
            handle(self.df, 2)

    def test_handle_several_rows(self):
        with self.assertRaisesRegex(ValueError, "expected a row, but found 6 rows"):
            handle(selected_rows(), 0)
