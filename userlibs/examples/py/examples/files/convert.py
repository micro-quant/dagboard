'''The columns a brick's types input names, converted: text, int, float, bool, date or datetime,
each refusing values that don't read as its type.'''
import numpy as np
import pandas as pd

from examples.files.dates import datetimes
from examples.files.values import COMMA_GROUPED, DECIMAL_COMMA, comma_number, is_missing, thousands_grouped

TYPES = ('text', 'int', 'float', 'bool', 'date', 'datetime', 'date_dmy', 'datetime_dmy')
TRUE, FALSE = {'true', 't', 'yes', 'y', '1'}, {'false', 'f', 'no', 'n', '0'}
KINDS = {'str': 'text', 'string': 'text', 'integer': 'int', 'number': 'float', 'boolean': 'bool', 'timestamp': 'datetime'}


def convert(df, types, decimal_comma=False):
    '''df with the columns that types names converted: text, int, float, bool, date or datetime,
    and date_dmy or datetime_dmy for numeric dates read day-first. int and float read numbers with
    a decimal comma, such as 1,5, too when decimal_comma, as in a file whose delimiter isn't a
    comma, and numbers whose thousands commas group, such as 1,234.5, when thousands_grouped says
    so of the column.'''
    if not types:
        return df
    df = df.copy()
    df.columns = [str(c) for c in df.columns]
    for col, kind in types.items():
        kind = kind_name(kind)
        if col not in df.columns:
            raise LookupError(f"types names column '{col}', which the table doesn't have.")
        if kind not in TYPES:
            raise ValueError(f"The type of '{col}' should be one of {', '.join(TYPES)}, not '{kind}'.")
        s = df[col]
        if kind != 'text':
            s = s.mask(s.map(is_missing).astype(bool))
        if kind == 'text':
            df[col] = s.map(lambda v: None if pd.isna(v) else str(v))
        elif kind in ('int', 'float'):
            text = s.dtype == object or pd.api.types.is_string_dtype(s)
            grouped = text and thousands_grouped(s.dropna().tolist(), decimal_comma)
            numbers = pd.to_numeric(s.map(lambda v, grouped=grouped: _number_text(v, decimal_comma, grouped)) if text else s, errors='coerce')
            bad = numbers.isna() & s.notna() & (s.astype(str).str.strip() != '')
            if bad.any():
                raise ValueError(f"Column '{col}' has values that aren't numbers, such as {s[bad].iloc[0]!r}.")
            if kind == 'int':
                floats = numbers.astype(float)
                fractional = numbers.notna() & ~(np.isfinite(floats) & (floats == np.floor(floats)))
                if fractional.any():
                    value = s[fractional].iloc[0]
                    value = value.item() if isinstance(value, np.generic) else value
                    raise ValueError(f"Column '{col}' has values that aren't whole numbers, such as {value!r}; use float.")
                # int64 would wrap a larger number around into a negative one
                if numbers.dtype == np.uint64:
                    big = numbers > np.iinfo(np.int64).max
                elif pd.api.types.is_float_dtype(numbers):
                    big = (floats >= 2.0 ** 63) | (floats < -2.0 ** 63)
                else:
                    big = pd.Series(False, index=numbers.index)
                if big.any():
                    value = s[big].iloc[0]
                    value = value.item() if isinstance(value, np.generic) else value
                    raise ValueError(f"Column '{col}' has numbers too large for int, such as {value!r}; use text for ids, "
                                     "or float.")
            df[col] = numbers.astype('int64') if kind == 'int' and not numbers.isna().any() else numbers.astype(float)
        elif kind == 'bool':
            df[col] = s.map(_bool).astype('boolean')
        else:
            when = datetimes(s, col, dayfirst=True if kind.endswith('_dmy') else None)
            df[col] = when.dt.normalize() if kind in ('date', 'date_dmy') else when
    return df


def kind_name(kind):
    '''A type of types, by its name or another name for it, such as string for text.'''
    kind = str(kind).strip().lower()
    return KINDS.get(kind, kind)


def _number_text(value, decimal_comma=False, grouped=False):
    if isinstance(value, str):
        text = value.strip()
        if grouped and COMMA_GROUPED.match(text):
            return text.replace(',', '')
        m = DECIMAL_COMMA.match(text) if decimal_comma else None
        # 1.234 alone could be either way, so it reads as a decimal point
        if m and (',' in text or (m[1] and m[1] != '.')):
            return comma_number(text)
        return text or None
    return value


def _bool(value):
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return pd.NA
    if isinstance(value, bool):
        return value
    text = str(value).strip().lower()
    if text in TRUE:
        return True
    if text in FALSE:
        return False
    if text == '':
        return pd.NA
    raise ValueError(f"'{value}' isn't true or false.")
