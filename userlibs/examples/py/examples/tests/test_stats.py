import unittest

import pandas as pd
import numpy as np
from scipy import stats as scipy_stats

from examples.stats.correlation_matrix import handle as handle_correlation_matrix
from examples.stats.ols import handle as handle_beta
from examples.stats.rolling_betas import handle as handle_rolling_betas
from examples.stats.zscore import handle as handle_zscore
from examples.performance.pct_change import handle as pct_change


def worker_ts(columns, dates):
    '''
    A timeseries shaped the way faasd-worker delivers it to a brick.

    columns maps each key, an id or an (id, field) tuple, to one value per date, with None
    where that series has no value. As the worker does, the result has a row for every
    combination of timestamp, id (and field), NaN where there is no value, and a timestamp
    level that is a UTC DatetimeIndex in nanoseconds.
    '''
    three_levels = isinstance(next(iter(columns)), tuple)
    timestamps = [pd.Timestamp(day, tz='UTC') for day in dates]
    lookup = {}
    for key, values in columns.items():
        for timestamp, value in zip(timestamps, values):
            lookup[(timestamp,) + (key if three_levels else (key,))] = value
    if three_levels:
        names = ['timestamp', 'id', 'field']
        levels = [sorted({key[0] for key in columns}), sorted({key[1] for key in columns})]
    else:
        names = ['timestamp', 'id']
        levels = [sorted(columns)]
    index = pd.MultiIndex.from_product([pd.DatetimeIndex(timestamps).as_unit('ns')] + levels, names=names)
    values = [np.nan if lookup.get(row) is None else float(lookup[row]) for row in index]
    return pd.Series(values, index=index)


def with_gaps(values, missing):
    '''values as a list, with None at the positions in missing.'''
    return [None if i in missing else float(v) for i, v in enumerate(values)]


def present(values):
    '''Mask of the positions in a list made by with_gaps that hold a value.'''
    return np.array([v is not None for v in values])


def ols_reference(x, y):
    '''alpha, beta, their t-stats and two-sided p-values, and R², from the OLS formulas.'''
    n = len(x)
    design = np.column_stack([np.ones(n), x])
    coef, *_ = np.linalg.lstsq(design, y, rcond=None)
    residuals = y - design @ coef
    s2 = residuals @ residuals / (n - 2)
    stderr = np.sqrt(np.diag(s2 * np.linalg.inv(design.T @ design)))
    t = coef / stderr
    p = 2 * scipy_stats.t.sf(np.abs(t), n - 2)
    r2 = 1 - residuals @ residuals / np.sum((y - y.mean()) ** 2)
    return {'alpha': coef[0], 'beta': coef[1], 't_stat': t[0], 'p_value': p[0],
            'beta_t_stat': t[1], 'beta_p_value': p[1], 'r_squared': r2}


class TestZscoreWorkerShaped(unittest.TestCase):

    def setUp(self):
        rng = np.random.default_rng(7)
        self.dates = pd.bdate_range('2024-03-01', periods=30)
        self.bars = {}
        for i, ticker in enumerate(['AAA', 'BBB', 'VOD.L']):
            close = 100.0 * (i + 1) * np.exp(np.cumsum(rng.normal(0, 0.01, 30)))
            open_ = close * np.exp(rng.normal(0, 0.005, 30))
            self.bars[ticker] = {
                'open': with_gaps(open_, ()), 'close': with_gaps(close, ()),
                'high': with_gaps(np.maximum(open_, close) * 1.01, ()),
                'low': with_gaps(np.minimum(open_, close) * 0.99, ()),
            }
        # VOD.L starts 3 bars late and misses an open; BBB misses its last close
        for field in ('open', 'high', 'low', 'close'):
            self.bars['VOD.L'][field][:3] = [None] * 3
        self.bars['VOD.L']['open'][10] = None
        self.bars['BBB']['close'][-1] = None

    def two_level(self):
        return worker_ts({f'{t}.{f}': v for t, fields in self.bars.items() for f, v in fields.items()}, self.dates)

    def three_level(self):
        return worker_ts({(t, f): v for t, fields in self.bars.items() for f, v in fields.items()}, self.dates)

    def test_each_ticker_against_its_complete_bars(self):
        df = handle_zscore(self.two_level())
        self.assertEqual(list(df.index.names), ['Date', 'Ticker'])
        self.assertEqual(list(df.columns), ['Close', 'Daily Change', 'Z-Score', 'Latest Prices', 'Latest Change'])
        self.assertEqual(list(df.index.get_level_values('Ticker')), ['AAA', 'BBB', 'VOD.L'])
        for ticker, fields in self.bars.items():
            complete = present(fields['open']) & present(fields['close'])
            close = np.array(fields['close'], dtype=float)[complete]
            change = close - np.array(fields['open'], dtype=float)[complete]
            row = df.xs(ticker, level='Ticker').iloc[0]
            date = df.xs(ticker, level='Ticker').index[0]
            self.assertEqual(date, pd.Timestamp(self.dates[complete][-1], tz='UTC'))
            self.assertAlmostEqual(row['Close'], close[-1], places=9)
            self.assertAlmostEqual(row['Daily Change'], change[-1], places=9)
            self.assertTrue(np.isfinite(row['Z-Score']))
            self.assertAlmostEqual(row['Z-Score'], (change[-1] - change.mean()) / change.std(), places=9)
            self.assertEqual(row['Latest Prices'], '[' + ','.join(f'{c:.4f}' for c in close[-5:]) + ']')
            pct = (close[1:] / close[:-1] - 1) * 100
            self.assertEqual(row['Latest Change'], '[' + ','.join(f'{c:.4f}' for c in pct[-5:]) + ']')

    def test_three_level_input_gives_the_same_table(self):
        pd.testing.assert_frame_equal(handle_zscore(self.three_level()), handle_zscore(self.two_level()))

    def test_input_is_not_changed(self):
        ts = self.two_level()
        before = ts.copy()
        handle_zscore(ts)
        pd.testing.assert_series_equal(ts, before)
        self.assertEqual(list(ts.index.names), ['timestamp', 'id'])

    def test_missing_open_field_is_an_error(self):
        ts = self.two_level()
        ts = ts[~ts.index.get_level_values('id').str.endswith('.open')]
        with self.assertRaisesRegex(ValueError, 'open'):
            handle_zscore(ts)


class TestOlsWorkerShaped(unittest.TestCase):

    def setUp(self):
        rng = np.random.default_rng(11)
        n = 60
        self.dates = pd.bdate_range('2024-01-02', periods=n)
        # x drifts up 0.3% a day, so a t-test on the mean residual would differ from alpha's
        self.x = rng.normal(0.003, 0.02, n)
        self.y = 0.001 + 1.4 * self.x + rng.normal(0, 0.01, n)
        self.x_gaps = with_gaps(self.x, (9, 30))
        self.y_gaps = with_gaps(self.y, (0, 5, 30))

    def returns(self):
        '''One worker-shaped timeseries with both ids, sliced per id as filter_single does.'''
        both = worker_ts({'AAA': self.y_gaps, 'MKT': self.x_gaps}, self.dates)
        ids = both.index.get_level_values('id')
        return both[ids == 'AAA'], both[ids == 'MKT']

    def test_stats_match_ols_formulas_and_drop_missing_rows(self):
        dependent, regressors = self.returns()
        result = handle_beta(dependent, regressors, convert_to_returns=False)
        stats = result['stats']['stats']
        self.assertEqual(list(stats.index), ['alpha', 'beta', 't_stat', 'p_value', 'beta_t_stat', 'beta_p_value', 'r_squared'])
        both = present(self.x_gaps) & present(self.y_gaps)
        expected = ols_reference(self.x[both], self.y[both])
        for name, value in expected.items():
            self.assertAlmostEqual(stats[name], value, places=9, msg=name)
        fit = scipy_stats.linregress(self.x[both], self.y[both])
        self.assertAlmostEqual(stats['t_stat'], fit.intercept / fit.intercept_stderr, places=9)
        self.assertAlmostEqual(stats['beta_p_value'], fit.pvalue, places=9)
        self.assertTrue(np.isfinite(stats.to_numpy()).all())

        timestamps = [pd.Timestamp(d, tz='UTC') for d in self.dates[both]]
        for key, id, values in (('x', 'MKT', self.x), ('y', 'AAA', self.y)):
            out = result[key]
            self.assertEqual(list(out.index.names), ['timestamp', 'id'])
            self.assertEqual(set(out.index.get_level_values('id')), {id})
            self.assertEqual(list(out.index.get_level_values('timestamp')), timestamps)
            np.testing.assert_allclose(out.to_numpy(), values[both])
        estimated = result['estimated_y']
        self.assertEqual(list(estimated.index.names), ['timestamp', 'id'])
        self.assertEqual(set(estimated.index.get_level_values('id')), {'ŷ'})
        np.testing.assert_allclose(estimated.to_numpy(), expected['alpha'] + expected['beta'] * self.x[both])

    def test_prices_become_returns_over_the_previous_available_value(self):
        y_prices = with_gaps(100 * np.cumprod(1 + self.y), (12,))
        x_prices = with_gaps(50 * np.cumprod(1 + self.x), ())
        dependent = worker_ts({'AAA': y_prices}, self.dates)
        regressors = worker_ts({'MKT': x_prices}, self.dates)
        result = handle_beta(dependent, regressors)

        y_kept = np.array(y_prices, dtype=float)[present(y_prices)]
        y_returns = pd.Series(y_kept[1:] / y_kept[:-1] - 1, index=self.dates[present(y_prices)][1:])
        x_returns = pd.Series(self.x[1:], index=self.dates[1:])
        pairs = pd.concat([x_returns, y_returns], axis=1, join='inner')
        self.assertEqual(len(result['x']), len(self.dates) - 2)
        np.testing.assert_allclose(result['x'].to_numpy(), pairs[0].to_numpy())
        np.testing.assert_allclose(result['y'].to_numpy(), pairs[1].to_numpy())
        expected = ols_reference(pairs[0].to_numpy(), pairs[1].to_numpy())
        for name, value in expected.items():
            self.assertAlmostEqual(result['stats']['stats'][name], value, places=9, msg=name)

    def test_three_level_input_keeps_its_index(self):
        dependent = worker_ts({('AAA', 'close'): self.y_gaps}, self.dates)
        regressors = worker_ts({('MKT', 'close'): self.x_gaps}, self.dates)
        result = handle_beta(dependent, regressors, convert_to_returns=False)
        self.assertEqual(list(result['x'].index.names), ['timestamp', 'id', 'field'])
        self.assertEqual(set(result['y'].index.droplevel('timestamp')), {('AAA', 'close')})
        both = present(self.x_gaps) & present(self.y_gaps)
        self.assertAlmostEqual(result['stats']['stats']['beta'], ols_reference(self.x[both], self.y[both])['beta'], places=9)

    def test_inputs_are_not_changed(self):
        dependent, regressors = self.returns()
        before = dependent.copy(), regressors.copy()
        handle_beta(dependent, regressors)
        pd.testing.assert_series_equal(dependent, before[0])
        pd.testing.assert_series_equal(regressors, before[1])

    def test_several_series_in_one_input_is_an_error(self):
        both = worker_ts({'AAA': self.y_gaps, 'BBB': self.y_gaps}, self.dates)
        regressors = worker_ts({'MKT': self.x_gaps}, self.dates)
        with self.assertRaisesRegex(ValueError, 'dependent must hold one series.*AAA, BBB.*filter_single'):
            handle_beta(both, regressors, convert_to_returns=False)

    def test_too_few_shared_timestamps_is_an_error(self):
        dependent = worker_ts({'AAA': [0.01, None, 0.02, None]}, self.dates[:4])
        regressors = worker_ts({'MKT': [0.01, 0.03, None, -0.01]}, self.dates[:4])
        with self.assertRaisesRegex(ValueError, 'at least 3 timestamps'):
            handle_beta(dependent, regressors, convert_to_returns=False)


class TestRollingBetasWorkerShaped(unittest.TestCase):

    def setUp(self):
        rng = np.random.default_rng(5)
        n = 50
        self.window = 10
        self.dates = pd.bdate_range('2024-01-02', periods=n)
        self.regressors = {
            'MKT': with_gaps(rng.normal(0.0005, 0.01, n), ()),
            'BND': with_gaps(rng.normal(0.0001, 0.003, n), (20,)),
            # GLD is ragged: it starts 8 days late and misses a day
            'GLD': with_gaps(rng.normal(0.0002, 0.008, n), set(range(8)) | {33}),
        }
        mkt = np.array(self.regressors['MKT'], dtype=float)
        self.dependent = with_gaps(1.2 * mkt + rng.normal(0, 0.004, n), (40,))

    def reference(self, id):
        '''(timestamps, betas) of one regressor: covariance over variance in each window.'''
        x, y = self.regressors[id], self.dependent
        both = present(x) & present(y)
        xs, ys = np.array(x, dtype=float)[both], np.array(y, dtype=float)[both]
        betas = []
        for end in range(self.window, len(xs) + 1):
            xw, yw = xs[end - self.window:end], ys[end - self.window:end]
            betas.append(np.cov(yw, xw, ddof=1)[0, 1] / np.var(xw, ddof=1))
        return list(self.dates[both][self.window - 1:]), np.array(betas)

    def test_beta_per_regressor_is_rolling_covariance_over_variance(self):
        dependent = worker_ts({'AAA': self.dependent}, self.dates)
        regressors = worker_ts(self.regressors, self.dates)
        betas = handle_rolling_betas(dependent, regressors, window=self.window)
        self.assertEqual(list(betas.index.names), ['timestamp', 'id'])
        self.assertEqual(set(betas.index.get_level_values('id')), {'MKT', 'BND', 'GLD'})
        self.assertFalse(betas.isna().any())
        for id in ('MKT', 'BND', 'GLD'):
            dates, expected = self.reference(id)
            got = betas.xs(id, level='id')
            self.assertEqual(list(got.index), [pd.Timestamp(d, tz='UTC') for d in dates], msg=id)
            np.testing.assert_allclose(got.to_numpy(), expected, rtol=1e-9, err_msg=id)
        # the beta in a window is the slope of an OLS fit over that window
        mkt = betas.xs('MKT', level='id')
        x, y = np.array(self.regressors['MKT'], dtype=float), np.array(self.dependent, dtype=float)
        both = present(self.regressors['MKT']) & present(self.dependent)
        slope = np.polyfit(x[both][-self.window:], y[both][-self.window:], 1)[0]
        self.assertAlmostEqual(mkt.iloc[-1], slope, places=9)
        self.assertAlmostEqual(mkt.mean(), 1.2, delta=0.2)

    def test_three_level_regressors_keep_their_fields(self):
        dependent = worker_ts({('AAA', 'return'): self.dependent}, self.dates)
        regressors = worker_ts({(id, 'return'): v for id, v in self.regressors.items()}, self.dates)
        betas = handle_rolling_betas(dependent, regressors, window=self.window)
        self.assertEqual(list(betas.index.names), ['timestamp', 'id', 'field'])
        np.testing.assert_allclose(betas.xs(('GLD', 'return'), level=('id', 'field')).to_numpy(), self.reference('GLD')[1], rtol=1e-9)

    def test_inputs_are_not_changed(self):
        dependent = worker_ts({'AAA': self.dependent}, self.dates)
        regressors = worker_ts(self.regressors, self.dates)
        before = dependent.copy(), regressors.copy()
        handle_rolling_betas(dependent, regressors, window=self.window)
        pd.testing.assert_series_equal(dependent, before[0])
        pd.testing.assert_series_equal(regressors, before[1])

    def test_bad_inputs_are_errors(self):
        regressors = worker_ts(self.regressors, self.dates)
        with self.assertRaisesRegex(ValueError, 'dependent must hold one series'):
            handle_rolling_betas(regressors, regressors, window=self.window)
        dependent = worker_ts({'AAA': self.dependent}, self.dates)
        with self.assertRaisesRegex(ValueError, 'window must be at least 2'):
            handle_rolling_betas(dependent, regressors, window=1)
        with self.assertRaisesRegex(ValueError, 'no beta'):
            handle_rolling_betas(dependent, regressors, window=len(self.dates) + 1)


class TestCorrelationMatrixWorkerShaped(unittest.TestCase):

    def test_pairs_use_their_shared_timestamps(self):
        rng = np.random.default_rng(3)
        n = 40
        dates = pd.bdate_range('2024-01-02', periods=n)
        mkt = rng.normal(0, 0.01, n)
        columns = {
            'AAA': with_gaps(mkt + rng.normal(0, 0.005, n), ()),
            'BBB': with_gaps(-mkt + rng.normal(0, 0.01, n), (7,)),
            'VOD.L': with_gaps(rng.normal(0, 0.01, n), set(range(5)) | {20}),
        }
        corr = handle_correlation_matrix(worker_ts(columns, dates))
        self.assertEqual(list(corr.index), ['AAA', 'BBB', 'VOD.L'])
        self.assertEqual(list(corr.columns), ['AAA', 'BBB', 'VOD.L'])
        np.testing.assert_allclose(np.diag(corr), 1.0)
        for a, b in (('AAA', 'BBB'), ('AAA', 'VOD.L'), ('BBB', 'VOD.L')):
            both = present(columns[a]) & present(columns[b])
            expected = np.corrcoef(np.array(columns[a], dtype=float)[both], np.array(columns[b], dtype=float)[both])[0, 1]
            self.assertAlmostEqual(corr.loc[a, b], expected, places=9)
            self.assertAlmostEqual(corr.loc[b, a], expected, places=9)
