"""The bricks of the samples beyond finance: log monitoring on the synthetic access log,
football on the 2023/24 Premier League, a made-up year of a fitness tracker, and the weather from
Open-Meteo, on answers written as Open-Meteo documents them."""
import datetime
import unittest
import warnings
from unittest.mock import patch

import numpy as np
import pandas as pd

import examples.apis.openmeteo.client as openmeteo
import examples.health.sample as health_sample
import examples.logs.access_log as access_log
from examples.health import goals, sleep_vs_heart_rate, week_days, weekly, with_entry
from examples.logs import endpoints, error_rate, lines, status_codes
from examples.sports import attack_defence, goal_difference, league_table, points_race, team_matches
from examples.utils.df import read_csv
from examples.weather import anomalies, daily, hourly, normals, on_day

from .http_fakes import FakeWeb, Response, clear_caches

UTC = datetime.timezone.utc


def between(series, start, end):
    stamps = pd.to_datetime(series.index.get_level_values('timestamp'), utc=True)
    return series[(stamps >= pd.Timestamp(start, tz='UTC')) & (stamps <= pd.Timestamp(end, tz='UTC'))]


class TestAccessLog(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.log = access_log.table()

    def test_the_sample_log(self):
        self.assertEqual(len(self.log), access_log.REQUESTS)
        self.assertEqual(list(self.log.columns), access_log.COLUMNS)
        self.assertTrue(self.log['timestamp'].is_monotonic_increasing)
        self.assertEqual(self.log['timestamp'].min().date(), datetime.date(2025, 6, 2))
        self.assertEqual(self.log['timestamp'].max().date(), datetime.date(2025, 6, 4))
        self.assertEqual(sorted(self.log['service'].unique()), ['api', 'auth', 'web'])
        # The same lines every run, and documentation addresses only
        pd.testing.assert_frame_equal(access_log.parse(access_log.sample_lines()[:3]).reset_index(drop=True),
                                      self.log.iloc[:3].reset_index(drop=True))
        self.assertTrue(self.log['ip'].str.match(r'^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$').all())

    def test_parse(self):
        line = ('203.0.113.7 - - [02/Jun/2025:14:21:07 +0000] "GET /api/v1/orders/4818?full=1 HTTP/1.1" 500 512 "-" '
                '"curl/8.5.0" service=api rt=0.845')
        row = access_log.parse(['not a log line', line]).iloc[0]
        self.assertEqual(row['timestamp'], pd.Timestamp('2025-06-02 14:21:07', tz='UTC'))
        self.assertEqual((row['endpoint'], row['status'], row['latency_ms']), ('/api/v1/orders/{id}', 500, 845.0))
        with self.assertRaisesRegex(ValueError, 'no line of the log matches'):
            access_log.parse(['nothing'])
        with self.assertRaisesRegex(ValueError, 'no service'):
            error_rate.handle(service='billing')

    def test_a_response_past_2_gib_keeps_its_size(self):
        # int64 in every host: Pyodide's default int is 32 bits, where 3,000,000,000 would wrap
        line = ('203.0.113.7 - - [02/Jun/2025:14:21:07 +0000] "GET /files/disk.iso HTTP/1.1" 200 3000000000 "-" '
                '"curl/8.5.0" service=web rt=12.5')
        parsed = access_log.parse([line])
        self.assertEqual((str(parsed['bytes'].dtype), str(parsed['status'].dtype)), ('int64', 'int64'))
        self.assertEqual(parsed['bytes'].tolist(), [3_000_000_000])
        with patch.object(access_log, 'table', return_value=parsed):
            shown = lines.handle(log='https://logs.example/access.log', status='all')
        self.assertEqual((str(shown['bytes'].dtype), shown['bytes'].tolist()), ('int64', [3_000_000_000]))

    def test_error_rate_flags_the_three_incidents(self):
        rates = error_rate.handle()
        flagged = rates.xs('anomaly', level='id').dropna().index
        self.assertEqual(sorted({(stamp.date().isoformat(), stamp.hour) for stamp in flagged}),
                         [('2025-06-02', 14), ('2025-06-03', 8), ('2025-06-04', 16)])
        self.assertEqual(sorted(set(rates.index.get_level_values('id'))), ['anomaly', 'error_rate', 'limit'])
        api = error_rate.handle(service='api', window='15min')
        self.assertEqual(len(api.xs('error_rate', level='id')), 3 * 24 * 4)
        with self.assertRaisesRegex(ValueError, 'threshold'):
            error_rate.handle(threshold=0)

    def test_status_codes(self):
        counts = status_codes.handle()
        self.assertEqual(counts.sum(), access_log.REQUESTS)
        self.assertEqual(list(dict.fromkeys(counts.index.get_level_values('id'))), ['2xx', '3xx', '4xx', '5xx'])

    def test_windows_typed_in_another_case(self):
        # pandas 3 deprecates 1d and 15MIN, and pandas 4 refuses them, so the bricks read them themselves
        with warnings.catch_warnings():
            warnings.simplefilter('error')
            days = status_codes.handle(window='1d')
            quarters = error_rate.handle(service='api', window='15MIN')
        pd.testing.assert_series_equal(days, status_codes.handle(window='1D'))
        pd.testing.assert_series_equal(quarters, error_rate.handle(service='api', window='15min'))

    def test_a_selected_spike_filters_the_endpoints_and_the_lines(self):
        rates = error_rate.handle(service='api')
        spike = between(rates, '2025-06-02 14:20', '2025-06-02 14:45')
        table = endpoints.handle(service='api', selected=spike)
        self.assertEqual(list(table.columns[:3]), ['service', 'method', 'endpoint'])
        self.assertTrue(table['p95_ms'].is_monotonic_decreasing)
        orders = table[(table['method'] == 'GET') & (table['endpoint'] == '/api/v1/orders')].iloc[0]
        self.assertGreater(orders['error_rate'], 20)
        everything = endpoints.handle(service='api', top=100)
        self.assertEqual(everything['requests'].sum(), (self.log['service'] == 'api').sum())
        # The last window counts whole: up to 14:50
        failed = lines.handle(service='api', selected=spike, limit=1000)
        times = pd.to_datetime(failed['time'], utc=True)
        self.assertTrue(((times >= pd.Timestamp('2025-06-02 14:20', tz='UTC')) &
                         (times < pd.Timestamp('2025-06-02 14:50', tz='UTC'))).all())
        self.assertTrue((failed['status'] >= 500).all())
        self.assertTrue(times.is_monotonic_decreasing)
        self.assertEqual(len(lines.handle(status='all', limit=7)), 7)
        self.assertTrue((lines.handle(status='404')['status'] == 404).all())
        with self.assertRaisesRegex(ValueError, 'status'):
            lines.handle(status='bad')


class TestFootball(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.matches = read_csv.handle('football_premier_league_2023_24.csv')

    def test_the_season(self):
        self.assertEqual(len(self.matches), 380)
        self.assertEqual(list(self.matches.columns), ['date', 'matchday', 'home', 'away', 'home_goals', 'away_goals'])

    def test_league_table(self):
        table = league_table.handle(self.matches)
        self.assertEqual(table.index.name, 'position')
        self.assertEqual(list(table['team'].head(3)), ['Manchester City FC', 'Arsenal FC', 'Liverpool FC'])
        self.assertEqual(list(table['points'].head(3)), [91, 89, 82])
        self.assertTrue((table['played'] == 38).all())
        self.assertEqual(table.loc[1, 'form'], 'W W W W W')
        self.assertEqual(table['goal_difference'].sum(), 0)
        halfway = league_table.handle(self.matches, until=datetime.date(2023, 12, 31))
        self.assertTrue((halfway['played'] < 38).all())

    def test_team_bricks(self):
        race = points_race.handle(self.matches, top=2, team='Luton Town FC')
        finals = race.groupby(level='id').last()
        self.assertEqual(finals.to_dict(), {'Arsenal FC': 89.0, 'Luton Town FC': 26.0, 'Manchester City FC': 91.0})
        games = team_matches.handle(self.matches, 'Arsenal FC')
        self.assertEqual(len(games), 38)
        self.assertEqual(games['total'].iloc[-1], 89)
        self.assertEqual(games.iloc[0]['opponent'], 'Nottingham Forest FC')
        # Nothing selected: the leader
        self.assertEqual(team_matches.handle(self.matches)['total'].iloc[-1], 91)
        diffs = goal_difference.handle(self.matches, 'Arsenal FC')
        self.assertEqual(diffs.sum(), 62)
        with self.assertRaisesRegex(KeyError, 'no team named'):
            goal_difference.handle(self.matches, 'Real Madrid')

    def test_attack_defence(self):
        table = attack_defence.handle(self.matches)
        self.assertEqual(table.index[0], 'Manchester City FC')
        self.assertEqual(list(table.columns), ['scored_home', 'scored_away', 'conceded_home', 'conceded_away'])
        self.assertAlmostEqual(table.loc['Arsenal FC', ['scored_home', 'scored_away']].mean() * 38, 91, delta=0.2)


class TestHealth(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.daily = read_csv.handle('health_daily.csv')

    def test_the_file_is_the_generated_year(self):
        generated = health_sample.generate()
        pd.testing.assert_frame_equal(self.daily, generated, check_dtype=False)
        self.assertEqual(len(generated), 365)
        self.assertEqual(set(generated['workout']), {'run', 'ride', 'strength', 'yoga', 'rest'})

    def test_with_entry(self):
        same = with_entry.handle(self.daily)
        self.assertEqual(len(same), 365)
        added = with_entry.handle(self.daily, pd.DataFrame({'date': [pd.Timestamp('2026-01-01', tz='UTC')], 'steps': [12000],
                                                            'workout': ['Run']}))
        last = added.iloc[-1].to_dict()
        self.assertTrue(np.isnan(last.pop('sleep_hours')) and np.isnan(last.pop('resting_hr')))
        self.assertEqual(last, {'date': '2026-01-01', 'steps': 12000.0, 'workout': 'run', 'workout_minutes': 0.0})
        changed = with_entry.handle(self.daily, pd.DataFrame({'date': ['2025-06-04'], 'sleep_hours': [9.5],
                                                              'steps': [None]}))
        row = changed[changed['date'] == '2025-06-04'].iloc[0]
        self.assertEqual((row['sleep_hours'], row['steps']), (9.5, float(self.daily.loc[154, 'steps'])))
        self.assertEqual(len(changed), 365)

    def test_a_new_day_with_only_its_steps(self):
        # Its sleep and resting heart rate are missing, not 0, so they don't drag the week down
        added = with_entry.handle(self.daily, pd.DataFrame({'date': ['2026-01-01'], 'steps': [9000],
                                                            'sleep_hours': [None], 'resting_hr': ['']}))
        monday = pd.Timestamp('2025-12-29', tz='UTC')
        before, after = weekly.handle(self.daily).xs(monday), weekly.handle(added).xs(monday)
        self.assertEqual(after['sleep_hours'], before['sleep_hours'])
        self.assertEqual(after['resting_hr'], before['resting_hr'])
        self.assertAlmostEqual(after['steps'], (before['steps'] * 3 + 9000) / 4, places=2)
        self.assertEqual(after['workout_minutes'], before['workout_minutes'])
        week = week_days.handle(added, monday)
        self.assertEqual(list(week['date']), ['2025-12-29', '2025-12-30', '2025-12-31', '2026-01-01'])
        self.assertTrue(week[['sleep_hours', 'resting_hr']].iloc[-1].isna().all())
        self.assertEqual(week['workout'].iloc[-1], 'rest')
        old, new = goals.handle(self.daily, monday, sleep_goal=7.0), goals.handle(added, monday, sleep_goal=7.0)
        self.assertEqual(new['sleep'], old['sleep'])
        self.assertEqual(new['steps'], round((self.daily['steps'].iloc[-3:].ge(8000).sum() + 1) / 4 * 100, 1))
        # A week of only such days has no sleep to average, and no share of nights that met the goal
        alone = with_entry.handle(self.daily.head(0), pd.DataFrame({'date': ['2026-01-05'], 'steps': [9000]}))
        self.assertEqual(sorted(weekly.handle(alone).index.get_level_values('id')), ['steps', 'workout_minutes'])
        self.assertEqual(goals.handle(alone), {'steps': 100.0, 'sleep': 0.0})

    def test_weekly_and_the_selected_week(self):
        trends = weekly.handle(self.daily)
        steps = trends.xs('steps', level='id')
        self.assertEqual(steps.index[0], pd.Timestamp('2024-12-30', tz='UTC'))
        self.assertTrue((steps.index.weekday == 0).all())
        self.assertAlmostEqual(steps.loc[pd.Timestamp('2025-06-02', tz='UTC')],
                               self.daily['steps'].iloc[152:159].mean(), places=2)
        self.assertEqual(sorted(set(weekly.handle(self.daily, ['steps', 'resting_hr']).index.get_level_values('id'))),
                         ['resting_hr', 'steps'])
        week = week_days.handle(self.daily, datetime.datetime(2025, 6, 4, 12, tzinfo=UTC))
        self.assertEqual(list(week['day']), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
        self.assertEqual(week['date'].iloc[0], '2025-06-02')
        self.assertEqual(week_days.handle(self.daily)['date'].iloc[0], '2025-12-29')
        met = goals.handle(self.daily, datetime.datetime(2025, 6, 4, tzinfo=UTC), steps_goal=8000, sleep_goal=7.0)
        self.assertAlmostEqual(met['steps'], round((week['steps'] >= 8000).mean() * 100, 1))
        self.assertAlmostEqual(met['sleep'], round((week['sleep_hours'] >= 7.0).mean() * 100, 1))

    def test_sleep_vs_heart_rate(self):
        out = sleep_vs_heart_rate.handle(self.daily)
        self.assertEqual(len(out['sleep']), 365)
        slope = np.polyfit(out['sleep'].to_numpy(), out['fitted'].to_numpy(), 1)[0]
        self.assertLess(slope, 0)  # less sleep, a higher resting heart rate


BERLIN = {'results': [{'name': 'Berlin', 'latitude': 52.52, 'longitude': 13.41, 'country': 'Germany', 'admin1': 'Land Berlin',
                       'country_code': 'DE'}]}


def archive(request):
    '''Open-Meteo's archive: each day's or hour's value is its day of the month, and the mean
    temperature is 10 every day, so the anomalies are the recent days' minus 10.'''
    params = request.params
    start, end = datetime.date.fromisoformat(params['start_date']), datetime.date.fromisoformat(params['end_date'])
    if 'hourly' in params:
        hours = pd.date_range(start, end + datetime.timedelta(days=1), freq='h', tz='UTC', inclusive='left')
        return Response({'hourly': {'time': [int(h.timestamp()) for h in hours],
                                    **{v: [float(h.day) for h in hours] for v in params['hourly'].split(',')}}})
    days = pd.date_range(start, end, freq='D')
    variables = params['daily'].split(',')
    normal = start.year < 2000
    return Response({'daily': {'time': [d.strftime('%Y-%m-%d') for d in days],
                               **{v: [10.0 if normal else float(d.day) for d in days] for v in variables}}})


class TestWeather(unittest.TestCase):

    def setUp(self):
        clear_caches(openmeteo._web)
        patcher = patch.object(openmeteo, '_today', lambda: datetime.date(2025, 10, 21))
        patcher.start()
        self.addCleanup(patcher.stop)

    def web(self):
        return FakeWeb({openmeteo.GEOCODING_URL: Response(BERLIN), openmeteo.ARCHIVE_URL: archive})

    def test_daily_around_a_day(self):
        with self.web() as fake:
            s = daily.handle('Berlin', datetime.date(2025, 9, 30))
        self.assertEqual(sorted(set(s.index.get_level_values('id'))), ['precipitation_sum', 'temperature_2m_max', 'temperature_2m_min'])
        stamps = s.xs('temperature_2m_max', level='id').index
        self.assertEqual((stamps[0].date(), stamps[-1].date(), len(stamps)), (datetime.date(2025, 9, 1), datetime.date(2025, 10, 7), 37))
        self.assertEqual(fake.requests[-1].params['start_date'], '2025-09-01')
        self.assertEqual(on_day.handle(s, datetime.date(2025, 9, 30)), 30.0)
        self.assertEqual(on_day.handle(s), 7.0)
        with self.assertRaisesRegex(KeyError, 'no variable'):
            on_day.handle(s, variable='snowfall_sum')

    def test_the_forecast_is_cut_to_what_open_meteo_forecasts(self):
        self.assertEqual(normals.window(datetime.date(2025, 11, 5), 30, 7),
                         (datetime.date(2025, 10, 7), datetime.date(2025, 11, 5)))
        with self.assertRaisesRegex(ValueError, 'days'):
            normals.window(datetime.date(2025, 1, 1), 0, 7)

    def test_anomalies_as_a_calendar(self):
        with self.web():
            calendar = anomalies.handle('Berlin', datetime.date(2025, 9, 30), days=30)
        self.assertEqual(list(calendar.columns), anomalies.WEEKDAYS)
        self.assertEqual((calendar.index[0], calendar.index[-1]), ('2025-09-01', '2025-09-29'))
        self.assertEqual(calendar.loc['2025-09-29', 'Tue'], 20.0)  # September 30th: 30 - 10
        self.assertTrue(np.isnan(calendar.loc['2025-09-29', 'Wed']))  # October 1st is after the range
        self.assertEqual(int(calendar.notna().sum().sum()), 30)

    def test_hourly_on_the_selected_day(self):
        with self.web() as fake:
            day = hourly.handle('Berlin', datetime.date(2025, 9, 30), datetime.datetime(2025, 9, 12, tzinfo=UTC))
            asked = len(fake.requests)
            again = hourly.handle('Berlin', datetime.date(2025, 9, 30), datetime.datetime(2025, 9, 13, tzinfo=UTC))
            self.assertEqual(len(fake.requests), asked)  # one request for every day of the range
            default = hourly.handle('Berlin', datetime.date(2025, 9, 30))
        self.assertEqual(len(day), 48)
        self.assertEqual(set(day.to_numpy()), {12.0})
        self.assertEqual(set(again.to_numpy()), {13.0})
        self.assertEqual(set(default.to_numpy()), {30.0})


if __name__ == '__main__':
    unittest.main()
