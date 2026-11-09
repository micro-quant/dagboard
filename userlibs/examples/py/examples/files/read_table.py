import pandas as pd
import examples.files.client as files
from typing import Dict, List

def handle(file: bytes = None, path: str = '', format: str = '', sheet: str = '', delimiter: str = '', header_row: int = 1,
           columns: List[str] = None, types: Dict[str, str] = None, records: str = '', encoding: str = '') -> pd.DataFrame:
    '''Reads a table from a file: CSV, TSV, Excel, Parquet or JSON.

    Editions: multi-user and single-user. In single-user the file's bytes stay in the browser.

    Args:
        file: a file the user picks in a File input. When given, path is ignored.
        path: where the file is when no file is given: a path in the workspace's data folder, such
            as data/sales.csv, where the edition gives bricks the workspace's files (single-user),
            or the name of a sample file of the examples package, such as positions.csv.
        format: csv, tsv, excel, parquet or json; empty to tell from the file's type, its name's
            ending or its first bytes. Excel covers .xlsx, .xlsm, .xlsb, .xls and .ods.
        sheet: Excel only: the sheet's name, or its number from 1; empty for the first sheet that isn't hidden.
            The table can start anywhere in the sheet: its empty rows, and the empty columns at
            the table's sides, are left out.
        delimiter: CSV only: the character between values, such as ; or |; empty to guess it from
            the first lines. When it isn't a comma, numbers written with a decimal comma, as
            Excel writes CSV in most European locales, such as 1,5 or 1.234,5, read as numbers.
            Numbers whose thousands commas group, as Excel writes them in English locales, such as
            1,234.5 or 12,000, read as numbers in a comma-delimited file, and in others in a column
            where a number shows a decimal point, as 1,234.5 or 12.5 does. A first line such as
            sep=;, which Excel reads as the delimiter, names it, and isn't a row.
        header_row: the row with the column names, counting from 1, after skipping empty lines,
            or a sheet's empty rows; the rows above it are left out. 0 when the file has no
            names: the columns are then numbered from 0. Not for Parquet or JSON.
        columns: the columns to keep, in this order; empty for all.
        types: a type for each column to convert, by name: text, int, float, bool, date or
            datetime. A text column keeps each value as the file has it, such as the zip code
            00123 or the phone number +4930123456. An int column refuses numbers that aren't whole, and one with empty cells
            becomes float. Dates and datetimes are UTC. Dates with the day and month as numbers,
            such as 01/02/2024, read day-first when one in the column can only be day-first, as
            31/01/2024 can, and month-first otherwise; date_dmy and datetime_dmy read them
            day-first. A column of numbers reads as dates by the shape its values share: years
            such as 2024 as 1 January, YYYYMMDD numbers such as 20240131, and Unix times in
            seconds, or in milliseconds when they have 12 to 14 digits; other numbers are refused.
        records: JSON only: the path of keys to the list of records, such as data or
            result.items; empty to find the one list of records in the file.
        encoding: the text's encoding, such as latin-1; empty for UTF-16 when the file starts
            with its byte order mark, as Excel's Unicode Text export does, else UTF-8, or
            Windows-1252 when the file isn't UTF-8.

    Returns:
        The table, with a row index from 0 and the file's column names. A gzip file or a zip of
        one file is opened first. A column that mixes kinds of values, such as numbers and text,
        is read as text, and so is an Excel column of text cells, as 00123. Only empty cells are
        missing in a text column: text such as NA, None or null stays text, as Namibia's country
        code NA. In a column of numbers, dates, or true and false, NA, N/A, #N/A, null, None and
        NaN are missing, as R and Excel write a missing value, and so is a column of only those.
        Excel's error values, such as #N/A from a formula, are missing too. A Parquet file's index
        with names, such as the dates pandas saved as a time series' index, reads as its first
        columns.
    '''
    data, mime = files.file_bytes(file)
    name = ''
    if data is None:
        data, name = files.local_bytes(path), path
    return files.read(data, format, sheet=sheet, delimiter=delimiter, header_row=header_row, columns=columns, types=types,
                      records=records, encoding=encoding, name=name, mime=mime)


brick_kind = 'link'
input_fixtures = dict(path='ecb_euro_rates_monthly.csv', columns=['date', 'USD', 'GBP', 'JPY'], types={'date': 'date'})
