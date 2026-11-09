'''The table in a workbook's sheet, read with calamine: the sheet chosen by its name or number,
and the table found wherever it starts in the sheet.'''
import datetime
import io

import pandas as pd

from examples.files.values import is_missing, missing_in_numbers, past_end


def read_excel(data, sheet, header, keep=()):
    '''The table in a sheet, read as pandas' read_excel does, but with its empty rows left out, as
    read_csv leaves out empty lines, and the empty columns left of it and right of it, so a table
    that doesn't start at A1 reads as one that does, and header counts rows from the first that
    isn't empty. The columns that keep names, as their names will be, and those whose cells are
    all text cells, are read as text, so a text cell such as 00123 isn't read as a number.'''
    import python_calamine  # the single-user app loads it with the brick
    from pandas.io.parsers import TextParser

    book = pd.ExcelFile(io.BytesIO(data), engine='calamine')
    names = [str(n) for n in book.sheet_names]
    shown = [str(m.name) for m in book.book.sheets_metadata if m.visible == python_calamine.SheetVisibleEnum.Visible]
    name = _sheet(names, sheet, shown)
    rows = _sheet_rows(book.book.get_sheet_by_name(name).to_python(skip_empty_area=False))
    if not rows:
        return pd.DataFrame()
    if header is not None and header >= len(rows):
        raise past_end(header, len(rows))
    width = len(rows[0])
    if header is None:
        names, body = [str(i) for i in range(width)], rows
    else:
        names, body = [str(c) for c in TextParser(rows[:header + 1], header=header).read().columns], rows[header + 1:]
    texts = {i for i in range(width) if names[i] in keep or _text_cells([row[i] for row in body])}
    try:
        # a converter keeps pandas from reading its column's values as numbers
        df = TextParser(rows, header=header, skip_blank_lines=False, converters={i: str for i in texts},
                        keep_default_na=False, na_values=['']).read()
    except pd.errors.EmptyDataError:
        return pd.DataFrame()
    return missing_in_numbers(df, texts)


def _sheet_rows(cells):
    '''A sheet's rows of cells, as calamine gives them, without the rows whose cells are all empty
    and the empty columns at either side, and with each cell as pandas' read_excel gives it: whole
    numbers as int, and dates as datetimes.'''
    def empty(value):
        return value is None or value == ''

    rows = [row for row in cells if not all(empty(v) for v in row)]
    used = [i for i in range(max((len(row) for row in rows), default=0)) if any(i < len(row) and not empty(row[i]) for row in rows)]
    if not used:
        return []
    first, last = used[0], used[-1] + 1
    return [[_cell(v) for v in row[first:last]] + [''] * (last - first - len(row[first:last])) for row in rows]


def _text_cells(values):
    '''Whether a sheet's column of values, as _sheet_rows gives them, has cells and they're all
    text, not counting the text that MISSING lists.'''
    values = [v for v in values if v != '' and not is_missing(v)]
    return bool(values) and all(isinstance(v, str) for v in values)


def _cell(value):
    '''A calamine cell as pandas' read_excel gives it.'''
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, datetime.date) and not isinstance(value, datetime.datetime):
        return datetime.datetime(value.year, value.month, value.day)
    return value


def sheet_names(data):
    '''The names of a workbook's sheets, in order.'''
    import python_calamine  # noqa: F401

    return [str(n) for n in pd.ExcelFile(io.BytesIO(data), engine='calamine').sheet_names]


def _sheet(names, sheet, shown=()):
    '''The name of the sheet that sheet names, among names, by its name or its number from 1, or,
    when it's empty, the first sheet that shown, the sheets that aren't hidden, has: Excel opens a
    workbook on one, and a hidden sheet first, such as a template's lists, isn't the user's table.'''
    if not names:
        raise ValueError('The workbook has no sheets.')
    sheet = '' if sheet is None else str(sheet).strip()
    if not sheet:
        return next((name for name in names if name in shown), names[0])
    if sheet in names:
        return sheet
    lowered = {n.lower(): n for n in names}
    if sheet.lower() in lowered:
        return lowered[sheet.lower()]
    if sheet.isdigit() and 1 <= int(sheet) <= len(names):
        return names[int(sheet) - 1]
    raise LookupError(f"The workbook has no sheet '{sheet}': its sheets are {', '.join(names)}. Give a name, or a number from 1.")
