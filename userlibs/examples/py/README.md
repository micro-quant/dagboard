# examples: a starter library of bricks

`examples` is a starter library of bricks for dashboards in finance and beyond. A brick is a Python function that a dagboard runs as one of its nodes. The library has:
- market data feeds;
- Link Bricks that read tables from files, databases and public APIs;
- technical indicators;
- performance and risk statistics, and linear regression with its diagnostics;
- a mock portfolio system;
- web server log monitoring;
- inventory: ABC analysis and reorder points;
- call-centre staffing by Erlang C;
- football league statistics, Elo ratings and expected goals;
- weather against its normals;
- a personal health log;
- machine learning: clustering, with principal components;
- survival analysis of a trial, and an epidemic model;
- energy: a home with solar panels and a battery;
- logistics: delivery routes, and warehouse sites by k-medians;
- marketing: an A/B test, and subscribers' cohort retention and lifetime value;
- climate: the global temperature's trend, change point and decades against a baseline;
- forecasting: a monthly series prepared for a model in R, and its forecast scored against Python's;
- bricks that turn a viewer's selection in a table or chart into another brick's input;
- sample data for charts;
- small utilities.

Use the bricks as they are, or copy one as a starting point for your own. The general-purpose building blocks (casts, dataframe cells, timeseries filters) are in the `brickutils` library. In the microQuant monorepo this folder is `userlibs/examples/py`, beside the R library `rexamples` in `userlibs/examples/r`, and `userlibs/examples` is kept in sync with its own `examples` repository.

## What's in it

The Python package is `examples/`, and a brick's name is its module path inside it. Dagboards refer to a brick by its environment and that path, for example `test.shared/examples/math.sqrt` in the local dev stack.

| Folder | What's there |
|---|---|
| `feeds/yfinance/` | Market data from Yahoo Finance: `close_ts` (daily closes), `hloc_ts`, `multi_hloc_ts` and `hloc_hourly_ts` (open, high, low, close and volume), `info` (ticker details), and `get_sectors`, `get_sector_overview`, `get_industries_from_sector`, `get_industry_overview` and `get_top_companies_from_industry`. `client.py` is the shared client. |
| `feeds/coinbase/` | Crypto prices from the Coinbase Exchange's public API, which needs no key: `close_ts`, `hloc_ts`, `multi_hloc_ts` and `hloc_hourly_ts`, with the inputs and shapes of the yfinance ones and product ids such as `BTC-USD`, and `products` (the products that trade). `client.py` is the shared client. |
| `feeds/frankfurter/` | The European Central Bank's daily reference exchange rates, through the Frankfurter API, which needs no key: `fx_ts` (pairs such as `EURUSD`) and `currencies`. `client.py` is the shared client. |
| `feeds/twelvedata/` | Stock, ETF and other prices from Twelve Data, with the user's own key in the `TWELVEDATA_API_KEY` workspace variable: `close_ts`, `hloc_ts`, `multi_hloc_ts` and `hloc_hourly_ts`, with the inputs and shapes of the yfinance ones and symbols such as `AAPL`. A free key is at twelvedata.com. `client.py` is the shared client. The single-user app leaves these bricks out until it gives bricks workspace variables. |
| `feeds/bls/` | Series of the US Bureau of Labor Statistics, from bls.gov: `bls_ts`, `bls_ts_from_name`, `series_ids` (search by name) and `bls_ids` (a sample list of ids). |
| `feeds/fama_and_french/` | `fandf_df`: a file from the Fama-French data library. |
| `files/` | Link Bricks that read a table from a file: `read_table` (a file the user picks, or a path in the workspace's data folder or a sample file's name) and `read_url_table` (a public or shared link: Google Sheets, Dropbox, OneDrive, SharePoint, GitHub, and public S3 and GCS objects). Both read CSV, TSV, Excel (`.xlsx`, `.xls`, `.ods`), Parquet and JSON, gzipped or zipped too, with options for the sheet, delimiter, header row, columns and types. `client.py` is their shared code, with its parts in the modules beside it. |
| `db/` | Link Bricks for databases, each folder with `list_tables`, `read_table`, `read_view` and `query`, and `call_procedure` where the database has procedures: `sqlite/` (a picked file, a workspace file or the `samples` database of the sample data), `duckdb/`, `postgres/`, `bigquery/` and `snowflake/`. Queries only read unless `allow_writes` is set. `sql.py` is their shared code: the read-only check, `:name` parameters and quoting. |
| `apis/` | Link Bricks for public APIs, each folder with a `client.py`: `worldbank/`, `ecb/`, `eurostat/`, `imf/` and `fred/` (economic series, as `(timestamp, id)` timeseries, and the World Bank's `panel`, indicators for every country and year in one table), `usgs/` (the world's earthquakes, from the USGS's catalog), `carbon_intensity/` (Great Britain's grid, each half hour, forecast and actual), `openmeteo/` (daily and hourly weather, and places), `restcountries/`, `wikipedia/` (pageviews and the most read articles), `github/` (repositories and releases), `coingecko/` (crypto prices and markets) and `global_temp/` (the global temperature's monthly anomalies, NASA's GISTEMP and NOAA's, from Datahub's copy on GitHub). `series.py` is their shared code. |
| `feeds/mock/` | Offline random walks for demos and tests: `pseudorandom_ts`, `pseudorandom_hloc` and `pseudorandom_df`, and `sector_prices`, a made-up basket of stocks in six sectors from a factor model, with a stress in 2025. The same inputs give the same numbers. |
| `ta/` | Technical indicators, computed separately for each ticker. Indicators are NaN on the first bars of each ticker, where they aren't defined yet; each docstring says how many. 15 come from the `ta` package: `simple_moving_avg`, `exponential_moving_avg`, `macd`, `relative_strength_index`, `stochastic_rsi`, `true_strength_index`, `rate_of_change`, `avg_true_range`, `avg_directional_movement`, `ohlc_with_bollinger_bands`, `ulcer_index`, `on_balance_volume`, `force_index`, `money_flow_index` and `volume_price_trend`. `demark_indicator`, the TD Setup count of DeMark's TD Sequential, is computed here. `summary` sums up each ticker over a selected range: its change, high and low, volatility, drawdown and the RSI, MACD and Bollinger %B at the range's end. `per_ticker.py` is their shared code. |
| `performance/` | Returns and risk of each id: `pct_change`, `cumulative_returns`, `aggregate_returns`, `monthly_return_matrix`, `drawdown`, `distribution`, `rolling_volatility`, `rolling_sharpe`, `rolling_sortino`, `rolling_beta` and `volatility_matched_returns`. `returns_math.py` is their shared code. |
| `stats/` | `correlation_matrix`, `ols`, `rolling_betas`, `zscore`, `correlation_history` (one id's history and its rolling correlation with the others), `seasonal_decomposition` (trend, seasonal cycle and residual over a selected range), `correlation_significance` (Pearson's, Spearman's or Kendall's correlation of each pair, with its p-value), `hierarchical_order` (a correlation matrix ordered by hierarchical clustering), `significant_correlations`, `correlation_pairs` (the strongest and the weakest pairs), `pair_correlation` (a pair's rolling correlation) and `average_correlation` (every pair's, averaged, over a rolling window). `series_helpers.py` is their shared code. |
| `regression/` | Linear regression of a target on a table's columns, such as the Diabetes data (`diabetes`): `split` (training and test sets), `fit` (OLS on statsmodels, with robust HC3 errors, or Ridge or Lasso on scikit-learn, with a cross-validated alpha), `predict` (the test set's predictions, and its R²), `vif` (variance inflation factors), `residuals` (against the fitted values, with the Breusch-Pagan and Jarque-Bera tests), `qq` (a Q-Q plot), `compare_models` (the three models' standardised coefficients) and `lasso_path`. `models.py` and `regularised.py` are their shared code. |
| `pms/` | A mock portfolio management system with synthetic funds, trades, positions and PnL: `get_trades`, `get_positions`, `get_pnl`, `get_daily_pnl`, `get_daily_pnl_within`, `filter_trades_by_position`, `trades_to_ts` and `risk` (each position's contribution to the volatility of the PnL, and its drawdown). `client.py` is the mock itself. |
| `positions/` | Select positions by fund, manager, strategy and substrategy: `filter` keeps the matching rows, and `label` builds a title for the selection. `book` lays the positions out for a Drill Down Table, with their weight and PnL, and `from_selection` turns the row or group a viewer selects in it into the fund, manager, strategy, substrategy and symbol the `pms` bricks take. |
| `graph/` | Graphs: `weight_matrix_to_arcs` and `minimum_spanning_tree`, and for Mantegna's tree of correlations, `correlation_distance` (sqrt(2 (1 - ρ))), `centrality` (each node's degree and betweenness, and the tree ready for a Network Graph) and `tree_comparison` (the share of arcs two trees share). `vol_surface/` has sample surfaces for 3D charts: `sinc`, `ripple_surface`, `gaussian_mixture_surface` and `wave_interaction_surface`. |
| `navigation/` | Open another dagboard from a selection: `df_as_nav` and `example_nav`. |
| `logs/` | Web server access logs, the sample log or one at a URL: `error_rate` (the share of 5xx errors per window, with the anomalies flagged), `status_codes`, `endpoints` (requests, errors and latency percentiles per endpoint) and `lines` (the log lines themselves), the last two over a selected range. `access_log.py` is their shared code and makes the sample log. |
| `inventory/` | A stock of products from its daily demand, such as the sample hardware store's 50 products: `policy` (each product's ABC class, safety stock, reorder point and economic order quantity at a service level), `abc_curve` and `simulate` (one product's stock day by day under its policy, with its fill rate and days out of stock). `stock.py` is their shared code and makes the sample history. |
| `staffing/` | A call centre's agents by Erlang C, from its calls and roster per half hour, such as the sample week's (`sample_week`): `required` (the agents required against the rostered, and the service level the roster gives), `day` (one day's half hours) and `by_day`. `erlang.py` is their shared code: the Erlang C model and the sample week. |
| `sports/` | Football league statistics from a table of matches, such as the sample Premier League season: `league_table` (on any date), `points_race`, `attack_defence`, `team_matches` and `goal_difference`; Elo ratings: `elo_table`, `elo_ratings`, `elo_matches` and `elo_k_factor` (the predictions' Brier score by K-factor); and an expected goals (xG) model on made-up shots: `xg_model` (a logistic regression), `xg_calibration`, `xg_table`, `xg_team` and `xg_shots`. `football.py`, `ratings.py` (Elo) and `shots.py` (the shots and the model) are their shared code. |
| `weather/` | A place's weather against its 1991-2020 normals, from Open-Meteo, which needs no key: `daily`, `anomalies` (a calendar of the days' distance from normal), `hourly` (one selected day's hours) and `on_day`. `normals.py` is their shared code. |
| `health/` | A personal health log of steps, sleep, resting heart rate and workouts, such as the sample year: `with_entry` (adds a day from a Form), `weekly`, `week_days`, `goals` and `sleep_vs_heart_rate`. `sample.py` makes the sample year. |
| `ml/` | Machine learning on scikit-learn, on a table of numbers with a row per item, such as the Wine data (`wine`): `features` (the columns to learn from), `standardise` (z-scores), `pca` (the first principal components), `cluster` (k-means or Ward's hierarchical clustering), `silhouette`, `elbow` (the within-cluster sum of squares and the silhouette for each k), `scatter_by_cluster` (the points by cluster, for a Regression Chart), `cluster_centres` and `agreement` (with known labels, as the adjusted Rand index). `models.py` is their shared code. |
| `survival/` | Survival analysis of a trial's patients, such as the sample trial (`sample_trial`): `kaplan_meier` (the curves by arm), `compare_arms` (medians, the log-rank test and the hazard ratio) and `subgroups` (the hazard ratio by age and sex), with statsmodels. `trial.py` is their shared code and makes the sample trial. |
| `epidemic/` | SEIR and SIR models fitted to daily cases, such as the sample outbreak (`sample_outbreak`): `fit` (R0, the intervention's cut in transmission and the peak, with and without it), `curves` and `on_day` (the population on one day). `seir.py` is their shared code: the models, the fit and the sample outbreak. |
| `solar/` | A home's solar panels and battery simulated hour by hour on the sample house's year: `summary` (the energy, the bills and the payback), `daily`, `day` (one day's hours, such as the day a viewer clicked) and `sizes` (the payback by size, for a heatmap). `house.py` is their shared code and makes the sample year. |
| `routing/` | Vans' delivery routes from a depot, from a table of stops such as the sample town's (`sample_stops`): `plan` (the stops split between the vans, each van's tour by Christofides or nearest neighbour, from networkx, with or without 2-opt), `route` (one van's stops in order, with its arrival times) and `progress` (the parcels left on each van through the day). `vans.py` is their shared code and makes the sample stops. |
| `sites/` | Warehouse sites for towns' demand by k-medians, such as the sample region's (`sample_towns`): `locate` (the sites, and each town's), `served` (one warehouse's towns) and `by_count` (the average km for each number of warehouses). `towns.py` is their shared code and makes the sample towns. |
| `abtest/` | An A/B test's daily visitors and orders by variant, such as the sample experiment's (`sample_experiment`): `results` (the uplift, the two-proportion z-test and the chance it's better, up to any day), `cumulative` (the rates and the p-value day by day) and `plan` (the visitors and days a test needs). `experiment.py` is their shared code and makes the sample experiment. |
| `cohorts/` | Subscribers' retention and lifetime value, from the sample subscribers or a CSV file of them: `retention` (by monthly cohort, for a heatmap), `channels` (retention, CLV and acquisition cost by channel), `curves` (Kaplan-Meier retention by plan) and `channel_value`. `subscribers.py` is their shared code and makes the sample. |
| `climate/` | Monthly temperature anomalies against a baseline of the years picked, such as `apis.global_temp.monthly_ts` gives: `trend` (each year, with one trend and two that meet at a change point, and the warming per decade), `decades` (each decade's mean), `decade` (one decade's months against the baseline's spread, such as the decade a viewer clicked) and `stripes` (each month of each decade, for a heatmap). `anomalies.py` is their shared code. |
| `quakes/` | A catalog of earthquakes, such as `apis.usgs.earthquakes` gives, in the weeks a viewer selected: `weekly` (each week's earthquakes by magnitude, whose chart selects the weeks), `gutenberg_richter` (the b-value by maximum likelihood from the completeness magnitude, and how often the large ones come), `regions` (the regions with the most, each with its own b-value) and `map`. `catalog.py` is their shared code. |
| `grid/` | Great Britain's carbon intensity each half hour, such as `apis.carbon_intensity.intensity_ts` gives, and a load that can wait run when the grid is cleanest: `daily`, `shift` (each day's run at its usual time, at the start the forecast picks and at the best, in kg of CO2), `day` (one day's half hours and runs, such as the day a viewer clicked) and `by_hour` (by weekday and hour, for a heatmap). `half_hours.py` is their shared code. |
| `development/` | Countries' indicators by year, such as `apis.worldbank.panel` gives: the Preston curve of life expectancy against income (`preston`, `gaps`, the countries that live longest for their income, `country`, one country against what its income predicts, and `curve_shift`, how the curve rose), and income convergence (`convergence`, growth against the income it started from, `dispersion`, how far apart incomes are by country and by person, `growth` and `catch_up`, one country against another). `panel.py` is their shared code. |
| `forecast/` | A monthly series prepared in Python for a model in R, and its forecast scored here, as the Python and R forecast sample does: `monthly_sales` (a made-up garden centre's sales, loaded from its till's export, with each month as a date and the month it lacks filled, its logarithm as an option), `split` (the history and the holdout, after the month a viewer clicked) and `compare` (a forecast of the holdout, such as R's ARIMA from `rexamples`, against Holt-Winters or the seasonal naive forecast, by MAE and MAPE). `sales.py` is their shared code and makes the sample sales. |
| `math/` | `sum`, `power`, `square` and `sqrt`: the simplest bricks, to start from. |
| `utils/` | `array.schedule` (evenly spaced timestamps), `datetime.from_date`, `datetime.now`, `timeseries.remove_na`, `timeseries.between` (the rows from one day to another), `timeseries.change` (the change over a number of periods, such as twelve months), `timeseries.month_by_year` (a calendar of monthly values for a heatmap), and dataframe bricks in `df/`: `read_csv` (a sample file by name, or a URL), `convert_to_ts`, `filter_cols`, `inner_merge`, `replace_values` and `replace_col_values`, and in `selection/`, `row_value` (a column of the row a viewer selected in a table) and `point_id` (the id of a selected chart point). `selected.py` is the shared code that reads a table's or a time chart's selection. |
| `exceptions/` | Test bricks that raise on purpose, to check how errors are handled: `basic` and `from_import`. The monorepo's mq-init fixtures use `basic`. |
| `data/` | Sample CSV files that `utils.df.read_csv` reads by name: `positions.csv` and `position_timeseries.csv`, positions of made-up funds and managers, two public datasets, `ecb_euro_rates_monthly.csv` and `co2_mauna_loa_monthly.csv`, the matches of a football season, `football_premier_league_2023_24.csv`, and a made-up health log, `health_daily.csv`. [Sample data](#sample-data) gives each file's source, range, retrieval date, licence and citation. |
| `tests/` | The unit tests. |

The bricks in `feeds/`, except `feeds/mock/`, and in `apis/` download data, so they need internet access, and so do `files.read_url_table` and the Postgres, BigQuery and Snowflake bricks. The coinbase, frankfurter and twelvedata feeds use only `requests`, so that they can also run in a browser under Pyodide, where yfinance can't. Coinbase and Frankfurter need no key. Twelve Data needs one, so the single-user app leaves its bricks out for now.

Each brick's docstring says what it does, its inputs and its output. The studio shows it, and `brickcheck.py` (below) lists every brick.

## Link Bricks

The bricks in `files/`, `db/` and `apis/`, and the feeds, bring data into a dagboard. Their modules say so with `brick_kind = 'link'`, and the ones that need a credential name it in `brick_secrets`, which the worker gives them as an environment variable:

| Secret | Bricks | What it holds |
|---|---|---|
| `POSTGRES_URL` | `db.postgres` | A connection URL, `postgresql://user:password@host:5432/database`, with `?sslmode=require` for TLS. |
| `BIGQUERY_CREDENTIALS` | `db.bigquery` | A service account's JSON key, or an authorized user's from `gcloud auth application-default login`. |
| `SNOWFLAKE_TOKEN` | `db.snowflake` | A programmatic access token for the Snowflake SQL API. |
| `FRED_API_KEY` | `apis.fred` | A FRED API key, free at fred.stlouisfed.org. |

- **Read-only by default.** `query` and `read_table`'s `where` refuse anything but one SELECT or WITH statement unless `allow_writes` is set, and `call_procedure` runs the procedure it names. It's a guard against mistakes: a database user that may only read is the protection that holds.
- **Errors and caching.** Requests have a timeout and retry on rate limits; errors name the service and what to fix, with secrets replaced by `***`. Answers that need no secret are kept for an hour, or a day for the list of countries, and downloaded files up to 20 MB for 10 minutes.
- **Editions.** Each docstring says where the brick runs. The single-user app runs `files/`, `db/sqlite/` and the keyless APIs whose hosts answer a browser's cross-origin requests (Open-Meteo, REST Countries, Wikimedia, GitHub, CoinGecko, GitHub's raw files, for `global_temp`, the USGS, the Carbon Intensity API and the World Bank). It leaves out the bricks that need a secret, until it gives bricks workspace variables, DuckDB, which Pyodide has no build of, Postgres, which needs a socket, and the APIs whose hosts haven't been checked.

## Sample data

The files in `data/` ship in the package, so the bricks that read them need no network or key. `utils.df.read_csv` reads each one by name, and `utils.df.convert_to_ts` turns its columns into a timeseries.

| File | What's in it | Source, retrieved | Licence and citation |
|---|---|---|---|
| `positions.csv`, `position_timeseries.csv` | Positions of made-up funds and managers logged over time, with quantities and PnL: by symbol, with prices, exposure and sector, in `positions.csv`, and by substrategy in `position_timeseries.csv`. The fund and manager codes are made up. | Not recorded. | None stated. |
| `ecb_euro_rates_monthly.csv` | The euro foreign exchange reference rates of the European Central Bank (ECB) for AUD, CAD, CHF, GBP, JPY, NOK, NZD, SEK, USD and ZAR, in units of each currency per euro, on the last day of each month that has a rate, from 1999-01-29 to 2026-09-30. Columns: `date`, then one per currency. | The ECB's reference rates, as published, through the Frankfurter API (`api.frankfurter.dev/v1`), on 2026-10-19. `feeds.frankfurter.fx_ts` fetches the same rates, daily and live. | The ECB allows its statistics to be reused with the source acknowledged. Cite as: Source: European Central Bank. |
| `co2_mauna_loa_monthly.csv` | The monthly mean CO2 at Mauna Loa Observatory, Hawaii, from March 1958 to August 2026, in ppm (the dry air mole fraction): `average`, the month's mean, and `deseasonalized`, the same with the average seasonal cycle removed. Columns: `month` (`YYYY-MM`), `average`, `deseasonalized`. | NOAA Global Monitoring Laboratory's `co2_mm_mlo.txt`, through the `datasets/co2-ppm` mirror on GitHub, which reformats NOAA's file, on 2026-10-19. Data from March 1958 to April 1974 were measured by C. David Keeling of the Scripps Institution of Oceanography. | A work of the US government, in the public domain; the mirror is under the ODC Public Domain Dedication and Licence. NOAA asks users not to claim the data as their own, imply NOAA's endorsement, or present a changed copy as official. Cite as: Dr. Xin Lan, NOAA/GML (gml.noaa.gov/ccgg/trends/) and Dr. Ralph Keeling, Scripps Institution of Oceanography (scrippsco2.ucsd.edu/). |
| `football_premier_league_2023_24.csv` | The 380 matches of the English Premier League's 2023/24 season, from 2023-08-11 to 2024-05-19, with their full-time scores. Columns: `date`, `matchday`, `home`, `away`, `home_goals`, `away_goals`. The table it makes has no point deductions, so Everton and Nottingham Forest, docked 8 and 4 points that season, rank higher than they finished. | openfootball's `football.json` repository on GitHub, `2023-24/en.1.json`, reformatted as CSV, on 2026-10-21. | CC0 1.0, public domain; no citation needed. Credit: openfootball (github.com/openfootball). |
| `health_daily.csv` | A made-up person's year 2025, one row a day: `date`, `steps`, `sleep_hours`, `resting_hr` (beats a minute), `workout` (`run`, `ride`, `strength`, `yoga` or `rest`) and `workout_minutes`. | Synthetic, made by `health/sample.py`. | Made for this library, under its licence. |

`regression.diabetes` reads the Diabetes data set that scikit-learn ships, so no file ships for it: 442 patients' age, sex, body mass index, blood pressure and six blood serum measurements, and how far their diabetes progressed a year later.
Its source is Efron, B., Hastie, T., Johnstone, I. and Tibshirani, R. (2004), Least Angle Regression, Annals of Statistics 32(2), 407-499; scikit-learn ships it with its code, under its BSD 3-Clause licence.

More samples are made in code, so no file ships for them:
- **The access log** of `logs/` is about 50,000 requests to three made-up services, web, api and auth, over three days from 2025-06-02 UTC, with three incidents to find.
  `logs/access_log.py` says what they are.
  It is synthetic, from a fixed seed, and its IP addresses are the documentation ranges of RFC 5737.
- **The health year** of `health/` is `health/sample.py`'s, from a fixed seed; `health_daily.csv` is a copy of it, for `read_csv`.
- **The hardware store** of `inventory/` is 50 made-up products, with made-up unit costs and lead times, and their daily sales in 2025, varying by weekday, season and chance.
  `inventory/stock.py` makes it, from a fixed seed.
- **The call centre's week** of `staffing/` is its calls per half hour from 2025-06-02 to 2025-06-08, with a busy Monday and quiet weekends, and its roster of shifts.
  `staffing/erlang.py` makes it, from a fixed seed.
- **The shots** of `sports/` are about 9,300 made-up shots for the matches of `football_premier_league_2023_24.csv`, each with its place, whether it was a header, a set piece or a penalty, and whether it scored.
  As many score for each team in each match as it really scored, so each team's goals are the real ones.
  `sports/shots.py` makes them, from a fixed seed.
- **The trial** of `survival/` is 400 made-up patients randomised to two arms, with the months to an event or to their last visit; nobody's real health data is in it.
  `survival/trial.py` makes it, from a fixed seed.
- **The outbreak** of `epidemic/` is 150 days of reported cases in a made-up city of a million, from an SEIR model with an intervention.
  `epidemic/seir.py` makes it, from a fixed seed.
- **The house** of `solar/` is a made-up family home near London through 2025, hour by hour: its electricity use, about 4,000 kWh a year, and the sun on its roof, from the sun's position and a made-up cloud cover each day.
  `solar/house.py` makes it, from a fixed seed.
- **The deliveries** of `routing/` are 40 stops in a made-up town of 20 by 20 km, with made-up addresses and 1 to 9 parcels each, and a depot.
  `routing/vans.py` makes them, from a fixed seed.
- **The region** of `sites/` is 60 made-up towns on 200 by 150 km, clustered around three cities, each with a made-up weekly demand.
  `sites/towns.py` makes it, from a fixed seed.
- **The experiment** of `abtest/` is four weeks of a made-up shop's checkout test, its daily visitors, orders and revenue by variant.
  `abtest/experiment.py` makes it, from a fixed seed.
- **The subscribers** of `cohorts/` are about 16,000 subscribers of a made-up app who signed up in 2024 and 2025, with their channel, plan and months paid, and a made-up cost of acquisition for each channel.
  `cohorts/subscribers.py` makes them, from a fixed seed.

`ml.wine` reads the Wine data set that scikit-learn ships, so no file ships for it either: 178 wines grown in the same region of Italy from three cultivars, with 13 measurements of their chemistry.
Its source is the UCI Machine Learning Repository, under CC BY 4.0.
Cite as: Aeberhard, S. and Forina, M. (1992), Wine, UCI Machine Learning Repository, doi.org/10.24432/C5PC7J.

## How a brick works

A brick is a module with a function named `handle`:

```python
def handle(x: float, exponent: float = 2) -> float:
    '''
    Raises a number to a power.

    :param x: The number.
    :param exponent: The power to raise it to; 2 when left empty.
    :return: x to the power of exponent.
    '''
    return x ** exponent

input_fixtures = dict(x=3.0)
```

- **The type hints are the contract.** The worker reads them to describe the brick's inputs and outputs, and to decode the inputs it receives.
  - Every input needs a type hint, or a default the type can be read from. So does the return value.
  - Return a value of the declared type.
  - The types are `str`, `int`, `float`, `bool`, `bytes`, `datetime.date`, `datetime.datetime`, lists such as `List[str]`, dicts with string keys, `pd.Series` and `pd.DataFrame`.
  - When `handle` returns a `TypedDict`, the brick has one output per key, as in `stats.ols` and the `navigation` bricks.
- **The docstring is what users see.** Write it for the person building a dagboard: what the brick does, each input with its units, and the output.
- **`input_fixtures` are sample inputs.** It is a dict at module level with a sample value for each input that has no default. The studio uses them as sample inputs, and the brick check calls the brick with them.
- **`brick_kind = 'link'` marks a Link Brick,** a brick that is an API or data client. It runs as any brick does, and the app shows it with its own icon and group. `brick_secrets` lists the names of the secrets it reads from its environment, such as `brick_secrets = ['TWELVEDATA_API_KEY']`: names only, never values, and never as inputs. Multi-user sets them as the runtime's environment variables. The `feeds` bricks are Link Bricks, and the Twelve Data ones name `TWELVEDATA_API_KEY`.
- **`brick_cache = 'never'` keeps a brick out of the cache.** Multi-user's dagger may answer a call from its cache when the brick, its runtime and its inputs match a recent one.
  So a brick that reads the clock, draws unseeded random numbers, or changes something outside itself would get its old answer instead of running.
  Set `brick_cache = 'never'` on such a brick, as the `db` bricks that call a stored procedure do.
  `brick_cache = 'always'` caches a brick even in a runtime environment that turns caching off.
  Leaving it out, or `'auto'`, keeps the runtime environment's rule, and any other value fails when the brick is read.
  The single-user app keeps no results between computes, so the setting changes nothing there.
- **Some modules aren't listed.** The worker lists each module that has a `def handle(...)`, except:
  - files whose name starts with `_`;
  - test files: names ending in `_test.py` or starting with `test_`;
  - modules in a folder without an `__init__.py`.

  A module without `handle` is a helper, such as `ta/per_ticker.py`. Bricks can import it, for example `from examples.ta.per_ticker import indicator`, but users don't see it.
- **Bricks run in an empty working folder on a shared worker.** Don't rely on local files or on the current folder: `utils.df.read_csv` finds the files in `data/` by name. Don't change your inputs: copy them first. Raise an error whose message says what to fix.
- **Dagboards store the brick's name, input names and output type.** Changing any of them breaks existing dagboards. To rename a brick or an input, add the new brick and keep the old one. For example, `utils.df.replace_col_values` stays for existing dagboards, and new ones use `utils.df.replace_values`.

## Timeseries

A timeseries input reaches a brick in the shape faasd-worker delivers:
- **Index:** a `pd.Series` with a MultiIndex, timestamp first.
  - The worker's own shape has 3 levels, `(timestamp, id, field)`, such as `(2024-01-02, "AAPL", "close")`.
  - The OHLC feeds here, `feeds.yfinance.hloc_ts`, `feeds.coinbase.hloc_ts` and `feeds.mock.pseudorandom_hloc` among them, emit 2 levels, `(timestamp, "id.field")`, such as `"AAPL.close"` or `"VOD.L.close"`.
  - Series with one value per id, such as `feeds.yfinance.close_ts` and returns, have 2 levels: `(timestamp, id)`.
  - A brick should accept what the bricks before it emit. The `ta` bricks, for example, accept both `(timestamp, id, field)` and `(timestamp, "id.field")`.
- **Timestamps:** the `timestamp` level is a `DatetimeIndex` in UTC, `datetime64[ns, UTC]`, whatever zone or dtype the brick before it sent, so date arithmetic such as `.normalize()`, `.year` or adding a `pd.Timedelta` works on it as it is. A brick called from Python with other timestamps, such as `object` ones, can convert them with `pd.to_datetime(..., utc=True)`, which leaves a UTC `DatetimeIndex` as it is.
- **Padding:** the series is padded with NaN to the full product of its index levels. A ticker with fewer dates than the others (a ragged ticker) gets NaN rows. Compute per ticker, so that one short ticker doesn't cut or shift the others.
- **Precision:** arrays of floats travel as float32, about 7 significant digits.

## Run the tests

The tests are unittest files in `examples/tests/`. From this folder:

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt pytest
python -m pytest
```

Tests should use inputs in the worker's shape: several tickers and fields, one ragged ticker, a UTC `DatetimeIndex` timestamp level and NaN padding. They should check the result of each ticker. A test can't import faasd-worker, so each test file builds these inputs itself, as `worker_ts` in `tests/test_stats.py` does.

## Check every brick

The microQuant monorepo's multi-user dev tools check every brick the way the worker runs it, without starting the stack: they import the module, encode and decode the `input_fixtures`, call `handle` with the network blocked, and check the result against the declared type.
Its dev stack starts a worker for this folder on port 5051, and its tools call a brick there.
The dev tools' README says how to run both.
The two `exceptions` bricks fail the check, because they raise on purpose.

## The package

`pyproject.toml` makes this folder the Python distribution `microquant-examples`, whose import package is `examples`, for pip in CPython and micropip in Pyodide. `pip wheel --no-deps .` builds its wheel, which holds `data/` but not the tests. yfinance, duckdb, SQLAlchemy, pg8000 and cryptography are left out under Pyodide (`sys_platform == "emscripten"`); python-calamine and pyarrow, which read Excel and Parquet files, come from Pyodide's own builds. The worker images still install `requirements.txt`.

Its `[tool.bricks]` table is for the single-user app, which runs bricks in the browser and lists them from metadata computed when the app is built:
- `name` is what the app calls the library, `examples`, so its bricks are `_root.lib/examples/<module.path>` there;
- `browser-exclude` lists the modules, by path in `examples`, that a browser can't run, each with what's under it, and the app leaves them out: `feeds.yfinance`, whose client needs curl_cffi, `feeds.bls` and `feeds.fama_and_french`, whose hosts haven't been checked for the `Access-Control-Allow-Origin` header a browser needs to read them, and `feeds.twelvedata`, which needs a key in a workspace variable, which the app doesn't give bricks yet. Of the Link Bricks, it lists `db.duckdb`, `db.postgres` with `db.alchemy`, `db.bigquery`, `db.snowflake` and `apis.fred`, and the APIs whose hosts haven't been checked: `apis.ecb`, `apis.eurostat` and `apis.imf`. A brick the app keeps can't import an excluded module.

## Update dependencies

`requirements.in` lists the packages the bricks import, and tzdata, the time zone database `zoneinfo` reads where the system has none, as in Pyodide. `requirements.txt` pins them. `pyproject.toml`'s dependencies name the same packages, with lower bounds that both `requirements.txt` and Pyodide's builds meet, and `tests/test_pyproject.py` checks that the two lists match. To update the dependencies, run `./gendevenv.sh`. It creates `.venv`, regenerates `requirements.txt` from `requirements.in` with `pip-compile`, and installs it.
