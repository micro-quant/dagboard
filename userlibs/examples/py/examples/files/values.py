'''The cell values the readers and the type conversion share: the text that marks a missing
value, numbers written with a decimal comma, and the header row past a table's end.'''
import datetime
import re

import numpy as np
import pandas as pd

# a number written with a decimal comma, as Excel writes CSV in most European locales, such as 1,5,
# -0,25, 1.234,5 or 1 234,5, or a whole number among them
DECIMAL_COMMA = re.compile(r'^[+-]?(?:\d{1,3}([. \u00a0\u202f])\d{3}(?:\1\d{3})*|\d+)(?:,\d+)?$')
# a number whose thousands a comma groups, with a decimal point or none, as Excel writes CSV in
# English locales a number it shows with thousands separators, such as 1,234.5 or 12,000
COMMA_GROUPED = re.compile(r'^[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$')
# a number with a decimal point or none, as Python reads it
POINT_NUMBER = re.compile(r'^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$')
# the text that pandas reads as a missing value by default, and R and Excel write for one, as NA,
# #N/A or null: missing in a column of numbers or dates, and text in a column of text
MISSING = frozenset(('#N/A', '#N/A N/A', '#NA', '-1.#IND', '-1.#QNAN', '-NaN', '-nan', '1.#IND', '1.#QNAN', '<NA>', 'N/A',
                     'NA', 'NULL', 'NaN', 'None', 'n/a', 'nan', 'null'))
# the text that pandas reads as true or false by default
BOOLS = {'True': True, 'TRUE': True, 'true': True, 'False': False, 'FALSE': False, 'false': False}


def is_missing(value):
    '''Whether value is text that MISSING lists.'''
    return isinstance(value, str) and value.strip() in MISSING


def missing_in_numbers(df, skip=()):
    '''df with each column, but those at the positions skip lists, whose values are numbers, or
    dates in a sheet, or true and false, and text that MISSING lists, read with that text missing,
    as pandas reads a file by default, and each column of only that text read as empty. Text such
    as NA stays text in other columns, as a country code.'''
    for i in range(df.shape[1]):
        s = df.iloc[:, i]
        if i in skip or not (s.dtype == object or pd.api.types.is_string_dtype(s)):
            continue
        marked = s.map(is_missing).astype(bool)
        if not marked.any():
            continue
        rest = s.mask(marked)
        values = rest.dropna()
        if values.empty:
            df.isetitem(i, pd.Series(np.nan, index=s.index))
        elif values.map(lambda v: isinstance(v, bool) or v in BOOLS).all():
            df.isetitem(i, rest.map(lambda v: BOOLS.get(v, v)))
        elif values.map(lambda v: isinstance(v, (datetime.datetime, datetime.date))).all():
            df.isetitem(i, pd.to_datetime(rest))
        elif not values.map(lambda v: isinstance(v, bool)).any():
            numbers = pd.to_numeric(rest, errors='coerce')
            if numbers.notna().sum() == len(values):
                df.isetitem(i, numbers)
    return df


def thousands_grouped(values, decimal_comma):
    '''Whether a comma groups the thousands of values, text such as 1,234.5: in a file whose
    decimal mark is a point, or else when one of them shows a decimal point, after its groups as
    1,234.5 does or alone as 12.5 does, since 1,234 alone could hold a decimal comma there. 1.234
    shows none there, as it could group thousands with a point.'''
    texts = [v.strip() for v in values if isinstance(v, str)]
    grouped = [v for v in texts if COMMA_GROUPED.match(v)]
    return bool(grouped) and (not decimal_comma or any('.' in v for v in grouped)
                              or any('.' in v and POINT_NUMBER.match(v) and not DECIMAL_COMMA.match(v) for v in texts))


def comma_number(text):
    '''text, a number that DECIMAL_COMMA matches, such as 1.234,5, written as Python reads it.'''
    m = DECIMAL_COMMA.match(text)
    if m[1]:
        text = text.replace(m[1], '')
    return text.replace(',', '.')


def past_end(header, rows):
    '''The error for a header row, 0-based, past the last of a table's rows.'''
    return ValueError(f'header_row is {header + 1}, but the table has only {rows} rows; give the number of the row '
                      f'with the column names, from 1 to {rows}, or 0 for none.')
