"""The regression bricks of the samples that show computation, checked against statsmodels'
and scikit-learn's own numbers, against values worked out by hand on small tables, and against the
Diabetes data's known OLS fit: R² 0.5177 with all ten regressors (Efron et al., 2004)."""
import math
import unittest
import warnings

import numpy as np
import pandas as pd
import sklearn
import statsmodels.api as sm
from scipy import stats as scipy_stats
from sklearn.linear_model import Lasso, Ridge, lasso_path as sklearn_lasso_path
from sklearn.preprocessing import StandardScaler
from statsmodels.stats.diagnostic import het_breuschpagan
from statsmodels.stats.outliers_influence import variance_inflation_factor

from examples.regression import compare_models, diabetes, fit, lasso_path, predict, qq, regularised, residuals, split, vif

LINE = pd.DataFrame({'x': [1.0, 2.0, 3.0, 4.0], 'progression': [3.0, 5.0, 7.0, 9.0]})


class TestData(unittest.TestCase):

    def test_diabetes(self):
        data = diabetes.handle()
        self.assertEqual(data.shape, (442, 11))
        self.assertEqual(list(data.columns[:4]), ['age', 'sex', 'BMI', 'blood pressure'])
        self.assertEqual(data.columns[-1], 'progression')
        self.assertEqual(data.iloc[0].tolist()[:4], [59.0, 2.0, 32.1, 101.0])
        self.assertEqual((data['progression'].min(), data['progression'].max()), (25.0, 346.0))

    def test_split(self):
        data = diabetes.handle()
        sets = split.handle(data)
        self.assertEqual((len(sets['train']), len(sets['test'])), (354, 88))
        self.assertEqual(len(pd.concat([sets['train'], sets['test']]).drop_duplicates()), 442)
        pd.testing.assert_frame_equal(split.handle(data)['test'], sets['test'])
        self.assertFalse(split.handle(data, seed=1)['test'].equals(sets['test']))
        # Each set keeps a row
        self.assertEqual(len(split.handle(LINE, 0.01)['test']), 1)
        self.assertEqual(len(split.handle(LINE, 0.99)['train']), 1)
        with self.assertRaisesRegex(ValueError, 'above 0 and below 1'):
            split.handle(data, 1)


class TestOls(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.data = diabetes.handle()
        cls.x = sm.add_constant(cls.data.drop(columns='progression').to_numpy())
        cls.y = cls.data['progression'].to_numpy()

    def test_the_known_fit(self):
        summary = fit.handle(self.data, robust=False)['summary'].set_index('statistic')['value']
        self.assertAlmostEqual(summary['R²'], 0.5177, places=4)
        self.assertAlmostEqual(summary['adjusted R²'], 0.5066, places=4)
        self.assertAlmostEqual(summary['F'], 46.27, places=2)
        self.assertEqual(summary['observations'], 442)

    def test_statsmodels_numbers(self):
        for robust, cov_type in ((False, 'nonrobust'), (True, 'HC3')):
            expected = sm.OLS(self.y, self.x).fit(cov_type=cov_type)
            result = fit.handle(self.data, robust=robust)
            table = result['coefficients']
            self.assertEqual(table['term'].tolist()[:3], ['intercept', 'age', 'sex'])
            np.testing.assert_allclose(table['coefficient'], expected.params)
            np.testing.assert_allclose(table['std error'], expected.bse)
            np.testing.assert_allclose(table['t'], expected.tvalues)
            np.testing.assert_allclose(table['p-value'], expected.pvalues)
            np.testing.assert_allclose(table[['low', 'high']], expected.conf_int(0.05))
            f = result['summary'].set_index('statistic')['value'].iloc[3]
            self.assertAlmostEqual(f, float(np.squeeze(expected.fvalue)))
        # HC3's errors differ from the classic ones
        self.assertNotAlmostEqual(fit.handle(self.data)['coefficients']['std error'][3],
                                  fit.handle(self.data, robust=False)['coefficients']['std error'][3])

    def test_a_line_by_hand(self):
        table = fit.handle(LINE.assign(z=[0.0, 1.0, 0.0, 2.0]), regressors=['x'], robust=False)['coefficients']
        np.testing.assert_allclose(table['coefficient'], [1.0, 2.0], atol=1e-12)

    def test_errors(self):
        with self.assertRaisesRegex(ValueError, 'one of OLS, Ridge, Lasso'):
            fit.handle(self.data, model='forest')
        with self.assertRaisesRegex(ValueError, "no column 'weight'"):
            fit.handle(self.data, regressors=['weight'])
        with self.assertRaisesRegex(ValueError, 'the target'):
            fit.handle(self.data, regressors=['BMI', 'progression'])
        with self.assertRaisesRegex(ValueError, 'needs 3 or more'):
            fit.handle(LINE.head(2), regressors=['x'])


class TestRegularised(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.train = split.handle(diabetes.handle())['train']
        cls.x = cls.train.drop(columns='progression')
        cls.z = StandardScaler().fit_transform(cls.x)
        cls.y = cls.train['progression'].to_numpy()

    def test_ridge_and_lasso_match_scikit_learn(self):
        for model, regression in (('Ridge', Ridge(alpha=10)), ('Lasso', Lasso(alpha=2))):
            expected = regression.fit(self.z, self.y)
            result = fit.handle(self.train, model=model, alpha=regression.alpha)
            table = result['coefficients']
            slopes = expected.coef_ / self.x.std(ddof=0).to_numpy()
            np.testing.assert_allclose(table['coefficient'][1:], slopes, atol=1e-9)
            self.assertAlmostEqual(table['coefficient'][0], expected.intercept_ - self.x.mean().to_numpy() @ slopes)
            # The same predictions, in the regressors' own units
            np.testing.assert_allclose(table['coefficient'][0] + self.x.to_numpy() @ table['coefficient'][1:].to_numpy(),
                                       expected.predict(self.z))
            self.assertEqual(list(table.columns), ['term', 'coefficient'])

    def test_cross_validated_alpha(self):
        summary = fit.handle(self.train, model='lasso')['summary'].set_index('statistic')['value']
        self.assertGreater(summary['alpha'], 0)
        self.assertLess(summary['regressors kept'], 10)
        ridge = fit.handle(self.train, model='Ridge')['summary'].set_index('statistic')['value']
        self.assertEqual(ridge['regressors kept'], 10)

    def test_cross_validated_alpha_needs_a_row_for_each_fold(self):
        train = fit.input_fixtures['train']
        for model in ('Ridge', 'Lasso'):
            with self.assertRaisesRegex(ValueError, r'^fit: .*5 rows or more; there are 4\. Give an alpha'):
                fit.handle(train.iloc[:4], regressors=['BMI', 'blood pressure'], model=model)
            # With an alpha given, 4 rows fit
            fit.handle(train.iloc[:4], regressors=['BMI', 'blood pressure'], model=model, alpha=1.0)
        with self.assertRaisesRegex(ValueError, r'^compare_models: .*5 rows or more; there are 4\.$'):
            compare_models.handle(compare_models.input_fixtures['train'].iloc[:4])
        compare_models.handle(compare_models.input_fixtures['train'].iloc[:5])

    def test_compare_models(self):
        table = compare_models.handle(self.train)
        self.assertEqual(list(table.columns), ['OLS', 'Ridge', 'Lasso'])
        self.assertEqual(table.index.name, 'regressor')
        # OLS on standardised regressors: each coefficient is the unstandardised one times its regressor's spread
        ols = fit.handle(self.train, robust=False)['coefficients']['coefficient'][1:].to_numpy()
        np.testing.assert_allclose(table['OLS'], ols * self.x.std(ddof=0).to_numpy())
        # The penalties shrink the coefficients as a whole, and Lasso drops some
        self.assertLess(np.abs(table['Ridge']).sum(), np.abs(table['OLS']).sum())
        self.assertGreater((table['Lasso'] == 0).sum(), 0)

    def test_compare_models_gives_a_constant_regressor_0(self):
        # 0.3, ten times, has a computed spread of about 6e-17, not 0
        train = compare_models.input_fixtures['train'].assign(same=[0.3] * 10)
        self.assertEqual(compare_models.handle(train).loc['same'].tolist(), [0.0, 0.0, 0.0])

    def test_lasso_path(self):
        path = lasso_path.handle(self.train)
        self.assertEqual(path.shape, (10, 10))
        alphas = [float(name.split()[1]) for name in path.columns]
        self.assertEqual(alphas, sorted(alphas))
        # At the largest alpha, Lasso has dropped every regressor, and the number it keeps only falls
        self.assertTrue((path.iloc[:, -1] == 0).all())
        kept = (path != 0).sum().to_numpy()
        self.assertTrue((np.diff(kept) <= 0).all())
        # BMI is the last one it drops
        self.assertEqual(path.iloc[:, -2].abs().idxmax(), 'BMI')
        with self.assertRaisesRegex(ValueError, 'from 2 to 30'):
            lasso_path.handle(self.train, steps=1)

    def test_lasso_path_is_scikit_learns_default_path(self):
        # scikit-learn takes the number of alphas as n_alphas before 1.9 and as alphas from 1.9;
        # the brick gives the grid itself, which must be the one scikit-learn builds
        version = tuple(int(part) for part in sklearn.__version__.split('.')[:2])
        count = 'alphas' if version >= (1, 9) else 'n_alphas'
        z, _, _ = regularised.standardise(self.x)
        centred = self.y - self.y.mean()
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', FutureWarning)
            alphas, coefficients, _ = sklearn_lasso_path(z, centred, eps=1e-3, **{count: 12})
        np.testing.assert_allclose(lasso_path.alpha_grid(z, centred, 12), alphas, rtol=1e-12)
        with warnings.catch_warnings():
            warnings.simplefilter('error', FutureWarning)
            path = lasso_path.handle(self.train, steps=12)
        np.testing.assert_allclose(path.to_numpy(), coefficients[:, ::-1] + 0.0, rtol=1e-9, atol=1e-12)

    def test_lasso_path_of_a_constant_target(self):
        # Nothing to explain: the largest alpha is 0, and every coefficient is 0 at every step
        path = lasso_path.handle(self.train.assign(progression=100.0), steps=3)
        self.assertEqual(path.shape, (10, 3))
        self.assertTrue((path == 0).all().all())


class TestDiagnostics(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.sets = split.handle(diabetes.handle())
        cls.model = fit.handle(cls.sets['train'])['coefficients']

    def test_predict_by_hand(self):
        coefficients = pd.DataFrame({'term': ['intercept', 'x'], 'coefficient': [1.0, 2.0]})
        test = LINE.assign(progression=[3.0, 5.0, 8.0, 8.0])
        result = predict.handle(coefficients, test)
        self.assertEqual(result['predicted'].tolist(), [3.0, 5.0, 7.0, 9.0])
        self.assertEqual(result['actual'].tolist(), [3.0, 5.0, 8.0, 8.0])
        self.assertEqual(result['perfect'].tolist(), result['actual'].tolist())
        self.assertEqual(result['predicted'].index.get_level_values('id').unique().tolist(), ['predicted'])
        self.assertTrue(result['actual'].index.get_level_values('timestamp')
                        .equals(result['predicted'].index.get_level_values('timestamp')))
        # By hand: the errors' squares sum to 2 and the deviations' from the mean of 6 to 18
        self.assertAlmostEqual(result['r_squared'], 1 - 2 / 18)

    def test_test_r_squared(self):
        result = predict.handle(self.model, self.sets['test'])
        self.assertAlmostEqual(result['r_squared'], 0.5226, places=4)
        self.assertEqual(len(result['actual']), 88)

    def test_vif_matches_statsmodels(self):
        x = self.sets['train'].drop(columns='progression')
        with_constant = sm.add_constant(x.to_numpy())
        expected = {name: variance_inflation_factor(with_constant, j + 1) for j, name in enumerate(x.columns)}
        table = vif.handle(self.sets['train'])
        self.assertEqual(table['regressor'][0], 'cholesterol')
        for name, value in zip(table['regressor'], table['VIF']):
            self.assertAlmostEqual(value, expected[name], places=6)
        self.assertEqual(vif.handle(LINE)['VIF'].tolist(), [1.0])

    def test_vif_of_a_constant_or_an_exact_regressor(self):
        train = vif.input_fixtures['train']
        # 0.7 in every row: its spread rounds to about 1e-17, not 0, which once gave a VIF of 0.02
        table = vif.handle(train.assign(k=0.7)).set_index('regressor')['VIF']
        self.assertTrue(np.isnan(table['k']))
        self.assertEqual(list(table.index)[-1], 'k')
        self.assertTrue((table.drop('k') >= 1).all())
        # A linear function of LDL: its residual rounds to about 1e-30, which once gave a VIF of 1e30
        table = vif.handle(train.assign(LDL2=train['LDL'] * 0.1 + 3)).set_index('regressor')['VIF']
        self.assertEqual(table['LDL2'], float('inf'))
        self.assertEqual(table['LDL'], float('inf'))
        self.assertTrue(np.isfinite(table['BMI']))

    def test_residuals_and_breusch_pagan(self):
        result = residuals.handle(self.model, self.sets['train'])
        train = self.sets['train']
        ols = sm.OLS(train['progression'].to_numpy(), sm.add_constant(train.drop(columns='progression').to_numpy())).fit()
        np.testing.assert_allclose(result['residuals'].to_numpy(), ols.resid)
        np.testing.assert_allclose(result['fitted'].to_numpy(), ols.fittedvalues)
        self.assertEqual(set(result['zero']), {0.0})
        lm, p, _, _ = het_breuschpagan(ols.resid, ols.model.exog)
        tests = result['tests'].set_index('test')
        self.assertAlmostEqual(tests['statistic'].iloc[0], lm)
        self.assertAlmostEqual(tests['p-value'].iloc[0], p)
        jarque_bera = scipy_stats.jarque_bera(ols.resid)
        self.assertAlmostEqual(tests['p-value'].iloc[1], jarque_bera.pvalue)

    def test_qq(self):
        values = pd.Series([-1.2, 0.4, 2.5, -0.3, 0.1, -0.8, 1.1])
        result = qq.handle(values)
        z = (values - values.mean()) / values.std()
        (quantiles, ordered), _ = scipy_stats.probplot(z)
        np.testing.assert_allclose(result['theoretical'], quantiles)
        np.testing.assert_allclose(result['ordered'], sorted(z))
        np.testing.assert_allclose(result['line'], quantiles)
        # Symmetric about 0, with the middle one at 0
        self.assertAlmostEqual(result['theoretical'].iloc[3], 0)
        self.assertAlmostEqual(result['theoretical'].iloc[0], -result['theoretical'].iloc[-1])
        with self.assertRaisesRegex(ValueError, '3 or more'):
            qq.handle(pd.Series([1.0, math.nan]))

    def test_qq_gives_equal_residuals_z_scores_of_0(self):
        # 0.7, seven times, has a computed spread of about 1e-16, not 0
        result = qq.handle(pd.Series([0.7] * 7))
        self.assertEqual(result['ordered'].tolist(), [0.0] * 7)


if __name__ == '__main__':
    unittest.main()
