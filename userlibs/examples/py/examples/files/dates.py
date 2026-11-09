'''A column's values read as UTC datetimes, for the types date and datetime: numeric dates
day-first or month-first, and numbers as years, YYYYMMDD dates or Unix times.'''
import re

import numpy as np
import pandas as pd

# a date written with its day and month as numbers, such as 31/01/2024, 31.01.24 or 01-31-2024
NUMERIC_DATE = re.compile(r'^\s*(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?=$|[\sT])(.*)$', re.S)


def _numeric_datetimes(s, col):
    '''A column of numbers as UTC datetimes, by the shape that all its values share: 4-digit whole
    numbers are years, as 1 January; 8-digit ones are YYYYMMDD dates; numbers of 9 to 11 digits are
    Unix times in seconds, and of 12 to 14 digits in milliseconds. Raises ValueError naming col and
    a value that fits none, or another shape than the column's first value, rather than read a
    number as nanoseconds since 1970 as pd.to_datetime does.'''
    values = s.dropna()
    if values.empty:
        return pd.to_datetime(s.astype(float), utc=True)
    numbers = values.astype(float)
    whole = np.isfinite(numbers) & (numbers == np.floor(numbers))
    shapes = pd.Series('', index=values.index, dtype=object)
    shapes[whole & (numbers >= 1000) & (numbers <= 9999)] = 'year'
    ymd = whole & (numbers >= 10000101) & (numbers <= 99991231)
    if ymd.any():
        days = pd.to_datetime(numbers[ymd].astype('int64').astype(str), format='%Y%m%d', errors='coerce')
        shapes[days[days.notna()].index] = 'ymd'
    shapes[(numbers >= 1e8) & (numbers < 1e11)] = 's'
    shapes[(numbers >= 1e11) & (numbers < 1e14)] = 'ms'
    kind = shapes.iloc[0]
    bad = shapes != kind
    if not kind or bad.any():
        value = values[bad].iloc[0] if kind else values.iloc[0]
        value = value.item() if isinstance(value, np.generic) else value
        value = int(value) if isinstance(value, float) and value.is_integer() else value
        raise ValueError(f"Column '{col}' has numbers that don't read as dates, such as {value!r}: dates as numbers "
                         "are years such as 2024, YYYYMMDD dates such as 20240131, or Unix times in seconds or "
                         "milliseconds, all in one shape.")
    if kind in ('year', 'ymd'):
        text = numbers.astype('int64').astype(str)
        parsed = pd.to_datetime(text, format='%Y' if kind == 'year' else '%Y%m%d', utc=True)
    else:
        parsed = pd.to_datetime(numbers, unit=kind, utc=True)
    return parsed.reindex(s.index)


def datetimes(s, col, dayfirst=None):
    '''s as UTC datetimes. Numeric dates, such as 01/02/2024, read day-first when dayfirst, or,
    when it's None, when a value of s can only be day-first, as 31/01/2024, else month-first: the
    same in any row order. Numbers read as _numeric_datetimes says. Raises ValueError naming col
    and a value that doesn't read.'''
    if pd.api.types.is_numeric_dtype(s) and not pd.api.types.is_bool_dtype(s):
        return _numeric_datetimes(s, col)
    if not (s.dtype == object or pd.api.types.is_string_dtype(s)):
        return pd.to_datetime(s, utc=True, errors='raise')
    numeric = {v: m for v in pd.unique(s.dropna()) if isinstance(v, str) and (m := NUMERIC_DATE.match(v))}
    guessed = dayfirst is None
    if guessed:
        dayfirst = any(int(m[1]) > 12 for m in numeric.values())

    def iso(value):
        m = numeric.get(value) if isinstance(value, str) else None
        if m is None:
            return value
        day, month = (m[1], m[3]) if dayfirst else (m[3], m[1])
        if not 1 <= int(month) <= 12:
            raise ValueError(f"Column '{col}' has dates that read neither day-first nor month-first, such as {value!r}."
                             if guessed else f"Column '{col}' has values that aren't day-first dates, such as {value!r}.")
        year = int(m[4]) if len(m[4]) == 4 else int(m[4]) + (2000 if int(m[4]) < 69 else 1900)  # as strptime's %y
        return f'{year:04d}-{int(month):02d}-{int(day):02d}{m[5]}'

    text = s.map(iso) if numeric else s
    try:
        return pd.to_datetime(text, utc=True, errors='raise')
    except (ValueError, TypeError, OverflowError):
        pass  # values in more than one format, or ones that aren't dates: each on its own
    parsed = pd.to_datetime(text, utc=True, errors='coerce', format='mixed')
    bad = parsed.isna() & s.notna() & (s.astype(str).str.strip() != '')
    if bad.any():
        raise ValueError(f"Column '{col}' has values that aren't dates, such as {s[bad].iloc[0]!r}.")
    return parsed
