"""The correlation bricks of the samples that show computation, checked against values
worked out by hand on small tables and against the made-up basket's factor model: stocks of a
sector move together more than with the others, and the stress makes every stock move with the
others more."""
import datetime
import math
import unittest

import numpy as np
import pandas as pd
from scipy import stats as scipy_stats

from examples.feeds.mock import sector_prices
from examples.performance.pct_change import handle as pct_change
from examples.stats import (average_correlation, correlation_history, correlation_pairs, correlation_significance,
                            hierarchical_order, pair_correlation, rolling_betas, significant_correlations)
from examples.tests.test_stats import with_gaps, worker_ts

DAYS = pd.bdate_range('2025-01-06', periods=5)
# By hand: x and y's deviations from their means (3 and 4) are (-2, -1, 0, 1, 2) and (-2, 0, 1, 0, 1),
# so Pearson's r is 6 / sqrt(10 * 6) = 0.774597
X = [1.0, 2.0, 3.0, 4.0, 5.0]
Y = [2.0, 4.0, 5.0, 4.0, 5.0]
Z = [5.0, 3.0, 4.0, 1.0, 2.0]


def table(rows, ids):
    return pd.DataFrame(rows, index=pd.Index(ids, name='id'), columns=ids)


class TestSectorPrices(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.basket = sector_prices.handle(start_date=datetime.date(2024, 1, 1))
        cls.returns = pct_change(cls.basket['prices']).unstack()

    def test_the_basket(self):
        prices, sectors = self.basket['prices'], self.basket['sectors']
        ids = list(dict.fromkeys(prices.index.get_level_values('id')))
        self.assertEqual(ids[:4], ['BNK1', 'BNK2', 'BNK3', 'NRG1'])
        self.assertEqual(len(ids), 18)
        self.assertEqual(sectors['id'].tolist(), ids)
        self.assertEqual(sectors['sector'].value_counts().tolist(), [3] * 6)
        days = prices.index.get_level_values('timestamp').unique()
        self.assertEqual((days[0], days[-1]), (pd.Timestamp('2024-01-01', tz='UTC'), pd.Timestamp('2025-12-31', tz='UTC')))
        self.assertTrue((days.dayofweek < 5).all())
        self.assertTrue((prices > 0).all())

    def test_a_days_prices_dont_depend_on_the_range_or_the_basket(self):
        day = pd.Timestamp('2025-01-31', tz='UTC')
        short = sector_prices.handle(5, datetime.date(2025, 1, 1), datetime.date(2025, 1, 31))
        self.assertEqual(short['prices'].index.get_level_values('id').nunique(), 30)
        for id in ('BNK1', 'GLD3'):
            self.assertEqual(short['prices'][(day, id)], self.basket['prices'][(day, id)])
        other = sector_prices.handle(seed=7)['prices']
        self.assertNotEqual(other[(day, 'BNK1')], self.basket['prices'][(day, 'BNK1')])

    def test_a_sectors_stocks_move_together(self):
        correlation = self.returns.corr()
        sector = {id: id[:3] for id in correlation.columns}
        same = [correlation.loc[a, b] for a in sector for b in sector if a < b and sector[a] == sector[b]]
        others = [correlation.loc[a, b] for a in sector for b in sector if sector[a] != sector[b]]
        self.assertGreater(np.mean(same), np.mean(others) + 0.2)
        # Gold miners hardly move with the market
        gold = correlation.loc[[i for i in sector if sector[i] == 'GLD'], [i for i in sector if sector[i] != 'GLD']]
        self.assertLess(gold.abs().to_numpy().mean(), 0.1)

    def test_the_stress_makes_stocks_move_together(self):
        def mean_correlation(returns):
            correlation = returns.drop(columns=[c for c in returns.columns if c.startswith('GLD')]).corr().to_numpy()
            return correlation[np.triu_indices(len(correlation), 1)].mean()
        stress = mean_correlation(self.returns.loc['2025-03-04':'2025-06-30'])
        calm = mean_correlation(self.returns.loc['2024-01-01':'2025-02-28'])
        self.assertGreater(stress, calm + 0.2)

    def test_the_whole_span_by_default(self):
        days = sector_prices.handle(1)['prices'].index.get_level_values('timestamp').unique()
        self.assertEqual((days[0], days[-1]), (pd.Timestamp('2023-01-02', tz='UTC'), pd.Timestamp('2025-12-31', tz='UTC')))

    def test_errors(self):
        with self.assertRaisesRegex(ValueError, 'from 1 to 10'):
            sector_prices.handle(0)
        with self.assertRaisesRegex(ValueError, 'no days'):
            sector_prices.handle(3, datetime.date(2026, 1, 1), datetime.date(2026, 2, 1))


class TestCorrelationSignificance(unittest.TestCase):

    def returns(self):
        return worker_ts({'x': X, 'y': Y, 'z': Z}, DAYS)

    def test_pearson_by_hand(self):
        result = correlation_significance.handle(self.returns())
        r = 6 / math.sqrt(60)
        self.assertAlmostEqual(result['correlation'].loc['x', 'y'], r)
        self.assertAlmostEqual(result['correlation'].loc['y', 'x'], r)
        # Its p-value from the t statistic r sqrt(n - 2) / sqrt(1 - r²), with n - 2 = 3 degrees of freedom
        t = r * math.sqrt(3) / math.sqrt(1 - r ** 2)
        self.assertAlmostEqual(result['p_values'].loc['x', 'y'], 2 * scipy_stats.t.sf(t, 3))
        self.assertEqual(np.diag(result['correlation']).tolist(), [1.0] * 3)
        self.assertEqual(np.diag(result['p_values']).tolist(), [0.0] * 3)
        self.assertEqual(list(result['correlation'].columns), ['x', 'y', 'z'])

    def test_spearman_and_kendall_by_hand(self):
        # x and z's ranks: (1, 2, 3, 4, 5) and (5, 3, 4, 1, 2), so d² sums to 16 + 1 + 1 + 9 + 9 = 36
        # and Spearman's rho is 1 - 6 * 36 / (5 * 24) = -0.8
        spearman = correlation_significance.handle(self.returns(), 'Spearman')
        self.assertAlmostEqual(spearman['correlation'].loc['x', 'z'], -0.8)
        # Of the 10 pairs of days, x and z move the same way on 2, where z goes from 3 to 4 and from
        # 1 to 2, and opposite ways on 8
        kendall = correlation_significance.handle(self.returns(), 'kendall')
        self.assertAlmostEqual(kendall['correlation'].loc['x', 'z'], (2 - 8) / 10)
        self.assertAlmostEqual(kendall['p_values'].loc['x', 'z'], scipy_stats.kendalltau(X, Z).pvalue)

    def test_p_values_match_scipy(self):
        rng = np.random.default_rng(5)
        days = pd.bdate_range('2025-01-06', periods=30)
        common = rng.normal(0, 1, 30)
        columns = {'a': common + rng.normal(0, 1, 30), 'b': common + rng.normal(0, 2, 30), 'c': rng.normal(0, 1, 30)}
        returns = worker_ts({k: with_gaps(v, (3,) if k == 'b' else ()) for k, v in columns.items()}, days)
        for method, test in (('pearson', scipy_stats.pearsonr), ('spearman', scipy_stats.spearmanr),
                             ('kendall', scipy_stats.kendalltau)):
            result = correlation_significance.handle(returns, method)
            for first, second in (('a', 'b'), ('a', 'c'), ('b', 'c')):
                both = [i for i in range(30) if not (i == 3 and 'b' in (first, second))]
                expected = test(columns[first][both], columns[second][both])
                self.assertAlmostEqual(result['correlation'].loc[first, second], expected.statistic, places=12)
                self.assertAlmostEqual(result['p_values'].loc[second, first], expected.pvalue, places=12)

    def test_pairs_use_their_shared_timestamps(self):
        days = pd.bdate_range('2025-01-06', periods=7)
        a, b = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0], [1.0, 3.0, 2.0, 5.0, 4.0, 7.0, 6.0]
        returns = worker_ts({'a': with_gaps(a, (0,)), 'b': with_gaps(b, (6,)), 'c': with_gaps(a, (0, 1, 2, 3, 4))}, days)
        result = correlation_significance.handle(returns)
        self.assertAlmostEqual(result['correlation'].loc['a', 'b'], np.corrcoef(a[1:6], b[1:6])[0, 1])
        # a and c share 2 days, too few
        self.assertTrue(math.isnan(result['correlation'].loc['a', 'c']))
        self.assertTrue(math.isnan(result['p_values'].loc['a', 'c']))

    def test_errors(self):
        with self.assertRaisesRegex(ValueError, 'one of pearson, spearman, kendall'):
            correlation_significance.handle(self.returns(), 'distance')
        with self.assertRaisesRegex(ValueError, 'two ids or more'):
            correlation_significance.handle(worker_ts({'x': X}, DAYS))


class TestOrderingAndFiltering(unittest.TestCase):

    def test_hierarchical_order_puts_blocks_together(self):
        ordered = hierarchical_order.handle(hierarchical_order.input_fixtures['correlation'])
        order = list(ordered.columns)
        self.assertEqual(list(ordered.index), order)
        # BNK1 and BNK2 (0.8) sit side by side, and so do NRG1 and NRG2 (0.7)
        self.assertEqual(abs(order.index('BNK1') - order.index('BNK2')), 1)
        self.assertEqual(abs(order.index('NRG1') - order.index('NRG2')), 1)
        self.assertEqual(ordered.loc['BNK1', 'BNK2'], 0.8)

    def test_hierarchical_order_on_the_basket(self):
        returns = pct_change(sector_prices.handle(start_date=datetime.date(2024, 1, 1))['prices'])
        order = list(hierarchical_order.handle(correlation_significance.handle(returns)['correlation']).columns)
        # Each sector's stocks are next to each other
        sectors = [id[:3] for id in order]
        self.assertEqual(len([s for i, s in enumerate(sectors) if i == 0 or s != sectors[i - 1]]), 6)

    def test_significant_correlations(self):
        result = significant_correlations.handle(**significant_correlations.input_fixtures)
        correlation = result['correlation']
        self.assertEqual(correlation.loc['BNK1', 'BNK2'], 0.9)
        self.assertTrue(math.isnan(correlation.loc['BNK1', 'GLD1']))
        self.assertEqual(np.diag(correlation).tolist(), [1.0] * 3)
        self.assertAlmostEqual(result['share'], 1 / 3)
        # At a level of 0.5, the pair with a p-value of 0.4 is significant too
        self.assertAlmostEqual(significant_correlations.handle(
            significant_correlations.input_fixtures['correlation'],
            significant_correlations.input_fixtures['p_values'], 0.5)['share'], 2 / 3)
        with self.assertRaisesRegex(ValueError, 'above 0 and below 1'):
            significant_correlations.handle(correlation, correlation, 5)

    def test_significance_follows_the_correlations_order(self):
        fixtures = significant_correlations.input_fixtures
        order = ['GLD1', 'BNK2', 'BNK1']
        result = significant_correlations.handle(fixtures['correlation'].loc[order, order], fixtures['p_values'])
        self.assertEqual(list(result['correlation'].columns), order)
        self.assertTrue(math.isnan(result['correlation'].loc['GLD1', 'BNK1']))
        self.assertEqual(result['correlation'].loc['BNK2', 'BNK1'], 0.9)

    def test_correlation_pairs(self):
        correlation = table([[1.0, 0.9, 0.1, -0.5], [0.9, 1.0, -0.2, np.nan], [0.1, -0.2, 1.0, 0.3],
                             [-0.5, np.nan, 0.3, 1.0]], ['a', 'b', 'c', 'd'])
        p_values = correlation.abs().rsub(1).fillna(1)
        pairs = correlation_pairs.handle(correlation, p_values, 2)
        self.assertEqual(pairs.columns.tolist(), ['strength', 'first', 'second', 'correlation', 'p-value'])
        self.assertEqual(pairs[['strength', 'first', 'second']].values.tolist(), [
            ['strongest', 'a', 'b'], ['strongest', 'a', 'd'], ['weakest', 'a', 'c'], ['weakest', 'b', 'c']])
        self.assertEqual(pairs['correlation'].tolist(), [0.9, -0.5, 0.1, -0.2])
        self.assertAlmostEqual(pairs['p-value'][0], 0.1)
        # With few pairs, none is both among the strongest and the weakest
        self.assertEqual(len(correlation_pairs.handle(correlation, p_values, 5)), 5)


class TestPairCorrelation(unittest.TestCase):

    def test_rolling_by_hand(self):
        days = pd.bdate_range('2025-01-06', periods=6)
        a, b = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0], [2.0, 4.0, 5.0, 4.0, 5.0, 7.0]
        result = pair_correlation.handle(worker_ts({'a': a, 'b': b, 'c': a}, days), 'a', 'b', 5)
        lines = result['rolling'].unstack()
        self.assertEqual(lines.columns.tolist(), ['a and b', 'average'])
        # The first window is X and Y's, 0.774597 by hand
        first, second = 6 / math.sqrt(60), np.corrcoef(a[1:], b[1:])[0, 1]
        np.testing.assert_allclose(lines['a and b'], [first, second])
        np.testing.assert_allclose(lines['average'], [(first + second) / 2] * 2)
        self.assertEqual(list(lines.index), [pd.Timestamp(days[4], tz='UTC'), pd.Timestamp(days[5], tz='UTC')])
        self.assertAlmostEqual(result['overall'], np.corrcoef(a, b)[0, 1])

    def test_defaults_and_errors(self):
        fixtures = pair_correlation.input_fixtures
        result = pair_correlation.handle(fixtures['returns'], window=3)
        self.assertEqual(set(result['rolling'].index.get_level_values('id')), {'BNK1 and BNK2', 'average'})
        self.assertTrue(pair_correlation.handle(fixtures['returns'], window=30)['rolling'].empty)
        with self.assertRaisesRegex(KeyError, 'no id'):
            pair_correlation.handle(fixtures['returns'], 'BNK1', 'TEC1')
        with self.assertRaisesRegex(ValueError, 'pick two'):
            pair_correlation.handle(fixtures['returns'], 'BNK1', 'BNK1')
        with self.assertRaisesRegex(ValueError, '3 or more'):
            pair_correlation.handle(fixtures['returns'], window=2)


class TestCorrelationHistory(unittest.TestCase):

    def test_a_stock_beside_a_crypto_skips_the_stocks_weekends(self):
        rng = np.random.default_rng(0)
        days = pd.date_range('2025-01-01', periods=120, freq='D', tz='UTC')
        common = rng.normal(0, 0.01, len(days))
        wide = pd.DataFrame({'BTC': 100 * np.cumprod(1 + common + rng.normal(0, 0.002, len(days))),
                             'STK': 100 * np.cumprod(1 + common + rng.normal(0, 0.002, len(days)))}, index=days)
        wide.loc[days.dayofweek >= 5, 'STK'] = np.nan  # the stock doesn't trade at weekends
        # Each from its own previous value, over the days where both have a change
        changes = pd.DataFrame({c: wide[c].dropna().pct_change() for c in wide}, index=days).dropna()
        expected = changes['STK'].rolling(20).corr(changes['BTC']).dropna()
        for ts in (wide.stack(), wide.stack(future_stack=True)):  # without the weekend rows, or with them as NaN
            out = correlation_history.handle(ts.rename_axis(['timestamp', 'id']), 'STK', window=20)['correlation']
            self.assertEqual(set(out.index.get_level_values('id')), {'BTC'})
            stamps = pd.DatetimeIndex(out.index.get_level_values('timestamp'))
            self.assertFalse((stamps.dayofweek >= 5).any())
            pd.testing.assert_index_equal(stamps, expected.index, check_names=False)
            np.testing.assert_allclose(out.to_numpy(), expected.to_numpy(), rtol=1e-10)
            self.assertAlmostEqual(out.iloc[-1], 0.78, places=2)
            # The crypto's own history keeps its weekends
            btc = correlation_history.handle(ts.rename_axis(['timestamp', 'id']), 'BTC', window=20)
            self.assertEqual(len(btc['history']), len(days))
            np.testing.assert_allclose(btc['correlation'].to_numpy(), expected.to_numpy(), rtol=1e-10)


class TestSeriesThatDontMove(unittest.TestCase):
    '''A window where a series doesn't move has no correlation or beta, rather than one made of rounding noise.'''

    def setUp(self):
        rng = np.random.default_rng(3)
        self.days = pd.bdate_range('2025-01-06', periods=60)
        self.a = rng.normal(0, 0.01, len(self.days))
        self.b = 0.8 * self.a + rng.normal(0, 0.006, len(self.days))
        # Exactly 0.01 for the first 15 days, then moving: the windows that end before day 19 don't move
        self.k = np.r_[np.full(15, 0.01), rng.normal(0, 0.01, len(self.days) - 15)]
        # A balance accruing a fixed rate: its returns are equal up to rounding
        self.balance = 100 * 1.0002 ** np.arange(len(self.days))

    def returns(self, columns):
        return worker_ts({id: list(values) for id, values in columns.items()}, self.days)

    def test_average_correlation_leaves_out_the_still_windows(self):
        window = 5
        for gap in (False, True):  # every pair at once, and each pair over its own timestamps
            k = self.k.copy()
            if gap:
                k[-1] = np.nan
            result = average_correlation.handle(self.returns({'A': self.a, 'B': self.b, 'K': k}), window)
            values = result.droplevel('id')
            self.assertTrue(np.isfinite(values).all(), msg=f'gap={gap}')
            self.assertTrue(values.between(-1, 1).all(), msg=f'gap={gap}')
            # While K's window doesn't move, the average is A and B's correlation alone
            for end in range(window, 16):
                expected = np.corrcoef(self.a[end - window:end], self.b[end - window:end])[0, 1]
                self.assertAlmostEqual(values.iloc[end - window], expected, msg=f'gap={gap} end={end}')

    def test_pair_correlation_leaves_out_the_still_windows(self):
        result = pair_correlation.handle(self.returns({'A': self.a, 'K': self.k}), 'A', 'K', 5)
        lines = result['rolling'].unstack()
        self.assertTrue(np.isfinite(lines.to_numpy()).all())
        # The first window that moves is the one that ends on day 16, the first day K moves
        self.assertEqual(lines.index[0], pd.Timestamp(self.days[15], tz='UTC'))
        self.assertEqual(len(lines), len(self.days) - 15)
        balance = pct_change(self.returns({'A': 100 * np.cumprod(1 + self.a), 'BAL': self.balance}))
        result = pair_correlation.handle(balance, 'A', 'BAL', 20)
        self.assertTrue(result['rolling'].empty)
        self.assertTrue(math.isnan(result['overall']))

    def test_correlation_history_leaves_out_a_fixed_rate(self):
        prices = self.returns({'A': 100 * np.cumprod(1 + self.a), 'B': 100 * np.cumprod(1 + self.b), 'BAL': self.balance})
        correlation = correlation_history.handle(prices, 'A', 20)['correlation']
        self.assertEqual(set(correlation.index.get_level_values('id')), {'B'})

    def test_rolling_betas_has_no_beta_on_a_fixed_rate(self):
        prices = self.returns({'A': 100 * np.cumprod(1 + self.a), 'B': 100 * np.cumprod(1 + self.b), 'BAL': self.balance})
        returns = pct_change(prices)
        dependent = returns[returns.index.get_level_values('id') == 'A']
        regressors = returns[returns.index.get_level_values('id') != 'A']
        betas = rolling_betas.handle(dependent, regressors, 20)
        self.assertEqual(set(betas.index.get_level_values('id')), {'B'})
        with self.assertRaisesRegex(ValueError, 'no beta'):
            rolling_betas.handle(dependent, returns[returns.index.get_level_values('id') == 'BAL'], 20)


if __name__ == '__main__':
    unittest.main()
