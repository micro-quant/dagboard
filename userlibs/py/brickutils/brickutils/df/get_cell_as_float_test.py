import math
import unittest
import pandas as pd
from .get_cell_as_float import handle, input_fixtures
from ._frames_for_tests import selected_rows, clicked_row, as_delivered


class TestGetCellAsFloat(unittest.TestCase):
    def test_fixture(self):
        self.assertAlmostEqual(handle(**input_fixtures), 0.28258708)

    def test_defaults_pick_the_first_cell(self):
        df = pd.DataFrame({"close": [190.5, 410.2]}, index=["AAPL", "MSFT"])
        result = handle(df)
        self.assertIsInstance(result, float)
        self.assertEqual(result, 190.5)

    def test_index_is_not_counted(self):
        self.assertAlmostEqual(handle(clicked_row(), 2, 0), float(as_delivered([0.28258708])[0]))

    def test_selected_rows_per_ticker(self):
        # (Date, Ticker) index, a UTC DatetimeIndex date level; MSFT is NaN padding on the second date
        rows = selected_rows()
        expected = {'AAPL': 233.0, 'VOD.L': 73.1}
        for position in (3, 5):
            ticker = rows.index[position][1]
            self.assertAlmostEqual(handle(rows, 0, position), expected[ticker], places=4)
        self.assertTrue(math.isnan(handle(rows, 0, 4)))
        self.assertEqual(handle(rows, -1, -1), 3e6)

    def test_float32_precision_is_not_shown(self):
        df = pd.DataFrame({"close": as_delivered([410.2, 0.1])})
        self.assertEqual(handle(df, 0, 0), 410.2)
        self.assertEqual(handle(df, 0, 1), 0.1)
        df64 = pd.DataFrame({"close": [410.2]})
        self.assertEqual(handle(df64, 0, 0), 410.2)

    def test_integer_cell_is_a_float(self):
        df = pd.DataFrame({"companies_count": [17]}, index=["consumer-electronics"])
        result = handle(df, 0, 0)
        self.assertIsInstance(result, float)
        self.assertEqual(result, 17.0)

    def test_missing_cell_in_an_object_column(self):
        df = pd.DataFrame({"v": pd.Series([None, 1.5], dtype=object)})
        self.assertTrue(math.isnan(handle(df, 0, 0)))

    def test_text_cell_raises(self):
        with self.assertRaisesRegex(TypeError, "not a number; use select_single_cell"):
            handle(clicked_row(), 0, 0)

    def test_timestamp_and_bool_cells_raise(self):
        df = pd.DataFrame({"t": [pd.Timestamp("2024-01-01", tz="UTC")], "b": [True]})
        with self.assertRaises(TypeError):
            handle(df, 0, 0)
        with self.assertRaises(TypeError):
            handle(df, 1, 0)

    def test_out_of_range(self):
        df = pd.DataFrame({"close": [190.5, 410.2]})
        with self.assertRaises(IndexError):
            handle(df, 1, 0)
        with self.assertRaises(IndexError):
            handle(df, 0, 2)
