'''The table in a CSV or TSV file's text: its delimiter guessed when it isn't given, a line with
more values than the header refused, and numbers with decimal commas read as numbers in a file
whose delimiter isn't a comma, numbers whose thousands commas group, such as 1,234.5, read as
numbers, and a first line such as sep=;, as Excel reads it, naming the delimiter.'''
import csv
import io
import re
import warnings

import pandas as pd

from examples.files.values import (
    COMMA_GROUPED, DECIMAL_COMMA, POINT_NUMBER, comma_number, is_missing, missing_in_numbers, past_end, thousands_grouped,
)

DELIMITERS = ',;\t|'
# a first line that names the delimiter, as Excel reads it and doesn't show it
SEP_LINE = re.compile(r'\ufeff?sep=([^\r\n"])[ \t]*(?:\r\n|\r|\n|$)', re.IGNORECASE)


def read_text(text, delimiter, header, keep=()):
    '''The table in text, and the delimiter it was read with. The columns that keep names, as
    their names will be, are read as the text the file has, such as 00123; in a file whose
    delimiter isn't a comma, another text column of numbers with decimal commas, such as 1,5,
    reads as float, and in any file a column of numbers whose thousands commas group, such as
    1,234.5, reads as numbers, when thousands_grouped says so. A first line such as sep=; names the
    delimiter, unless delimiter is given, and isn't a row.'''
    named = SEP_LINE.match(text)
    if named:
        text = text[named.end():]
    sep = delimiter if delimiter else named[1] if named else _sniff(text, header or 0)
    if sep == '\\t':
        sep = '\t'
    if not text.strip():
        return pd.DataFrame(), sep
    # index_col=False: a line with a value more than the header, as some files end each line with
    # a delimiter, keeps its first value as data
    try:
        # header=None numbers the columns from 0, which read() names '0', '1' and on
        dtype = {name: str for col in keep for name in ([int(col)] if header is None and col.isdigit() else [col])}
        # pandas only warns when it cuts a line's values past the header's last column
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter('always', pd.errors.ParserWarning)
            df = pd.read_csv(io.StringIO(text), sep=sep, header=header, index_col=False, skipinitialspace=sep != '\t',
                             dtype=dtype or None, keep_default_na=False, na_values=[''])
        if header is not None and any(issubclass(w.category, pd.errors.ParserWarning) for w in caught):
            _check_width(text, sep, header, len(df.columns))
    except pd.errors.ParserError:
        rows = _text_rows(text, sep)
        if header is not None and header >= rows:
            raise past_end(header, rows) from None
        raise
    skip = {i for i, col in enumerate(df.columns) if str(col) in keep}
    if sep != ',':
        for i, col in enumerate(df.columns):
            if i in skip:
                continue
            s = df[col]
            if s.dtype == object or pd.api.types.is_string_dtype(s):
                s = s.mask(s.map(is_missing).astype(bool))
                values = [v.strip() for v in s.dropna() if isinstance(v, str)]
                if (values and len(values) == s.notna().sum() and any(',' in v for v in values)
                        and all(DECIMAL_COMMA.match(v) for v in values)):
                    df[col] = s.map(lambda v: comma_number(v.strip()) if isinstance(v, str) else v).astype(float)
    for i, col in enumerate(df.columns):
        s = df[col]
        if i in skip or not (s.dtype == object or pd.api.types.is_string_dtype(s)):
            continue
        s = s.mask(s.map(is_missing).astype(bool))
        values = [v.strip() for v in s.dropna() if isinstance(v, str)]
        if (values and len(values) == s.notna().sum() and thousands_grouped(values, sep != ',')
                and all(COMMA_GROUPED.match(v) or POINT_NUMBER.match(v) for v in values)):
            df[col] = pd.to_numeric(s.map(lambda v: v.strip().replace(',', '') if isinstance(v, str) else v))
    return missing_in_numbers(df, skip), sep


def _check_width(text, sep, header, width):
    '''Raises ValueError naming the first line below the header, the row header counts from 0
    among the lines that aren't empty, with a value past the header's width columns, which pandas
    would leave out. A line that only ends with the delimiter, as some files write each line, has
    no such value.'''
    if len(sep) != 1:
        return
    rows = csv.reader(io.StringIO(text), delimiter=sep, skipinitialspace=sep != '\t')
    seen = 0
    for row in rows:
        if not row:
            continue
        seen += 1
        if seen > header + 1 and len(row) > width and any(value.strip() for value in row[width:]):
            shown = 'a tab' if sep == '\t' else f"'{sep}'"
            raise ValueError(f"Line {rows.line_num} has {len(row)} values, but the header names only {width} "
                             f"column{'s' if width != 1 else ''}, so values would be lost. When the values aren't "
                             f"separated by {shown}, give the delimiter, such as ; for numbers with decimal commas.")


def _text_rows(text, sep):
    '''How many rows a text file has, not counting empty lines, as pandas counts them for its header.'''
    if len(sep) != 1:
        return sum(1 for line in text.splitlines() if line.strip())
    return sum(1 for row in csv.reader(io.StringIO(text), delimiter=sep) if row)


def _sniff(text, header=0):
    '''The delimiter of text, guessed from the header row, which header counts from 0 among the
    lines that aren't empty, and the lines after it: lines above it, such as a title, have their own
    punctuation.'''
    lines = [line for line in text[:65536 * (header + 1)].splitlines() if line.strip()]
    sample = '\n'.join(lines[header:header + 50])
    try:
        return csv.Sniffer().sniff(sample, delimiters=DELIMITERS).delimiter
    except csv.Error:
        return ','
