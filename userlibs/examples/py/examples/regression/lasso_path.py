import numpy as np
import pandas as pd
from sklearn.linear_model import lasso_path

from examples.regression import regularised
from examples.regression.models import TARGET, columns


def handle(train: pd.DataFrame, target: str = TARGET, regressors: list[str] = None, steps: int = 10) -> pd.DataFrame:
    '''
    Lasso's regularisation path: its coefficients as alpha grows, which shows the order in which
    it drops the regressors, from the least useful, until none is left.

    The coefficients are on standardised regressors, as regression.compare_models'. The alphas
    run evenly on a log scale from the one at which Lasso drops every regressor down to a
    thousandth of it, by scikit-learn's lasso_path.

    Args:
        train: the rows to fit on, such as regression.split's training set.
        target: the column to explain; "progression" when left empty.
        regressors: the columns that explain it; every other column when left empty.
        steps: how many alphas, from 2 to 30; 10 when left empty.

    Returns:
        A table with a row per regressor, indexed by "regressor", and a column per alpha, from
        the smallest, named by its value, such as "alpha 0.05", for a Heatmap. A regressor that
        Lasso has dropped has 0.
    '''
    if not 2 <= steps <= 30:
        raise ValueError(f'lasso_path: steps is {steps}; it must be from 2 to 30.')
    x, y = columns(train, target, regressors, 'lasso_path')
    z, _, _ = regularised.standardise(x)
    centred = y.to_numpy() - y.mean()
    alphas, coefficients, _ = lasso_path(z, centred, alphas=alpha_grid(z, centred, steps))
    order = np.argsort(alphas)
    names = [f'alpha {alpha:.3g}' for alpha in alphas[order]]
    # + 0.0 turns -0.0 into 0.0
    return pd.DataFrame(coefficients[:, order] + 0.0, index=pd.Index(list(x.columns), name='regressor'), columns=names)


def alpha_grid(z: np.ndarray, y: np.ndarray, steps: int, eps: float = 1e-3) -> np.ndarray:
    '''
    steps alphas, evenly on a log scale from the one at which Lasso drops every regressor down to
    eps times it: the grid that scikit-learn's lasso_path builds when it's given a number of alphas.

    The brick builds it here because scikit-learn 1.9 moved that number from n_alphas, which 1.11
    removes, to alphas, which the scikit-learn 1.8 that Pyodide has doesn't read as a number.
    '''
    largest = np.sqrt(np.max((z.T @ y) ** 2)) / len(y)
    if largest <= np.finfo(np.float64).resolution:
        return np.full(steps, np.finfo(np.float64).resolution)
    return np.geomspace(largest, largest * eps, num=steps)


input_fixtures = dict(
    train=pd.DataFrame({'BMI': [22.0, 31.5, 27.1, 25.0, 35.2, 24.3],
                        'blood pressure': [80.0, 101.0, 93.0, 84.0, 110.0, 96.0],
                        'progression': [80.0, 210.0, 150.0, 120.0, 260.0, 101.0]}),
    steps=4,
)
