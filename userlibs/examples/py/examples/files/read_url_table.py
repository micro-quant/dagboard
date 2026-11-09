import pandas as pd
import examples.files.client as files
from typing import Dict, List

def handle(url: str, format: str = '', sheet: str = '', delimiter: str = '', header_row: int = 1, columns: List[str] = None,
           types: Dict[str, str] = None, records: str = '', encoding: str = '') -> pd.DataFrame:
    '''Reads a table from a file at a public or shared link: CSV, TSV, Excel, Parquet or JSON.

    Editions: multi-user and single-user. In single-user the browser downloads the file, so its
    host must allow cross-origin reads (Access-Control-Allow-Origin), as raw.githubusercontent.com
    and S3 or GCS buckets set up for it do; the error says so when it doesn't. Signed and private
    files need the cloud drive connection instead.

    Args:
        url: the link. Shared links are turned into the file's download link:
            - a Google Sheets link, or a published one, gives its CSV export of the tab the link
              shows (the sheet must be shared with anyone who has the link); a link that
              already downloads, such as gviz/tq?tqx=out:csv&sheet=<tab name>, or a published
              one with its own output=, is kept as it is;
            - a Dropbox link, a OneDrive link or a SharePoint one, shared with anyone;
            - a GitHub file's page gives its raw file, the file itself when it's kept in Git LFS;
            - s3://bucket/key and gs://bucket/object give a public object, and so does a Cloud
              Console link to one.
        format: csv, tsv, excel, parquet or json; empty to tell from the host's content type,
            the link's ending or the first bytes.
        sheet: Excel only: the sheet's name, or its number from 1; empty for the first sheet that isn't hidden.
            Its empty rows, and the empty columns at the table's sides, are left out.
        delimiter: CSV only: the character between values; empty to guess it. When it isn't a
            comma, numbers with a decimal comma, such as 1,5, read as numbers, as read_table's;
            so do numbers whose thousands commas group, such as 1,234.5, and a first line such as
            sep=; names the delimiter.
        header_row: the row with the column names, counting from 1, after skipping empty lines
            or rows; 0 when there are none.
        columns: the columns to keep, in this order; empty for all.
        types: a type for each column to convert, by name: text, int, float, bool, date or
            datetime, as read_table's: text keeps values such as 00123 as they are; date_dmy
            and datetime_dmy read 01/02/2024 day-first.
        records: JSON only: the path of keys to the list of records, such as data.items.
        encoding: the text's encoding; empty for UTF-16 by its byte order mark, else UTF-8, or
            Windows-1252.

    Returns:
        The table, with a row index from 0. Files up to 20 MB are kept for 10 minutes, so a
        dagboard that recomputes doesn't download them again; larger ones, up to 200 MB, aren't.
        Text such as NA or None stays text in a text column, and is missing in a column of
        numbers or dates, as read_table's.
    '''
    data, mime = files.cached_download(url)
    return files.read(data, format, sheet=sheet, delimiter=delimiter, header_row=header_row, columns=columns, types=types,
                      records=records, encoding=encoding, name=files.direct_url(url), mime=mime)


brick_kind = 'link'
input_fixtures = dict(url='https://raw.githubusercontent.com/datasets/gdp/main/data/gdp.csv',
                      columns=['Country Code', 'Year', 'Value'])
