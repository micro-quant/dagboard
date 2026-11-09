'''The code the file Link Bricks share: read gives the table in a file's bytes, as read_table's
docstring says, and the bricks download a link's bytes with cached_download.

The parts are in their own modules beside this one: the downloads and shared links (download), a
file's format and its gzip, zip and text encoding (formats), the readers of CSV and TSV
(csv_file), Excel (excel_file), Parquet (parquet_file) and JSON (json_file), the missing values
and decimal commas they share (values), and the conversion of the columns that types names
(convert), with its dates (dates). The bricks import every name from here, so this module
re-exports the names of those modules too. The size limit is sources.MAX_BYTES, which every part
reads when it checks a size.'''
from typing import Dict, List

import pandas as pd

from examples.files import sources
from examples.files.convert import FALSE, KINDS, TRUE, TYPES, convert, kind_name  # noqa: F401
from examples.files.csv_file import DELIMITERS, read_text  # noqa: F401
from examples.files.dates import NUMERIC_DATE  # noqa: F401
from examples.files.download import CACHE_BYTES, LFS_POINTER, cached_download, direct_url, download  # noqa: F401
from examples.files.excel_file import read_excel, sheet_names  # noqa: F401
from examples.files.formats import (  # noqa: F401
    BOMS, EXTENSIONS, FORMATS, MIME_TYPES, bom_encoding, detect_format, read_limited, text_of, too_large, unpack,
)
from examples.files.json_file import read_json
from examples.files.parquet_file import read_parquet
from examples.files.sources import DATA_DIR, MAX_BYTES, WORKSPACE_DATA, file_bytes, local_bytes, local_path, sample_files  # noqa: F401
from examples.files.values import BOOLS, DECIMAL_COMMA, MISSING  # noqa: F401
from examples.utils.frames import encodable


def read(data: bytes, fmt: str, sheet: str = '', delimiter: str = '', header_row: int = 1, columns: List[str] = None,
         types: Dict[str, str] = None, records: str = '', encoding: str = '', name: str = '', mime: str = '') -> pd.DataFrame:
    '''The table in data, read as read_table's docstring says.'''
    if header_row is None:
        header_row = 1
    if int(header_row) != header_row or header_row < 0:
        raise ValueError(f"header_row should be the number of the row with the column names, from 1, or 0 for none, not {header_row}.")
    header = int(header_row) - 1 if header_row else None
    given = fmt
    fmt = detect_format(data, given, name, mime)
    if fmt != 'excel':
        data, held = unpack(data, name)
        if held is not None and not given:
            fmt = detect_format(data, '', held)  # what the gzip or zip held
    if len(data) > sources.MAX_BYTES:
        raise ValueError(too_large())
    decimal_comma = False
    text = {str(col) for col, kind in (types or {}).items() if kind_name(kind) == 'text'}
    if fmt in ('csv', 'tsv'):
        df, sep = read_text(text_of(data, encoding), '\t' if fmt == 'tsv' and not delimiter else delimiter, header, text)
        decimal_comma = sep != ','
    elif fmt == 'excel':
        df = read_excel(data, sheet, header, text)
    elif fmt == 'parquet':
        df = read_parquet(data, columns)
    else:
        df = read_json(text_of(data, encoding), records, name)
    if header is None and fmt in ('csv', 'tsv', 'excel'):
        df.columns = [str(i) for i in range(len(df.columns))]
    df = select(df, columns)
    df = convert(df, types, decimal_comma=decimal_comma)
    return encodable(df.reset_index(drop=True))


def select(df, columns):
    '''df with only columns, in their order; raises LookupError naming any it lacks.'''
    if not columns:
        return df
    names = [str(c) for c in df.columns]
    df.columns = names
    missing = [c for c in columns if c not in names]
    if missing:
        raise LookupError(f"The table has no column {', '.join(repr(c) for c in missing)}: its columns are "
                          f"{', '.join(names[:50])}{' …' if len(names) > 50 else ''}.")
    return df[list(columns)]
