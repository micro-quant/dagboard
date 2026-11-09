# brickutils: the utility bricks

`brickutils` is the library of general-purpose bricks that every microQuant environment has. A brick is a Python function that a dagboard runs as one of its nodes. The bricks here are small building blocks:
- they convert values between types;
- they pick cells, rows and columns out of dataframes;
- they reshape, filter and combine timeseries;
- they build lists of dates.

The finance examples (market data feeds, indicators, performance and statistics) are in the `examples` library. In the microQuant monorepo this folder is `userlibs/py/brickutils`, and it is kept in sync with its own `mq` repository.

## What's in it

The Python package is `brickutils/`, and a brick's name is its module path inside it. Dagboards refer to a brick by its environment and that path, for example `test.shared/brickutils/series.merge` in the local dev stack.

| Folder | What's there |
|---|---|
| `array/` | Lists: `merge_str_arrays` joins two lists of strings; `schedule` returns evenly spaced UTC timestamps between two dates. |
| `cast/` | Conversions between types and shapes: `bool_to_str`, `float_to_int`, `int_to_float`, `list_to_str`, `single_str_to_list`, `str_to_list`, `series_to_df`, `series_to_ts` and `df_to_ts`. `bytes_to_any.py` is a helper that bricks call to return a file, such as an image, with its MIME type. |
| `df/` | Values out of a dataframe: `filter` (named columns and rows), `get_cell_as_float`, `get_col_as_list`, `select_cell` (a cell's labels), `select_col` (a column's label) and `select_single_cell` (a cell as text). |
| `df/cells/`, `df/rows/` | The label of a single cell or row, such as one selected in a table widget: `cells.get_col_index_value_as_str` and `rows.get_row_index_value_as_str`. |
| `img/` | `read_img_url_to_bytes` downloads an image for a dashboard to show. |
| `series/` | Timeseries: `align_ts_start`, `apply_lag`, `filter`, `filter_single`, `merge`, `multiply` and `sub_series`. `_sample.py` builds sample timeseries for fixtures and tests. |
| `txt/` | Text: `uppercase`. |

Each brick's docstring says what it does, its inputs and its output. The studio shows it, and `brickcheck.py` (below) lists every brick.

## How a brick works

A brick is a module with a function named `handle`:

```python
def handle(txt: str, times: int = 2) -> str:
    '''
    Repeats a text, such as "ab" to "abab".

    :param txt: The text to repeat.
    :param times: How many times to repeat it; 2 when left empty.
    :return: The text, repeated.
    '''
    return txt * times

input_fixtures = dict(txt='ab')
```

- **The type hints are the contract.** The worker reads them to describe the brick's inputs and outputs, and to decode the inputs it receives.
  - Every input needs a type hint, or a default the type can be read from. So does the return value.
  - Return a value of the declared type.
  - The types are `str`, `int`, `float`, `bool`, `bytes`, `datetime.date`, `datetime.datetime`, lists such as `List[str]`, dicts with string keys, `pd.Series` and `pd.DataFrame`.
  - When `handle` returns a `TypedDict`, the brick has one output per key.
- **The docstring is what users see.** Write it for the person building a dagboard: what the brick does, each input with its units, and the output.
- **`input_fixtures` are sample inputs.** It is a dict at module level with a sample value for each input that has no default. The studio uses them as sample inputs, and the brick check calls the brick with them.
- **`brick_kind = 'link'` marks a Link Brick,** a brick that is an API or data client. It runs as any brick does, and the app shows it with its own icon and group. `brick_secrets` lists the names of the secrets it reads from its environment, such as `brick_secrets = ['TWELVEDATA_API_KEY']`: names only, never values, and never as inputs. Multi-user sets them as the runtime's environment variables.
- **Some modules aren't listed.** The worker lists each module that has a `def handle(...)`, except:
  - files whose name starts with `_`;
  - test files: names ending in `_test.py` or starting with `test_`;
  - modules in a folder without an `__init__.py`.

  A module without `handle` is a helper. Bricks can import it, for example `from brickutils.df.value_to_str import value_to_str`, but users don't see it.
- **Bricks run in an empty working folder on a shared worker.** Don't rely on local files or on the current folder. Don't change your inputs: copy them first. Raise an error whose message says what to fix.
- **Dagboards store the brick's name, input names and output type.** Changing any of them breaks existing dagboards. To rename a brick or an input, add the new brick and keep the old one.

## Timeseries

A timeseries input reaches a brick in the shape faasd-worker delivers:
- **Index:** a `pd.Series` with a 3-level MultiIndex `(timestamp, id, field)`, such as `(2024-01-02, "AAPL", "close")`.
  - Series with one value per id, such as returns, have 2 levels: `(timestamp, id)`.
  - The OHLC feeds in `examples` emit 2 levels, `(timestamp, "id.field")`, such as `"AAPL.close"`.
  - A brick should accept what the bricks before it emit.
- **Timestamps:** the `timestamp` level is a `DatetimeIndex` in UTC, `datetime64[ns, UTC]`, whatever zone or dtype the brick before it sent, so date arithmetic such as `.normalize()`, `.year` or adding a `pd.Timedelta` works on it as it is. A brick called from Python with other timestamps, such as `object` ones, can convert them with `pd.to_datetime(..., utc=True)`, which leaves a UTC `DatetimeIndex` as it is.
- **Padding:** the series is padded with NaN to the full product of its index levels. An id with fewer dates than the others (a ragged id) gets NaN rows. Handle missing values per id, so that one short id doesn't cut the others.
- **Precision:** arrays of floats travel as float32, about 7 significant digits.

## Run the tests

The tests are unittest files next to the code, named `<module>_test.py`. From this folder:

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt pytest
python -m pytest
```

Tests should use inputs in the worker's shape: several ids and fields, one ragged id, a UTC `DatetimeIndex` timestamp level and NaN padding. `series/_sample.py` builds them.

## Check every brick

The microQuant monorepo's multi-user dev tools check every brick the way the worker runs it, without starting the stack: they import the module, encode and decode the `input_fixtures`, call `handle` with the network blocked, and check the result against the declared type.
Its dev stack starts a worker for this folder on port 5052, and its tools call a brick there.
The dev tools' README says how to run both.

## The package

`pyproject.toml` makes this folder the Python distribution `microquant-brickutils`, whose import package is `brickutils`, for pip in CPython and micropip in Pyodide. `pip wheel --no-deps .` builds its wheel. The worker images still install `requirements.txt`.

Its `[tool.bricks]` table is for the single-user app, which runs bricks in the browser and lists them from metadata computed when the app is built:
- `name` is what the app calls the library, `brickutils`, so its bricks are `_root.lib/brickutils/<module.path>` there;
- `browser-exclude` lists the modules, by path in `brickutils`, that a browser can't run, each with what's under it, and the app leaves them out. There are none: `img.read_img_url_to_bytes` runs there when the image's host allows cross-origin reads.

## Update dependencies

`requirements.in` lists the packages the bricks import, and `requirements.txt` pins them. `pyproject.toml`'s dependencies name the same packages, with lower bounds that both `requirements.txt` and Pyodide's builds meet, and `pyproject_test.py` checks that the two lists match. To update the dependencies, regenerate `requirements.txt` from `requirements.in` with pip-tools' `pip-compile`, from this folder:

```bash
python3 -m venv .venv && . .venv/bin/activate && pip install pip-tools
pip-compile && pip install -r requirements.txt
```
