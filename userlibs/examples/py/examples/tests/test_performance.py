import importlib
import unittest
import warnings

import numpy as np
import pandas as pd

import examples.performance.returns_math as retmath
from examples.utils import frequency
from examples.performance.aggregate_returns import handle as aggregate_returns
from examples.performance.cumulative_returns import handle as cumulative_returns
from examples.performance.distribution import handle as distribution
from examples.performance.drawdown import handle as drawdown
from examples.performance.monthly_return_matrix import handle as monthly_return_matrix
from examples.performance.pct_change import handle as pct_change
from examples.performance.rolling_beta import handle as rolling_beta
from examples.performance.rolling_sharpe import handle as rolling_sharpe
from examples.performance.rolling_sortino import handle as rolling_sortino
from examples.performance.rolling_volatility import handle as rolling_volatility
from examples.performance.volatility_matched_returns import handle as volatility_matched_returns

BRICKS = [
    'aggregate_returns', 'cumulative_returns', 'distribution', 'drawdown', 'monthly_return_matrix',
    'pct_change', 'rolling_beta', 'rolling_sharpe', 'rolling_sortino', 'rolling_volatility',
    'volatility_matched_returns',
]

# VOD.L is ragged: it starts LATE periods after the others, and its id contains a dot
IDS = ['AAA', 'BBB', 'VOD.L']
PERIODS = 160
LATE = 30


def worker_series(frame):
    '''
    A series shaped the way faasd-worker delivers one: a (timestamp, id) MultiIndex over the full
    product of timestamps and ids, NaN where an id has no value, and a timestamp level that is a
    UTC DatetimeIndex in nanoseconds.
    '''
    timestamps = frame.index.tz_localize('UTC')
    index = pd.MultiIndex.from_product([timestamps, list(frame.columns)], names=['timestamp', 'id'])
    return pd.Series(frame.to_numpy().ravel(), index=index)


def sample_frames():
    '''(prices, returns) DataFrames with a column per id; VOD.L has no data for its first LATE periods'''
    rng = np.random.default_rng(42)
    dates = pd.bdate_range('2023-01-02', periods=PERIODS + 1).as_unit('ns')
    market = rng.normal(0.0005, 0.012, PERIODS + 1)
    returns = pd.DataFrame({
        'AAA': market,
        'BBB': 1.3 * market + rng.normal(0, 0.008, PERIODS + 1),
        'VOD.L': 0.7 * market + rng.normal(0, 0.01, PERIODS + 1),
    }, index=dates)
    prices = 100 * (1 + returns).cumprod()
    prices.iloc[:LATE, 2] = np.nan
    # returns as pct_change produces them: none for the first period, none before VOD.L starts
    returns = returns.iloc[1:].copy()
    returns.iloc[:LATE, 2] = np.nan
    returns.iloc[LATE, 2] = prices.iloc[LATE + 1, 2] / prices.iloc[LATE, 2] - 1
    return prices, returns


def per_id(series, id):
    '''One id's values without padding, indexed by a UTC DatetimeIndex'''
    values = series.xs(id, level='id').dropna()
    return pd.Series(values.to_numpy(), index=pd.DatetimeIndex(pd.to_datetime(values.index, utc=True)).rename(None))


class WorkerShapedTest(unittest.TestCase):
    '''Builds worker-shaped inputs and turns FutureWarnings into errors'''

    def setUp(self):
        catcher = warnings.catch_warnings()
        catcher.__enter__()
        self.addCleanup(catcher.__exit__, None, None, None)
        warnings.simplefilter('error', FutureWarning)
        prices, returns = sample_frames()
        self.prices_frame, self.returns_frame = prices, returns
        self.prices = worker_series(prices)
        self.returns = worker_series(returns)

    def clean(self, id):
        '''The id's returns without padding, indexed by a UTC DatetimeIndex'''
        return self.returns_frame[id].dropna().tz_localize('UTC')

    def assert_close(self, actual, expected, msg=None):
        np.testing.assert_allclose(np.asarray(actual, dtype=float), np.asarray(expected, dtype=float), rtol=1e-10, atol=1e-12, err_msg=msg or '')


class TestPctChange(WorkerShapedTest):

    def test_per_id(self):
        res = pct_change(self.prices)
        self.assertEqual(res.dtype, np.float64)
        for id in IDS:
            expected = self.prices_frame[id].dropna().pct_change().dropna()
            got = per_id(res, id)
            self.assertEqual(len(got), len(expected), id)
            self.assert_close(got, expected, id)

    def test_zero_price_keeps_float_dtype(self):
        prices = self.prices_frame.copy()
        prices.iloc[50, 0] = 0.0
        res = pct_change(worker_series(prices))
        self.assertEqual(res.dtype, np.float64)
        aaa = per_id(res, 'AAA')
        # the return after the zero price is infinite, so it is left out
        self.assertNotIn(prices.index[51].tz_localize('UTC'), aaa.index)
        self.assertFalse(np.isinf(res).any())

    def test_a_gap_is_skipped_not_a_return_of_zero(self):
        # A stock beside a crypto: the stock has no price at weekends, so the worker pads them with NaN
        days = pd.date_range('2024-01-01', periods=21, freq='D')
        rng = np.random.default_rng(7)
        frame = pd.DataFrame({'BTC': 100 * np.cumprod(1 + rng.normal(0, 0.01, len(days))),
                              'STK': 100 * np.cumprod(1 + rng.normal(0, 0.01, len(days)))}, index=days)
        frame.loc[days.dayofweek >= 5, 'STK'] = np.nan
        res = pct_change(worker_series(frame))
        stock = per_id(res, 'STK')
        expected = frame['STK'].dropna().pct_change().dropna().tz_localize('UTC')
        pd.testing.assert_index_equal(stock.index, expected.index)
        self.assert_close(stock, expected)
        self.assertFalse((stock.index.dayofweek >= 5).any())
        # Monday's return is over Friday's price, and the crypto keeps every day
        monday = pd.Timestamp('2024-01-08', tz='UTC')
        self.assertAlmostEqual(stock[monday], frame.loc['2024-01-08', 'STK'] / frame.loc['2024-01-05', 'STK'] - 1)
        self.assertEqual(len(per_id(res, 'BTC')), len(days) - 1)


class TestAggregateReturns(WorkerShapedTest):

    def expected(self, id, freq):
        clean = self.clean(id)
        return clean.groupby(pd.Grouper(freq=freq)).apply(lambda x: x.add(1).prod(min_count=1) - 1) * 100

    def test_default_is_monthly_percent(self):
        res = aggregate_returns(self.returns)
        self.assertEqual(list(res.index.names), ['timestamp', 'id'])
        for id in IDS:
            expected = self.expected(id, 'ME').dropna()
            got = per_id(res, id)
            pd.testing.assert_index_equal(got.index, expected.index)
            self.assert_close(got, expected, id)

    def test_ragged_id_has_no_return_before_it_starts(self):
        res = aggregate_returns(self.returns)
        vod = res.xs('VOD.L', level='id')
        # VOD.L starts in mid February, so January has no return
        self.assertTrue(np.isnan(vod.iloc[0]))

    def test_old_aliases(self):
        for old, new in (('M', 'ME'), ('Q', 'QE'), ('A', 'YE'), ('Y', 'YE'), ('2M', '2ME')):
            pd.testing.assert_series_equal(aggregate_returns(self.returns, freq=old), aggregate_returns(self.returns, freq=new))

    def test_lowercase_aliases(self):
        # pandas 3 deprecates them and pandas 4 refuses them, so the brick reads them itself
        for typed, current in (('3d', '3D'), ('w', 'W'), ('2w-mon', '2W-MON'), ('b', 'B')):
            with warnings.catch_warnings():
                warnings.simplefilter('error')
                got = aggregate_returns(self.returns, freq=typed)
            pd.testing.assert_series_equal(got, aggregate_returns(self.returns, freq=current))

    def test_frequency_alias(self):
        cases = {'M': 'ME', 'Q-DEC': 'QE-DEC', 'A-JUN': 'YE-JUN', '3H': '3h', 'BM': 'BME',
                 'ME': 'ME', 'W-MON': 'W-MON', 'MS': 'MS', '3D': '3D', 'min': 'min',
                 '3d': '3D', 'w': 'W', 'w-mon': 'W-MON', 'W-mon': 'W-MON', 'b': 'B', 'c': 'C',
                 '5MIN': '5min', '15Min': '15Min', '100ms': '100ms', 'US': 'us', 'Ns': 'ns',
                 '1d2h': '1D2h', ' 1h ': '1h', 'QE-DEC': 'QE-DEC'}
        for old, new in cases.items():
            self.assertEqual(frequency.alias(old), new, old)
        self.assertIsNone(frequency.alias(None))


class TestCumulativeReturns(WorkerShapedTest):

    def test_per_id_percent(self):
        res = cumulative_returns(self.returns)
        pd.testing.assert_index_equal(res.index, self.returns.index)
        for id in IDS:
            clean = self.clean(id)
            self.assert_close(per_id(res, id), ((1 + clean).cumprod() - 1) * 100, id)
        self.assertTrue(res.xs('VOD.L', level='id').iloc[:LATE].isna().all())


class TestDistribution(WorkerShapedTest):

    def test_quantiles_per_id(self):
        for id in IDS:
            res = distribution(self.returns, id=id)
            clean = self.clean(id)
            q1, q2, q3 = np.quantile(clean, [0.25, 0.5, 0.75])
            iqr = q3 - q1
            daily = [v for k, v in res if k == 'daily-quantiles']
            self.assert_close(daily, [q1 - 1.5 * iqr, q1, q2, q3, q3 + 1.5 * iqr], id)
            outliers = [v for k, v in res if k == 'daily-outliers']
            expected = clean[(clean < q1 - 1.5 * iqr) | (clean > q3 + 1.5 * iqr)]
            self.assert_close(outliers, expected, id)
            monthly = clean.groupby(pd.Grouper(freq='ME')).apply(lambda x: x.add(1).prod() - 1)
            q1, q2, q3 = np.quantile(monthly, [0.25, 0.5, 0.75])
            self.assert_close([v for k, v in res if k == 'monthly-quantiles'], [q1 - 1.5 * (q3 - q1), q1, q2, q3, q3 + 1.5 * (q3 - q1)], id)

    def test_default_id_is_the_first(self):
        self.assertEqual(distribution(self.returns), distribution(self.returns, id='AAA'))

    def test_output_is_a_multimap_of_floats_in_a_stable_key_order(self):
        res = distribution(self.returns, id='VOD.L')
        self.assertIsInstance(res, list)
        self.assertTrue(all(isinstance(k, str) and type(v) is float for k, v in res))
        keys = list(dict.fromkeys(k for k, _ in res))
        quantile_keys = [k for k in keys if k.endswith('-quantiles')]
        self.assertEqual(quantile_keys, ['daily-quantiles', 'weekly-quantiles', 'monthly-quantiles', 'quarterly-quantiles', 'yearly-quantiles'])
        for key in quantile_keys:
            self.assertEqual(sum(1 for k, _ in res if k == key), 5)
        # each period's outliers follow its quantiles
        order = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']
        prefixes = [k.split('-')[0] for k in keys]
        self.assertEqual(prefixes, sorted(prefixes, key=order.index))

    def test_every_key_in_the_helper_result(self):
        from examples.performance.distribution import distributions
        dist = distributions(self.returns, 'BBB')
        self.assertEqual(list(dist), [f'{p}-{k}' for p in ('daily', 'weekly', 'monthly', 'quarterly', 'yearly') for k in ('quantiles', 'outliers')])

    def test_padding_is_not_counted(self):
        res = distribution(self.returns, id='VOD.L')
        self.assertEqual(distribution(self.returns.dropna(), id='VOD.L'), res)

    def test_unknown_id(self):
        with self.assertRaises(ValueError):
            distribution(self.returns, id='ZZZ')


class TestDrawdown(WorkerShapedTest):

    def expected(self, id):
        value = (1 + self.clean(id)).cumprod()
        peak = np.maximum(value.cummax(), 1.0)
        return value / peak - 1

    def test_per_id_from_starting_capital(self):
        res = drawdown(self.returns)
        for id in IDS:
            got = per_id(res, id)
            expected = self.expected(id)
            pd.testing.assert_index_equal(got.index, expected.index)
            self.assert_close(got, expected, id)

    def test_first_loss_is_a_drawdown(self):
        returns = self.returns_frame.copy()
        returns.iloc[0, 0] = -0.0495
        res = drawdown(worker_series(returns))
        self.assertAlmostEqual(res.xs('AAA', level='id').iloc[0], -0.0495)


MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']


class TestMonthlyReturnMatrix(WorkerShapedTest):

    def test_per_id(self):
        res = monthly_return_matrix(self.returns)
        self.assertEqual(list(res.index.names), ['Year', 'id'])
        self.assertEqual(list(res.columns), MONTHS)
        for id in IDS:
            clean = self.clean(id)
            monthly = clean.groupby(pd.Grouper(freq='ME')).apply(lambda x: x.add(1).prod() - 1)
            for timestamp, value in monthly.items():
                self.assertAlmostEqual(res.loc[(timestamp.year, id), timestamp.strftime('%b')], value, places=12)
        # VOD.L starts in February: January has no return
        self.assertTrue(np.isnan(res.loc[(2023, 'VOD.L'), 'Jan']))
        # The returns end in August
        self.assertTrue(res[['Sep', 'Oct', 'Nov', 'Dec']].isna().all().all())

    def test_a_few_months_give_every_month(self):
        # Returns from March to May, or across a new year, still give Jan to Dec
        for start, end in [('2024-03-01', '2024-05-31'), ('2024-11-01', '2025-02-28')]:
            stamps = pd.date_range(start, end, freq='D', tz='UTC')
            idx = pd.MultiIndex.from_arrays([stamps, ['A'] * len(stamps)], names=['timestamp', 'id'])
            res = monthly_return_matrix(pd.Series(0.001, index=idx))
            self.assertEqual(list(res.columns), MONTHS)
            covered = {(t.year, t.strftime('%b')) for t in stamps}
            for (year, _), row in res.iterrows():
                for month, value in row.items():
                    self.assertEqual(np.isnan(value), (year, month) not in covered, (year, month))


class TestRollingSharpe(WorkerShapedTest):

    def test_default_reproduces_previous_formula_exactly(self):
        res = rolling_sharpe(self.returns)
        for id in IDS:
            clean = self.clean(id)
            previous = (clean.rolling(14).mean() / clean.rolling(14).std() * np.sqrt(252)).dropna()
            got = per_id(res, id)
            pd.testing.assert_index_equal(got.index, previous.index)
            np.testing.assert_array_equal(got.to_numpy(), previous.to_numpy())

    def test_risk_free_rate(self):
        res = rolling_sharpe(self.returns, rolling_period=20, periods_per_year=252, annualize=True, risk_free_rate=0.04)
        rf = 1.04 ** (1 / 252) - 1
        for id in IDS:
            excess = self.clean(id) - rf
            expected = (excess.rolling(20).mean() / excess.rolling(20).std() * np.sqrt(252)).dropna()
            self.assert_close(per_id(res, id), expected, id)
        self.assertTrue((res < rolling_sharpe(self.returns, rolling_period=20)).all())

    def test_not_annualized(self):
        res = rolling_sharpe(self.returns, annualize=False)
        self.assert_close(res * np.sqrt(252), rolling_sharpe(self.returns))


class TestRollingSortino(WorkerShapedTest):

    @staticmethod
    def previous_formula(returns, window):
        downside = returns.rolling(window).apply(lambda x: (x.values[x.values < 0] ** 2).sum()) / window
        return returns.rolling(window).mean() / np.sqrt(downside) * np.sqrt(252)

    def test_default_reproduces_previous_formula_exactly(self):
        res = rolling_sortino(self.returns)
        for id in IDS:
            previous = self.previous_formula(self.clean(id), 14).dropna()
            got = per_id(res, id)
            pd.testing.assert_index_equal(got.index, previous.index)
            np.testing.assert_array_equal(got.to_numpy(), previous.to_numpy())

    def test_risk_free_rate(self):
        res = rolling_sortino(self.returns, risk_free_rate=0.04)
        rf = 1.04 ** (1 / 252) - 1
        for id in IDS:
            self.assert_close(per_id(res, id), self.previous_formula(self.clean(id) - rf, 14).dropna(), id)

    def test_window_without_losses(self):
        returns = self.returns_frame.copy()
        returns.iloc[20:40, 0] = 0.001
        res = rolling_sortino(worker_series(returns))
        self.assertFalse(np.isinf(res).any())
        aaa = per_id(res, 'AAA')
        # the windows that end at periods 33 to 39 hold only gains: no downside deviation, no ratio
        for i in range(33, 40):
            self.assertNotIn(returns.index[i].tz_localize('UTC'), aaa.index)
        self.assertIn(returns.index[45].tz_localize('UTC'), aaa.index)


class TestRollingVolatility(WorkerShapedTest):

    def test_per_id(self):
        res = rolling_volatility(self.returns, rolling_period=10, periods_per_year=52)
        pd.testing.assert_index_equal(res.index, self.returns.index)
        for id in IDS:
            clean = self.clean(id)
            self.assert_close(per_id(res, id), (clean.rolling(10).std() * np.sqrt(52)).dropna(), id)


class TestRollingGaps(WorkerShapedTest):
    '''A stock beside a crypto, as series.merge gives them: the stocks have NaN every weekend'''

    def setUp(self):
        super().setUp()
        days = pd.date_range('2024-01-01', periods=120, freq='D')
        frame = pd.DataFrame(np.random.default_rng(0).normal(0.0005, 0.01, (len(days), 3)), index=days,
                             columns=['BTC-USD', 'AAPL', 'MSFT'])
        frame.loc[days.weekday >= 5, ['AAPL', 'MSFT']] = np.nan
        self.frame = frame
        self.merged = worker_series(frame)

    def alone(self, id):
        return worker_series(self.frame[[id]].dropna())

    def test_each_id_gets_its_own_values(self):
        for brick in (rolling_sharpe, rolling_sortino, rolling_volatility):
            res = brick(self.merged)
            for id in self.frame.columns:
                expected = per_id(brick(self.alone(id)), id)
                self.assertGreater(len(expected), 50)
                got = per_id(res, id)
                pd.testing.assert_index_equal(got.index, expected.index)
                np.testing.assert_array_equal(got.to_numpy(), expected.to_numpy())

    def test_volatility_keeps_the_index(self):
        res = rolling_volatility(self.merged)
        pd.testing.assert_index_equal(res.index, self.merged.index)
        weekend = res.xs('AAPL', level='id')[[t.weekday() >= 5 for t in res.xs('AAPL', level='id').index]]
        self.assertTrue(weekend.isna().all())

    def test_returns_math_keeps_the_index_of_one_series(self):
        aapl = self.frame['AAPL']
        for rolling in (retmath.rolling_sharpe, retmath.rolling_sortino, retmath.rolling_volatility):
            res = rolling(aapl)
            pd.testing.assert_index_equal(res.index, aapl.index)
            pd.testing.assert_series_equal(res.dropna(), rolling(aapl.dropna()).dropna())


class TestRollingBeta(WorkerShapedTest):

    def expected(self, main, regressor, window):
        pair = pd.concat([self.clean(main), self.clean(regressor)], axis=1, join='inner').dropna()
        y, x = pair.iloc[:, 0], pair.iloc[:, 1]
        return (y.rolling(window).cov(x) / x.rolling(window).var()).dropna()

    def test_matches_rolling_cov_over_var_on_ragged_ids(self):
        for main, regressor in (('VOD.L', 'AAA'), ('AAA', 'VOD.L'), ('BBB', 'AAA')):
            res = rolling_beta(self.returns, main=main, regressor=regressor, rolling_period=20)
            self.assertEqual(list(res.index.names), ['timestamp', 'id'])
            self.assertEqual(set(res.index.get_level_values('id')), {main})
            got = per_id(res, main)
            expected = self.expected(main, regressor, 20)
            pd.testing.assert_index_equal(got.index, expected.index)
            self.assert_close(got, expected, f'{main} on {regressor}')

    def test_same_result_without_padding(self):
        padded = rolling_beta(self.returns, main='VOD.L', regressor='AAA')
        unpadded = rolling_beta(self.returns.dropna(), main='VOD.L', regressor='AAA')
        pd.testing.assert_series_equal(padded, unpadded)

    def test_beta_of_a_scaled_series(self):
        returns = self.returns_frame.copy()
        returns['BBB'] = 2 * returns['AAA']
        res = rolling_beta(worker_series(returns), main='BBB', regressor='AAA')
        self.assert_close(res, np.full(len(res), 2.0))

    def test_unknown_id(self):
        with self.assertRaises(ValueError):
            rolling_beta(self.returns, main='ZZZ', regressor='AAA')


class TestVolatilityMatchedReturns(WorkerShapedTest):

    def check(self, returns, main, benchmark):
        res = volatility_matched_returns(returns, main=main, benchmark=benchmark)
        both = pd.concat([self.clean(main), self.clean(benchmark)], axis=1, join='inner').dropna()
        scale = both.iloc[:, 1].std() / both.iloc[:, 0].std()
        self.assert_close(per_id(res, main), ((1 + self.clean(main) * scale).cumprod() - 1) * 100, main)
        self.assert_close(per_id(res, benchmark), ((1 + self.clean(benchmark)).cumprod() - 1) * 100, benchmark)
        self.assertEqual(set(res.index.get_level_values('id')), {main, benchmark})

    def test_per_id(self):
        self.check(self.returns, 'BBB', 'AAA')

    def test_benchmark_without_some_of_main_dates(self):
        # without the worker's padding, the benchmark lacks VOD.L's first dates
        self.check(self.returns.dropna(), 'AAA', 'VOD.L')
        self.check(self.returns, 'AAA', 'VOD.L')
        self.check(self.returns, 'VOD.L', 'AAA')


class TestFixturesAndInputs(WorkerShapedTest):

    def test_fixtures(self):
        for name in BRICKS:
            module = importlib.import_module(f'examples.performance.{name}')
            res = module.handle(**module.input_fixtures)
            self.assertGreater(len(res), 0, name)
            self.assertIn('Returns:', module.handle.__doc__, name)

    def test_inputs_are_not_changed(self):
        calls = {
            'pct_change': dict(ts=self.prices),
            'distribution': dict(returns=self.returns, id='VOD.L'),
            'monthly_return_matrix': dict(returns_ts=self.returns),
            'rolling_beta': dict(returns=self.returns, main='VOD.L', regressor='AAA'),
            'volatility_matched_returns': dict(returns=self.returns, main='VOD.L', benchmark='AAA'),
        }
        for name in BRICKS:
            module = importlib.import_module(f'examples.performance.{name}')
            kwargs = calls.get(name, dict(returns=self.returns))
            before = {k: v.copy() for k, v in kwargs.items() if isinstance(v, pd.Series)}
            module.handle(**kwargs)
            for key, value in before.items():
                pd.testing.assert_series_equal(kwargs[key], value, obj=f'{name}.{key}')
                self.assertEqual(str(kwargs[key].index.levels[0].dtype), 'datetime64[ns, UTC]', name)


if __name__ == '__main__':
    unittest.main()
