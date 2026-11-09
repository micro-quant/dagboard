import unittest
import numpy as np
import pandas as pd
from ._sample import sample_ts, worker_ts

class TestSample(unittest.TestCase):

    def test_sample_is_worker_shaped(self):
        s = sample_ts()
        self.assertEqual(list(s.index.names), ['timestamp', 'id', 'field'])
        timestamps = s.index.get_level_values('timestamp')
        # The level bridge-core decodes: a UTC DatetimeIndex in nanoseconds, not object dtype
        self.assertIsInstance(s.index.levels[0], pd.DatetimeIndex)
        self.assertEqual(str(timestamps.dtype), 'datetime64[ns, UTC]')
        self.assertTrue(all(isinstance(t, pd.Timestamp) and str(t.tz) == 'UTC' for t in timestamps))
        # The full product of the levels, with NaN where MSFT has no data yet
        self.assertEqual(len(s), 4 * 3 * 2)
        self.assertTrue(np.isnan(s[(pd.Timestamp('2024-01-02', tz='UTC'), 'MSFT', 'close')]))
        self.assertEqual(s.isna().sum(), 2)

    def test_two_levels(self):
        s = worker_ts({'AAPL': [1.0, 2.0], 'MSFT': [3.0, 4.0]}, ['2024-01-02', '2024-01-03'])
        self.assertEqual(list(s.index.names), ['timestamp', 'id'])
        self.assertEqual(s.tolist(), [1.0, 3.0, 2.0, 4.0])
