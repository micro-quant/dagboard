import datetime
import importlib
import unittest

import numpy as np
import pandas as pd
from ta.momentum import rsi

from examples.feeds.mock.pseudorandom_hloc import handle as mock_hloc
from examples.ta import per_ticker

# Every ta brick, with the parameters the tests call it with
BRICKS = {
    'avg_directional_movement': {},
    'avg_true_range': {},
    'demark_indicator': {},
    'exponential_moving_avg': {},
    'force_index': {},
    'macd': {},
    'money_flow_index': {},
    'ohlc_with_bollinger_bands': {},
    'on_balance_volume': {},
    'rate_of_change': {},
    'relative_strength_index': {},
    'simple_moving_avg': {},
    'stochastic_rsi': {},
    'true_strength_index': {},
    'ulcer_index': {},
    'volume_price_trend': {},
}
VOLUME_BRICKS = ['force_index', 'money_flow_index', 'on_balance_volume', 'volume_price_trend']


def brick(name):
    return importlib.import_module(f'examples.ta.{name}')


def prices(seed, bars, start='2024-01-01'):
    """Daily prices for one ticker, with the field names the yfinance feeds use."""
    rng = np.random.default_rng(seed)
    close = 50.0 * seed * np.exp(np.cumsum(rng.normal(0.0003, 0.02, bars)))
    open_ = close * np.exp(rng.normal(0, 0.007, bars))
    return pd.DataFrame({
        'open': open_,
        'high': np.maximum(open_, close) * np.exp(np.abs(rng.normal(0, 0.01, bars))),
        'low': np.minimum(open_, close) * np.exp(-np.abs(rng.normal(0, 0.01, bars))),
        'close': close,
        'Volume': rng.integers(1_000_000, 50_000_000, bars).astype(float),
    }, index=pd.date_range(start, periods=bars, freq='B', tz='UTC'))


def worker_ts(frames, levels=2):
    """A timeseries shaped the way faasd-worker delivers it: a UTC DatetimeIndex timestamp level, and NaN padding to the
    full product of the index levels. Two levels are (timestamp, "id.field") as the feeds emit; three levels are
    (timestamp, id, field)."""
    stamps = sorted(set().union(*(frame.index for frame in frames.values())))
    timestamps = pd.DatetimeIndex(stamps, tz='UTC', name='timestamp').as_unit('ns')
    padded = {ticker: frame.reindex(stamps) for ticker, frame in frames.items()}

    def column(ticker, field):
        """The ticker's field at each timestamp, NaN where it has none."""
        frame = padded[ticker]
        return frame[field].to_numpy(dtype=float) if field in frame.columns else np.full(len(stamps), np.nan)

    if levels == 2:
        keys = [(ticker, field) for ticker, frame in frames.items() for field in frame.columns]
        labels = [f'{ticker}.{field}' for ticker, field in keys]
        index = pd.MultiIndex.from_product([timestamps, labels], names=['timestamp', 'id'])
        # one row per timestamp, one column per label, read row by row as the index runs
        values = np.column_stack([column(ticker, field) for ticker, field in keys]).ravel()
    else:
        tickers = list(frames)
        fields = sorted(set().union(*(frame.columns for frame in frames.values())))
        index = pd.MultiIndex.from_product([timestamps, tickers, fields], names=['timestamp', 'id', 'field'])
        values = np.array([[column(ticker, field) for field in fields] for ticker in tickers])
        values = values.transpose(2, 0, 1).ravel()
    return pd.Series(values, index=index, dtype=float)


def rows_for(result, single):
    """The rows of a several-ticker result whose ids appear in a single-ticker result."""
    ids = single.index.get_level_values('id').unique()
    return result[result.index.get_level_values('id').isin(ids)]


def three_tickers():
    """VOD.L has a dot in its ticker; CCC is ragged: it starts 40 bars after the others."""
    return {
        'AAA': prices(1, 120),
        'VOD.L': prices(2, 120),
        'CCC': prices(3, 80, start='2024-02-26'),
    }


class TestTAPerTicker(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        # Each brick runs once on the three tickers in each shape, for the tests that compare its output or its input
        cls.inputs, cls.results, cls.after = {}, {}, {}
        for levels in (2, 3):
            ts = worker_ts(three_tickers(), levels)
            cls.inputs[levels] = ts.copy(deep=True)
            for name, kwargs in BRICKS.items():
                cls.results[name, levels] = brick(name).handle(ts, **kwargs)
                cls.after[name, levels] = ts.copy(deep=True)

    def setUp(self):
        self.frames = three_tickers()

    def test_worker_shaped_input(self):
        ts = worker_ts(self.frames)
        self.assertEqual(str(ts.index.levels[0].dtype), 'datetime64[ns, UTC]')
        self.assertEqual(len(ts), 120 * 15)
        self.assertEqual(int(ts.isna().sum()), 40 * 5)

    def test_each_ticker_matches_its_single_ticker_output(self):
        for levels in (2, 3):
            singles = {ticker: worker_ts({ticker: frame}, levels) for ticker, frame in self.frames.items()}
            for name, kwargs in BRICKS.items():
                with self.subTest(brick=name, levels=levels):
                    result = self.results[name, levels]
                    self.assertEqual(list(result.index.names), ['timestamp', 'id'])
                    self.assertFalse(result.index.duplicated().any())
                    matched = 0
                    for ticker in self.frames:
                        single = brick(name).handle(singles[ticker], **kwargs)
                        pd.testing.assert_series_equal(rows_for(result, single), single)
                        matched += len(single)
                    self.assertEqual(matched, len(result))

    def test_two_and_three_levels_give_the_same_output(self):
        for name in BRICKS:
            with self.subTest(brick=name):
                pd.testing.assert_series_equal(self.results[name, 2], self.results[name, 3])

    def test_indicator_uses_each_tickers_own_prices(self):
        result = brick('relative_strength_index').handle(worker_ts(self.frames))
        for ticker, frame in self.frames.items():
            with self.subTest(ticker=ticker):
                values = result.xs(ticker, level='id')
                expected = rsi(frame['close'], window=14)
                self.assertEqual(len(values), len(frame))
                np.testing.assert_allclose(values.to_numpy(), expected.to_numpy())

    def test_input_is_not_changed(self):
        for levels in (2, 3):
            for name in BRICKS:
                with self.subTest(brick=name, levels=levels):
                    pd.testing.assert_series_equal(self.after[name, levels], self.inputs[levels])

    def test_ticker_with_a_dot(self):
        ts = worker_ts({'VOD.L': self.frames['VOD.L']})
        result = brick('relative_strength_index').handle(ts)
        self.assertEqual(list(result.index.get_level_values('id').unique()), ['VOD.L'])
        self.assertEqual(len(result), 120)
        result = brick('exponential_moving_avg').handle(ts)
        self.assertEqual(list(result.index.get_level_values('id').unique()),
                         ['VOD.L.Volume', 'VOD.L.close', 'VOD.L.high', 'VOD.L.low', 'VOD.L.open', 'VOD.L.EMA'])

    def test_missing_field_is_named(self):
        # The mock HLOC feed has no Volume
        ts = mock_hloc('AAA', datetime.date(2024, 1, 1), datetime.date(2024, 3, 31))
        self.assertEqual(len(brick('relative_strength_index').handle(ts)), len(ts) // 4)
        for name in VOLUME_BRICKS:
            with self.subTest(brick=name):
                with self.assertRaisesRegex(ValueError, "ticker 'AAA' has no 'Volume' field"):
                    brick(name).handle(ts)

    def test_label_without_a_dot_is_a_field(self):
        self.assertEqual(per_ticker.split_label('VOD.L.close'), ('VOD.L', 'close'))
        self.assertEqual(per_ticker.split_label('close'), ('', 'close'))
        ts = mock_hloc('', datetime.date(2024, 1, 1), datetime.date(2024, 3, 31))
        result = brick('exponential_moving_avg').handle(ts)
        self.assertEqual(list(result.index.get_level_values('id').unique()), ['close', 'high', 'low', 'open', 'EMA'])

    def test_unexpected_index_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'index level'):
            brick('relative_strength_index').handle(self.frames['AAA']['close'])

    def test_fixtures(self):
        self.assertFalse(hasattr(per_ticker, 'handle'))
        for name in BRICKS:
            with self.subTest(brick=name):
                result = brick(name).handle(**brick(name).input_fixtures)
                self.assertGreater(len(result), 0)
                self.assertFalse(result.index.duplicated().any())
