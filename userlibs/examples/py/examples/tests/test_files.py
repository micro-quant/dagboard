"""The file Link Bricks, files.read_table and files.read_url_table, on files made here: CSV, TSV,
JSON, Excel (a workbook written as its XML parts), Parquet (written with pyarrow), gzipped and
zipped. The links are answered by a fake of the web."""
import gzip
import io
import json
import os
import tempfile
import unittest
import unittest.mock
import zipfile

import pandas as pd

import examples.files.client as files
import examples.files.download as download
import examples.files.sources as sources
from examples.files.read_table import handle as read_table
from examples.files.read_url_table import handle as read_url_table

from .http_fakes import FakeWeb, Response, clear_caches

RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
HIDDEN = ' state="hidden"'


def workbook(sheets, hidden=()):
    '''An .xlsx file of sheets, {name: rows}, with text cells as inline strings, and no cell for
    None, and the sheets that hidden names hidden.'''
    def cell(ref, value):
        if value is None:
            return ''
        if isinstance(value, str):
            return f'<c r="{ref}" t="inlineStr"><is><t>{value}</t></is></c>'
        return f'<c r="{ref}"><v>{value}</v></c>'

    parts = {
        '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                               '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                               '<Default Extension="xml" ContentType="application/xml"/>'
                               '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                               + ''.join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.'
                                         'openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' for i in range(1, len(sheets) + 1))
                               + '</Types>',
        '_rels/.rels': f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship '
                       f'Id="rId1" Type="{RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        'xl/workbook.xml': f'<workbook xmlns="{MAIN}" xmlns:r="{RELS}"><sheets>'
                           + ''.join(f'<sheet name="{name}" sheetId="{i}"{HIDDEN if name in hidden else ""} r:id="rId{i}"/>'
                                     for i, name in enumerate(sheets, 1))
                           + '</sheets></workbook>',
        'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                                      + ''.join(f'<Relationship Id="rId{i}" Type="{RELS}/worksheet" Target="worksheets/sheet{i}.xml"/>'
                                                for i in range(1, len(sheets) + 1)) + '</Relationships>',
    }
    for i, rows in enumerate(sheets.values(), 1):
        xml = ''.join(f'<row r="{r}">' + ''.join(cell(f'{chr(65 + c)}{r}', v) for c, v in enumerate(row)) + '</row>'
                      for r, row in enumerate(rows, 1))
        parts[f'xl/worksheets/sheet{i}.xml'] = f'<worksheet xmlns="{MAIN}"><sheetData>{xml}</sheetData></worksheet>'
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w') as z:
        for name, xml in parts.items():
            z.writestr(name, xml)
    return out.getvalue()


def parquet(df):
    import pyarrow as pa
    import pyarrow.parquet as pq

    out = io.BytesIO()
    pq.write_table(pa.Table.from_pandas(df, preserve_index=False), out)
    return out.getvalue()


def zipped(name, data):
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w') as z:
        z.writestr(name, data)
    return out.getvalue()


class AnyFile:
    '''A File input as bricks get it: the wire Any, with its MIME type and bytes.'''

    def __init__(self, value, type_ref=''):
        self.value, self.type_ref = value, type_ref


CSV = b'date,ticker,close\n2024-01-02,AAPL,185.5\n2024-01-03,AAPL,184.25\n2024-01-02,MSFT,370.0\n'


class TestReadTable(unittest.TestCase):

    def test_reads_a_sample_file_by_name_with_columns_and_types(self):
        df = read_table(path='ecb_euro_rates_monthly.csv', columns=['date', 'USD'], types={'date': 'date'})
        self.assertEqual(list(df.columns), ['date', 'USD'])
        self.assertEqual(df['date'].iloc[0], pd.Timestamp('1999-01-29', tz='UTC'))
        self.assertGreater(len(df), 300)
        self.assertEqual(list(df.index[:3]), [0, 1, 2])

    def test_reads_a_picked_csv_guessing_the_delimiter(self):
        df = read_table(file=AnyFile(CSV.replace(b',', b';'), 'text/csv'))
        self.assertEqual(list(df.columns), ['date', 'ticker', 'close'])
        self.assertEqual(df['close'].tolist(), [185.5, 184.25, 370.0])

    def test_reads_decimal_commas_when_the_delimiter_isnt_a_comma(self):
        df = read_table(file='a;b;c;d\n1,5;2;1.234,5;1,5 kg\n-0,25;3;1\u00a0000;2 kg\n;4;7;x\n'.encode())
        self.assertEqual(df['a'].tolist()[:2], [1.5, -0.25])
        self.assertTrue(pd.isna(df['a'][2]))
        self.assertEqual(df['b'].tolist(), [2, 3, 4])
        self.assertEqual(df['c'].tolist(), [1234.5, 1000.0, 7.0])
        self.assertEqual(df['d'].tolist(), ['1,5 kg', '2 kg', 'x'])  # text stays text
        self.assertEqual(read_table(file=b'a\tb\n1,5\t2\n', format='tsv')['a'].tolist(), [1.5])
        self.assertEqual(read_table(file=b'a|b\n1,5|2\n', delimiter='|')['a'].tolist(), [1.5])
        self.assertEqual(read_table(file=b'a;b\n1.5;2\n2.25;3\n')['a'].tolist(), [1.5, 2.25])  # decimal points as before
        self.assertEqual(read_table(file=b'a,b\n"1,5",2\n')['a'].tolist(), ['1,5'])  # a comma-delimited file as before
        # types: a column with a decimal comma and a decimal point, which isn't read as numbers by itself
        df = read_table(file=b'a;b\n1,5;2,0\n2.5;3,0\n', types={'a': 'float', 'b': 'int'})
        self.assertEqual(df.to_dict('list'), {'a': [1.5, 2.5], 'b': [2, 3]})
        with self.assertRaisesRegex(ValueError, "Column 'a' has values that aren't numbers, such as '1,5'"):
            read_table(file=b'a,b\n"1,5",2\n', types={'a': 'float'})

    def test_reads_numbers_whose_thousands_commas_group(self):
        # as Excel saves a CSV in an English locale, with each number as it shows it
        df = read_table(file=b'name,amount,units,code\nA,"1,234.50","12,000",007\nB,-987.5,"1,000,000",008\nC,,7,x\n')
        self.assertEqual(df['amount'].tolist()[:2], [1234.5, -987.5])
        self.assertTrue(pd.isna(df['amount'][2]))
        self.assertEqual(df['units'].tolist(), [12000, 1000000, 7])
        self.assertEqual(df['code'].tolist(), ['007', '008', 'x'])
        # not a comma that groups no thousands, or a value with a leading zero
        self.assertEqual(read_table(file=b'a,b\n"1,2345","01,234"\n').to_dict('list'), {'a': ['1,2345'], 'b': ['01,234']})
        # where the delimiter isn't a comma, only in a column where one shows a decimal point
        df = read_table(file=b'a;b\n1,234.50;1,234\n2,000;2\n')
        self.assertEqual(df.to_dict('list'), {'a': [1234.5, 2000.0], 'b': [1.234, 2.0]})
        # or where another number shows one, which a decimal comma can't write
        for types in (None, {'a': 'float'}):
            df = read_table(file=b'a\tb\n1,234\tx\n12.5\ty\n', types=types)
            self.assertEqual(df['a'].tolist(), [1234.0, 12.5])
            df = read_table(file=b'a|b\n"2,000"|x\n0.75|y\n', types=types)
            self.assertEqual(df['a'].tolist(), [2000.0, 0.75])
        # but not 1.234, which a decimal comma's file may write for a thousand
        df = read_table(file=b'a;b\n1,234;x\n1.234;y\n', types={'a': 'float'})
        self.assertEqual(df['a'][0], 1.234)
        # types int and float read them too
        df = read_table(file=b'a,b\n"1,234.50","12,000"\n3,4\n', types={'a': 'float', 'b': 'int'})
        self.assertEqual(df.to_dict('list'), {'a': [1234.5, 3.0], 'b': [12000, 4]})
        df = read_table(file=b'a;b\n"1,234.50";"12,000"\n"2,000";"1,5"\n', types={'a': 'float', 'b': 'float'})
        self.assertEqual(df.to_dict('list'), {'a': [1234.5, 2000.0], 'b': [12.0, 1.5]})

    def test_a_sep_first_line_names_the_delimiter(self):
        # Excel reads a first line sep=; as the delimiter, and doesn't show it
        self.assertEqual(read_table(file=b'sep=;\na;b\n1,5;2\n').to_dict('list'), {'a': [1.5], 'b': [2]})
        self.assertEqual(read_table(file=b'\xef\xbb\xbfSEP=|\r\na|b\r\n1|2\r\n').to_dict('list'), {'a': [1], 'b': [2]})
        self.assertEqual(read_table(file=b'sep=;\na;b\n1;2\n', delimiter=';').to_dict('list'), {'a': [1], 'b': [2]})
        self.assertEqual(read_table(file=b'sep=,\nnote\na,b\n1,2\n', header_row=2).to_dict('list'), {'a': [1], 'b': [2]})

    def test_refuses_values_past_the_headers_last_column_rather_than_lose_them(self):
        # one column of numbers with decimal commas, whose delimiter reads as a comma
        with self.assertRaisesRegex(ValueError, r"Line 2 has 2 values, but the header names only 1 column, "):
            read_table(file=b'price\n1,5\n2,5\n3,25\n')
        self.assertEqual(read_table(file=b'price\n1,5\n2,5\n3,25\n', delimiter=';')['price'].tolist(), [1.5, 2.5, 3.25])
        with self.assertRaisesRegex(ValueError, r"Line 3 has 3 values, but the header names only 2 columns, "):
            read_table(file=b'a,b\n\n1,2,3\n4,5,6\n')
        # a line that only ends with the delimiter loses nothing
        self.assertEqual(read_table(file=b'a,b\n1,2,\n4,5,\n').to_dict('list'), {'a': [1, 4], 'b': [2, 5]})
        self.assertEqual(read_table(file=b'note\nx\n\na,b\n1,2,\n', header_row=3).to_dict('list'), {'a': [1], 'b': [2]})

    def test_reads_tsv_a_header_row_below_notes_and_files_without_names(self):
        self.assertEqual(read_table(file=b'a\tb\n1\t2\n', format='tsv').to_dict('list'), {'a': [1], 'b': [2]})
        df = read_table(file=b'Prices, as of today\n' + CSV, header_row=2)
        self.assertEqual(list(df.columns), ['date', 'ticker', 'close'])
        df = read_table(file=b'1,x\n2,y\n', header_row=0)
        self.assertEqual(df.to_dict('list'), {'0': [1, 2], '1': ['x', 'y']})

    def test_guesses_the_delimiter_from_the_header_row_down(self):
        report = b'Report generated 2024-01-01\nSource: bank\nA;B;C\n1;2;3\n4;5;6\n'
        self.assertEqual(read_table(file=report, header_row=3).to_dict('list'), {'A': [1, 4], 'B': [2, 5], 'C': [3, 6]})
        self.assertEqual(read_table(file=b'\n\ntitle, here\n\na;b\n1,5;2\n', header_row=2).to_dict('list'), {'a': [1.5], 'b': [2]})

    def test_a_header_row_past_the_end_is_counted_from_1(self):
        message = r'^header_row is 4, but the table has only 3 rows; give .* from 1 to 3, or 0 for none\.$'
        with self.assertRaisesRegex(ValueError, message):
            read_table(file=b'a,b\n1,2\n\n3,4\n', header_row=4)  # the empty line isn't a row
        with self.assertRaisesRegex(ValueError, message):
            read_table(file=b'a;b\n"1\n2";2\n3;4\n', header_row=4)  # nor is a line inside quotes
        book = workbook({'Prices': [['day', 'close'], ['2024-01-02', 1.5], ['2024-01-03', 2.25]]})
        with self.assertRaisesRegex(ValueError, message):
            read_table(file=book, header_row=4)
        self.assertEqual(list(read_table(file=book, header_row=3).columns), ['2024-01-03', '2.25'])

    def test_reads_windows_1252_text(self):
        df = read_table(file='name,city\nRené,Zürich\n'.encode('cp1252'))
        self.assertEqual(df['name'].tolist(), ['René'])

    def test_reads_utf_16_text_by_its_byte_order_mark(self):
        for encoding in ('utf-16', 'utf-16-le', 'utf-16-be', 'utf-32'):
            bom = {'utf-16-le': '\ufeff', 'utf-16-be': '\ufeff'}.get(encoding, '')
            with self.subTest(encoding=encoding):
                # Excel's Unicode Text export: tab-separated UTF-16 LE with a BOM, read as CSV for its .txt
                df = read_table(file=(bom + 'a\tb\r\nRené\t2\r\n').encode(encoding))
                self.assertEqual(df.to_dict('list'), {'a': ['René'], 'b': [2]})
        df = read_table(file=json.dumps([{'x': 1}, {'x': 2}]).encode('utf-16'))
        self.assertEqual(df['x'].tolist(), [1, 2])
        self.assertEqual(read_table(file='\ufeffa,b\nRené,1\n'.encode('utf-8')).to_dict('list'), {'a': ['René'], 'b': [1]})

    def test_reads_json_records_and_json_lines(self):
        payload = {'meta': {'n': 2}, 'data': {'items': [{'id': 'a', 'price': {'usd': 1}}, {'id': 'b', 'price': {'usd': 2}}]}}
        df = read_table(file=json.dumps(payload).encode(), records='data.items')
        self.assertEqual(df.to_dict('list'), {'id': ['a', 'b'], 'price.usd': [1, 2]})
        df = read_table(file=json.dumps({'rows': [{'x': 1}, {'x': 2}]}).encode(), format='json')
        self.assertEqual(df['x'].tolist(), [1, 2])
        df = read_table(file=b'{"x": 1}\n{"x": 2, "y": "z"}\n', format='json')
        self.assertEqual(df['x'].tolist(), [1, 2])
        self.assertTrue(pd.isna(df['y'].iloc[0]))  # NaN in pandas 3's text columns, None in pandas 2's
        self.assertEqual(df['y'].iloc[1], 'z')
        with self.assertRaisesRegex(LookupError, "no 'rows' on the way to records 'rows'"):
            read_table(file=b'{"data": []}', records='rows')

    def test_tells_json_with_a_utf_8_byte_order_mark_from_its_first_bytes(self):
        for data in ('\ufeff[{"a": 1}, {"a": 2}]', '\ufeff{"a": 1}\n{"a": 2}\n'):
            self.assertEqual(files.detect_format(data.encode()), 'json')
            self.assertEqual(read_table(file=data.encode()).to_dict('list'), {'a': [1, 2]})

    def test_reads_an_excel_sheet_by_name_or_number(self):
        book = workbook({'Notes': [['read me']], 'Prices': [['day', 'close'], ['2024-01-02', 1.5], ['2024-01-03', 2.25]]})
        for sheet in ('Prices', 'prices', '2'):
            with self.subTest(sheet=sheet):
                df = read_table(file=AnyFile(book, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), sheet=sheet)
                self.assertEqual(df.to_dict('list'), {'day': ['2024-01-02', '2024-01-03'], 'close': [1.5, 2.25]})
        self.assertEqual(read_table(file=book).to_dict('list'), {'read me': []})  # the first sheet, from the bytes
        self.assertEqual(files.sheet_names(book), ['Notes', 'Prices'])
        with self.assertRaisesRegex(LookupError, "no sheet 'Totals': its sheets are Notes, Prices"):
            read_table(file=book, sheet='Totals')

    def test_reads_the_first_sheet_that_isnt_hidden_when_none_is_given(self):
        sheets = {'Lists': [['code'], ['x']], 'Prices': [['day', 'close'], ['2024-01-02', 1.5]]}
        book = workbook(sheets, hidden={'Lists'})
        self.assertEqual(read_table(file=book).to_dict('list'), {'day': ['2024-01-02'], 'close': [1.5]})
        for sheet in ('Lists', '1'):  # a hidden sheet by its name or number
            with self.subTest(sheet=sheet):
                self.assertEqual(read_table(file=book, sheet=sheet).to_dict('list'), {'code': ['x']})
        self.assertEqual(read_table(file=workbook(sheets, hidden=set(sheets))).to_dict('list'), {'code': ['x']})

    def test_reads_an_excel_table_that_doesnt_start_at_a1(self):
        table = {'a': [1, 3], 'b': [2, 4]}
        at_b3 = workbook({'Sheet': [[], [], [None, 'a', 'b'], [None, 1, 2], [], [None, 3, 4]]})
        self.assertEqual(read_table(file=at_b3).to_dict('list'), table)  # no Unnamed column, no empty rows
        self.assertEqual(read_table(file=at_b3, columns=['b'])['b'].tolist(), [2, 4])
        self.assertEqual(read_table(file=at_b3, header_row=0).to_dict('list'), {'0': ['a', '1', '3'], '1': ['b', '2', '4']})
        # a title and an empty row above the header: header_row counts the rows that aren't empty, as for CSV
        titled = workbook({'Sheet': [['Sales report'], [], ['a', 'b'], [1, 2], [3, 4]]})
        self.assertEqual(read_table(file=titled, header_row=2).to_dict('list'), table)
        self.assertEqual(read_table(file=b'Sales report\n\na,b\n1,2\n3,4\n', header_row=2).to_dict('list'), table)
        with self.assertRaisesRegex(ValueError, r'^header_row is 5, but the table has only 4 rows'):
            read_table(file=titled, header_row=5)
        # an empty column inside the table stays, as an empty sheet reads as an empty table
        gap = workbook({'Sheet': [['a', None, 'b'], [1, None, 2]]})
        self.assertEqual(list(read_table(file=gap).columns), ['a', 'Unnamed: 1', 'b'])
        self.assertEqual(read_table(file=workbook({'Sheet': [[], []]})).to_dict('list'), {})

    def test_reads_a_csv_that_windows_types_as_excel_by_its_first_bytes(self):
        excel = 'application/vnd.ms-excel'  # what Chrome and Edge give a .csv on Windows with Office
        self.assertEqual(files.detect_format(CSV, mime=excel), 'csv')
        df = read_table(file=AnyFile(CSV, excel))
        self.assertEqual(df['close'].tolist(), [185.5, 184.25, 370.0])
        book = workbook({'Prices': [['day', 'close'], ['2024-01-02', 1.5]]})
        self.assertEqual(read_table(file=AnyFile(book, excel)).to_dict('list'), {'day': ['2024-01-02'], 'close': [1.5]})
        self.assertEqual(files.detect_format(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', mime=excel), 'excel')  # an .xls

    def test_reads_parquet_with_only_the_columns_asked_for(self):
        data = parquet(pd.DataFrame({'id': ['a', 'b'], 'value': [1.0, 2.0], 'at': pd.to_datetime(['2024-01-02', '2024-01-03'])}))
        df = read_table(file=data)
        self.assertEqual(df['value'].tolist(), [1.0, 2.0])
        self.assertEqual(str(df['at'].dt.tz), 'UTC')
        self.assertEqual(list(read_table(file=data, format='parquet', columns=['value']).columns), ['value'])

    def test_reads_the_named_index_pandas_saved_in_a_parquet_file_as_columns(self):
        prices = pd.DataFrame({'date': pd.to_datetime(['2024-01-02', '2024-01-03']), 'close': [1.5, 2.5]})
        saved = io.BytesIO()
        prices.set_index('date').to_parquet(saved)
        df = read_table(file=saved.getvalue())
        self.assertEqual(list(df.columns), ['date', 'close'])
        self.assertEqual(df['date'].dt.strftime('%Y-%m-%d').tolist(), ['2024-01-02', '2024-01-03'])
        self.assertEqual(list(read_table(file=saved.getvalue(), columns=['close', 'date']).columns), ['close', 'date'])
        levels = io.BytesIO()
        pd.DataFrame({'v': [1, 2]}, index=pd.MultiIndex.from_tuples([('a', 1), ('b', 2)], names=['k', 'n'])).to_parquet(levels)
        self.assertEqual(read_table(file=levels.getvalue()).to_dict('list'), {'k': ['a', 'b'], 'n': [1, 2], 'v': [1, 2]})
        # an index without a name only numbers the rows
        unnamed = io.BytesIO()
        pd.DataFrame({'v': [1, 2]}, index=[10, 20]).to_parquet(unnamed)
        self.assertEqual(read_table(file=unnamed.getvalue()).to_dict('list'), {'v': [1, 2]})

    def test_opens_gzip_and_a_zip_of_one_file(self):
        self.assertEqual(len(read_table(file=gzip.compress(CSV))), 3)
        self.assertEqual(len(read_table(file=zipped('prices.csv', CSV))), 3)
        data = parquet(pd.DataFrame({'x': [1, 2]}))
        self.assertEqual(read_table(file=zipped('table.parquet', data))['x'].tolist(), [1, 2])
        with self.assertRaisesRegex(ValueError, 'holds 2 files'):
            two = io.BytesIO()
            with zipfile.ZipFile(two, 'w') as z:
                z.writestr('a.csv', CSV)
                z.writestr('b.csv', CSV)
            read_table(file=two.getvalue())

    def test_stops_unpacking_a_gzip_or_zip_at_the_size_limit(self):
        big = b'a,b\n' + b'1,2\n' * 5000  # 20 KB, over the limit set below
        understated = io.BytesIO()
        with zipfile.ZipFile(understated, 'w', zipfile.ZIP_DEFLATED) as z:
            z.writestr('big.csv', big)
        understated = understated.getvalue()
        at = understated.index(b'PK\x01\x02') + 24  # the central directory's uncompressed size
        understated = understated[:at] + (100).to_bytes(4, 'little') + understated[at + 4:]
        with unittest.mock.patch.object(sources, 'MAX_BYTES', 10_000):
            for data in (gzip.compress(big), gzip.compress(big[:6000]) + gzip.compress(big[6000:]),
                         zipped('big.csv', big)):
                with self.assertRaisesRegex(ValueError, 'larger than'):
                    read_table(file=data)
            with self.assertRaisesRegex(ValueError, 'zip file is damaged: Bad CRC-32'):
                read_table(file=understated)  # read no further than its header says
            self.assertEqual(len(read_table(file=gzip.compress(big[:8000]))), 1999)
            self.assertEqual(len(read_table(file=zipped('small.csv', big[:8000]))), 1999)

    def test_converts_the_types_asked_for_and_says_what_doesnt(self):
        data = b'n,flag,when,code\n1,yes,2024-01-02T03:04:05Z,007\n2,no,2024-01-03T00:00:00+01:00,010\n'
        df = read_table(file=data, types={'n': 'float', 'flag': 'bool', 'when': 'datetime', 'code': 'text'})
        self.assertEqual(df['n'].tolist(), [1.0, 2.0])
        self.assertEqual(df['flag'].tolist(), [True, False])
        self.assertEqual(df['when'].tolist(), [pd.Timestamp('2024-01-02 03:04:05', tz='UTC'), pd.Timestamp('2024-01-02 23:00', tz='UTC')])
        self.assertEqual(df['code'].tolist(), ['007', '010'])  # as the file has it
        with self.assertRaisesRegex(ValueError, "Column 'flag' has values that aren't numbers, such as 'yes'"):
            read_table(file=data, types={'flag': 'int'})
        with self.assertRaisesRegex(LookupError, "types names column 'nope'"):
            read_table(file=data, types={'nope': 'int'})
        with self.assertRaisesRegex(LookupError, "The table has no column 'price': its columns are n, flag, when, code"):
            read_table(file=data, columns=['price'])

    def test_a_text_column_keeps_its_values_as_the_file_has_them(self):
        rows = [['zip', 'phone', 'code', 'n'], ['00123', '+4930123456', '1E5', 1], ['04567', '+33140000000', '2E3', 2]]
        kept = {'zip': ['00123', '04567'], 'phone': ['+4930123456', '+33140000000'], 'code': ['1E5', '2E3']}
        text = {'zip': 'text', 'phone': 'text', 'code': 'string'}
        csv = '\n'.join(','.join(str(v) for v in row) for row in rows).encode()
        for name, data in (('csv', csv), ('tsv', csv.replace(b',', b'\t')), ('semicolons', csv.replace(b',', b';')),
                           ('xlsx', workbook({'Sheet': rows}))):
            with self.subTest(name):
                df = read_table(file=data, types=text)
                self.assertEqual(df[list(kept)].to_dict('list'), kept)
                self.assertEqual(df['n'].tolist(), [1, 2])
        # without a type, a CSV's numbers read as numbers, as before
        self.assertEqual(read_table(file=csv)[['zip', 'code']].to_dict('list'), {'zip': [123, 4567], 'code': [100000.0, 2000.0]})
        self.assertEqual(read_table(file=csv, header_row=0, types={'0': 'text'})['0'].tolist(), ['zip', '00123', '04567'])
        self.assertEqual(read_table(file=b'a;b\n1,5;1,5\n', types={'a': 'text'}).to_dict('list'), {'a': ['1,5'], 'b': [1.5]})
        # in Excel, a column of text cells stays text without a type, and one of numbers reads as numbers
        df = read_table(file=workbook({'Sheet': rows}))
        self.assertEqual(df[list(kept)].to_dict('list'), kept)
        self.assertEqual(df['n'].tolist(), [1, 2])
        mixed = workbook({'Sheet': [['a', 'b'], [1, 1.5], ['007', 2], [None, 'x']]})
        df = read_table(file=mixed, types={'a': 'text', 'b': 'text'})
        self.assertEqual(df['a'].tolist()[:2], ['1', '007'])
        self.assertTrue(pd.isna(df['a'][2]))
        self.assertEqual(df['b'].tolist(), ['1.5', '2', 'x'])

    def test_reads_na_none_and_null_as_text_in_a_text_column(self):
        rows = [['country', 'plan', 'pop'], ['NA', 'None', 2.6], ['NG', 'Pro', 220], ['US', 'null', '']]
        csv = '\n'.join(','.join(str(v) for v in row) for row in rows).encode()
        for name, data in (('csv', csv), ('tsv', csv.replace(b',', b'\t')), ('xlsx', workbook({'Sheet': rows}))):
            for types in (None, {'country': 'text', 'plan': 'text'}):
                with self.subTest(name, types=types):
                    df = read_table(file=data, types=types)
                    self.assertEqual(df[['country', 'plan']].to_dict('list'), {'country': ['NA', 'NG', 'US'], 'plan': ['None', 'Pro', 'null']})
                    self.assertEqual(df['pop'].tolist()[:2], [2.6, 220.0])
                    self.assertTrue(pd.isna(df['pop'][2]))  # an empty cell is missing
        self.assertEqual(read_table(file=b'country\nNA\n', types={'country': 'text'})['country'].tolist(), ['NA'])

    def test_reads_na_as_missing_in_a_column_of_numbers_dates_or_booleans(self):
        # as R writes a missing value, and Excel's #N/A
        df = read_table(file=b'n,x,flag,gone\n1,0.5,true,NA\nNA,#N/A,NA,NA\n3,null,false,\n')
        self.assertEqual(df['n'].tolist()[::2], [1.0, 3.0])
        self.assertEqual(df['x'].tolist()[0], 0.5)
        self.assertEqual(df['flag'].tolist()[::2], [True, False])
        for col in ('n', 'x', 'flag'):
            self.assertTrue(pd.isna(df[col][1]), col)
        self.assertTrue(df['gone'].isna().all())  # a column of only NA is empty
        self.assertEqual(read_table(file=b'a;b\n1,5;x\nNA;y\n')['a'].tolist()[0], 1.5)  # with decimal commas
        book = workbook({'Sheet': [['n', 'x'], [1, 'a'], ['NA', 'b'], [3.5, 'NA']]})
        df = read_table(file=book)
        self.assertEqual(df['x'].tolist(), ['a', 'b', 'NA'])
        self.assertEqual(df['n'].tolist()[::2], [1.0, 3.5])
        self.assertTrue(pd.isna(df['n'][1]))
        # a type other than text reads them as missing
        df = read_table(file=b'n,d,b\n1,2024-01-02,yes\nNA,None,null\n', types={'n': 'int', 'd': 'date', 'b': 'bool'})
        self.assertEqual(df['d'][0], pd.Timestamp('2024-01-02', tz='UTC'))
        self.assertTrue(df[['n', 'd', 'b']].iloc[1].isna().all())

    def test_reads_day_first_dates_the_same_in_any_row_order(self):
        def dates(data, kind='date'):
            return [d.strftime('%Y-%m-%d') for d in read_table(file=data, types={'d': kind})['d']]

        self.assertEqual(dates(b'd,v\n31/01/2024,1\n01/02/2024,2\n'), ['2024-01-31', '2024-02-01'])
        self.assertEqual(dates(b'd,v\n01/02/2024,1\n31/01/2024,2\n'), ['2024-02-01', '2024-01-31'])
        self.assertEqual(dates(b'd;v\n01.02.24;1\n31.01.24;2\n'), ['2024-02-01', '2024-01-31'])
        # all ambiguous: month-first, as documented, unless the type says day-first
        self.assertEqual(dates(b'd,v\n01/02/2024,1\n03/02/2024,2\n'), ['2024-01-02', '2024-03-02'])
        self.assertEqual(dates(b'd,v\n01/02/2024,1\n03/02/2024,2\n', 'date_dmy'), ['2024-02-01', '2024-02-03'])
        df = read_table(file=b'd,v\n01/02/2024 10:30,1\n13/02/2024 11:00,2\n', types={'d': 'datetime'})
        self.assertEqual(df['d'].tolist(), [pd.Timestamp('2024-02-01 10:30', tz='UTC'), pd.Timestamp('2024-02-13 11:00', tz='UTC')])
        self.assertEqual(dates(b'd,v\n2024-01-31,1\nJan 3 2024,2\n'), ['2024-01-31', '2024-01-03'])  # each read on its own
        with self.assertRaisesRegex(ValueError, "Column 'd' has dates that read neither day-first nor month-first, such as '01/13/2024'"):
            dates(b'd,v\n31/01/2024,1\n01/13/2024,2\n')
        with self.assertRaisesRegex(ValueError, "Column 'd' has values that aren't day-first dates, such as '01/13/2024'"):
            dates(b'd,v\n01/13/2024,1\n', 'date_dmy')
        with self.assertRaisesRegex(ValueError, "Column 'd' has values that aren't dates, such as 'soon'"):
            dates(b'd,v\n2024-01-31,1\nsoon,2\n')

    def test_reads_years_yyyymmdd_and_unix_times_by_their_shape(self):
        def when(data, kind='date'):
            return read_table(file=data, types={'d': kind})['d'].tolist()

        utc = lambda text: pd.Timestamp(text, tz='UTC')  # noqa: E731
        self.assertEqual(when(b'd,v\n2020,1\n2021,2\n'), [utc('2020-01-01'), utc('2021-01-01')])
        self.assertEqual(when(b'd,v\n20240131,1\n20240201,2\n'), [utc('2024-01-31'), utc('2024-02-01')])
        self.assertEqual(when(b'd,v\n1704067200,1\n1704153630,2\n', 'datetime'), [utc('2024-01-01'), utc('2024-01-02 00:00:30')])
        self.assertEqual(when(b'd,v\n1704067200500,1\n', 'datetime'), [utc('2024-01-01 00:00:00.5')])
        self.assertEqual(when(b'd,v\n1704067200,1\n', 'date'), [utc('2024-01-01')])
        empty = when(b'd,v\n2020,1\n,2\n')  # a float column, for its empty cell
        self.assertEqual(empty[0], utc('2020-01-01'))
        self.assertTrue(pd.isna(empty[1]))
        df = files.convert(pd.DataFrame({'d': pd.array([20240131, None], dtype='Int64')}), {'d': 'date'})
        self.assertEqual(df['d'][0], utc('2024-01-31'))
        for data, value in ((b'd,v\n5,1\n', '5'), (b'd,v\n20241345,1\n', '20241345'), (b'd,v\n2020.5,1\n', '2020.5'),
                            (b'd,v\n2020,1\n20240131,2\n', '20240131')):
            message = f"Column 'd' has numbers that don't read as dates, such as {value}:"
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, message):
                when(data)
        self.assertEqual(when(b'd,v\n"2020-01-02",1\n'), [utc('2020-01-02')])  # text reads as before

    def test_an_int_column_refuses_numbers_that_arent_whole(self):
        with self.assertRaisesRegex(ValueError, "Column 'a' has values that aren't whole numbers, such as 1.5; use float"):
            read_table(file=b'a,b\n1.5,x\n2.7,y\n', types={'a': 'int'})
        with self.assertRaisesRegex(ValueError, "Column 'a' has values that aren't whole numbers, such as 'inf'; use float"):
            files.convert(pd.DataFrame({'a': ['1', 'inf']}), {'a': 'int'})
        df = read_table(file=b'a,b\n1.0,x\n2,y\n', types={'a': 'int'})
        self.assertEqual(str(df['a'].dtype), 'int64')
        self.assertEqual(df['a'].tolist(), [1, 2])
        df = read_table(file=b'a,b\n1,x\n,y\n3,z\n', types={'a': 'int'})  # empty cells: float, as documented
        self.assertEqual(str(df['a'].dtype), 'float64')
        self.assertEqual(df['a'].tolist()[::2], [1.0, 3.0])
        self.assertTrue(pd.isna(df['a'][1]))

    def test_an_int_column_refuses_numbers_too_large_for_64_bits(self):
        ids = b'id\n12345678901234567890\n1\n'
        with self.assertRaisesRegex(ValueError, "Column 'id' has numbers too large for int, such as 12345678901234567890;"):
            read_table(file=ids, types={'id': 'int'})
        with self.assertRaisesRegex(ValueError, "Column 'id' has numbers too large for int"):
            read_table(file=b'id\n1e20\n', types={'id': 'int'})
        self.assertEqual(read_table(file=ids, types={'id': 'text'})['id'].tolist(), ['12345678901234567890', '1'])
        df = read_table(file=b'id\n9223372036854775807\n-9223372036854775808\n', types={'id': 'int'})
        self.assertEqual(df['id'].tolist(), [2 ** 63 - 1, -2 ** 63])

    def test_reads_a_workspace_data_file_and_refuses_paths_outside_it(self):
        here = os.getcwd()
        with tempfile.TemporaryDirectory() as folder:
            os.chdir(folder)
            try:
                os.makedirs('data/sales')
                with open('data/sales/q1.csv', 'wb') as f:
                    f.write(CSV)
                self.assertEqual(len(read_table(path='data/sales/q1.csv')), 3)
                for path, message in (('../secret.csv', "no '..' in it"), ('/etc/passwd', "no '..' in it"),
                                      ('other/q1.csv', "isn't under data/"), ('data/missing.csv', 'no file at'),
                                      ('missing.csv', 'no sample file named'), ('', 'Give a file')):
                    with self.subTest(path=path), self.assertRaisesRegex((ValueError, FileNotFoundError), message):
                        read_table(path=path)
            finally:
                os.chdir(here)

    def test_refuses_an_unknown_format(self):
        with self.assertRaisesRegex(ValueError, "format should be one of csv, tsv, excel, parquet, json"):
            read_table(file=CSV, format='xml')


class TestReadUrlTable(unittest.TestCase):

    def setUp(self):
        clear_caches(download._web)

    def test_turns_shared_links_into_download_links(self):
        cases = {
            'https://docs.google.com/spreadsheets/d/abc123/edit#gid=42': 'https://docs.google.com/spreadsheets/d/abc123/export?format=csv&gid=42',
            'https://docs.google.com/spreadsheets/d/e/2PACX-1/pubhtml?gid=7': 'https://docs.google.com/spreadsheets/d/e/2PACX-1/pub?output=csv&gid=7',
            'https://www.dropbox.com/scl/fi/xyz/prices.csv?rlkey=k&dl=0': 'https://www.dropbox.com/scl/fi/xyz/prices.csv?rlkey=k&dl=1',
            'https://github.com/datasets/gdp/blob/main/data/gdp.csv': 'https://raw.githubusercontent.com/datasets/gdp/main/data/gdp.csv',
            # a browser signed in to several Google accounts, and GitHub's www. spelling
            'https://docs.google.com/spreadsheets/u/1/d/ABC/edit?gid=5#gid=5': 'https://docs.google.com/spreadsheets/d/ABC/export?format=csv&gid=5',
            'https://docs.google.com/spreadsheets/u/0/d/ABC/edit': 'https://docs.google.com/spreadsheets/d/ABC/export?format=csv',
            'https://docs.google.com/spreadsheets/u/2/d/e/2PACX-1/pubhtml?gid=7': 'https://docs.google.com/spreadsheets/d/e/2PACX-1/pub?output=csv&gid=7',
            # links that already download keep what they name: a tab by its name, or a workbook
            'https://docs.google.com/spreadsheets/d/ABC/gviz/tq?tqx=out:csv&sheet=Sales': 'https://docs.google.com/spreadsheets/d/ABC/gviz/tq?tqx=out:csv&sheet=Sales',
            'https://docs.google.com/spreadsheets/d/e/2PACX-1/pub?gid=7&single=true&output=xlsx': 'https://docs.google.com/spreadsheets/d/e/2PACX-1/pub?gid=7&single=true&output=xlsx',
            'https://docs.google.com/spreadsheets/d/e/2PACX-1/pub?output=tsv': 'https://docs.google.com/spreadsheets/d/e/2PACX-1/pub?output=tsv',
            'https://docs.google.com/spreadsheets/d/e/2PACX-1/pub?gid=3': 'https://docs.google.com/spreadsheets/d/e/2PACX-1/pub?output=csv&gid=3',
            'https://docs.google.com/spreadsheets/d/ABC/export?format=xlsx': 'https://docs.google.com/spreadsheets/d/ABC/export?format=xlsx',
            'https://www.github.com/o/r/blob/main/a.csv': 'https://raw.githubusercontent.com/o/r/main/a.csv',
            's3://my-bucket/path/prices.parquet': 'https://my-bucket.s3.amazonaws.com/path/prices.parquet',
            'gs://my-bucket/prices.csv': 'https://storage.googleapis.com/my-bucket/prices.csv',
            'https://storage.cloud.google.com/my-bucket/prices.csv': 'https://storage.googleapis.com/my-bucket/prices.csv',
            'https://console.cloud.google.com/storage/browser/_details/my-bucket/a/b.csv': 'https://storage.googleapis.com/my-bucket/a/b.csv',
            'https://contoso.sharepoint.com/:x:/s/team/EAbc?e=1': 'https://contoso.sharepoint.com/:x:/s/team/EAbc?e=1&download=1',
            'https://example.com/prices.csv': 'https://example.com/prices.csv',
        }
        for url, direct in cases.items():
            with self.subTest(url=url):
                self.assertEqual(files.direct_url(url), direct)
        self.assertTrue(files.direct_url('https://1drv.ms/x/s!abc').startswith('https://api.onedrive.com/v1.0/shares/u!aHR0cHM6Ly8xZHJ2Lm1zL3gvcyFhYmM/'))
        with self.assertRaisesRegex(ValueError, "isn't a link"):
            files.direct_url('ftp://example.com/a.csv')
        with self.assertRaisesRegex(ValueError, 'should be s3://bucket/key'):
            files.direct_url('s3://bucket-only')

    def test_an_object_name_is_everything_after_the_bucket(self):
        cases = {
            's3://my-bucket/folder/report#2.csv': 'https://my-bucket.s3.amazonaws.com/folder/report%232.csv',
            'gs://b/obj?x.csv': 'https://storage.googleapis.com/b/obj%3Fx.csv',
            's3://my-bucket/growth_10%.csv': 'https://my-bucket.s3.amazonaws.com/growth_10%25.csv',
            'gs://b/a b/c+d.csv': 'https://storage.googleapis.com/b/a%20b/c%2Bd.csv',
            # a bucket with a dot needs the path-style URL, which AWS's certificate covers
            's3://data.example.com/sales.csv': 'https://s3.amazonaws.com/data.example.com/sales.csv',
            's3://bucket/a/b.csv': 'https://bucket.s3.amazonaws.com/a/b.csv',
            'gs://bucket/a/b.csv': 'https://storage.googleapis.com/bucket/a/b.csv',
        }
        for url, direct in cases.items():
            with self.subTest(url=url):
                self.assertEqual(files.direct_url(url), direct)
        for url in ('gs://bucket/', 's3:///key', 'gs://#/x'):
            with self.subTest(url=url), self.assertRaisesRegex(ValueError, 'should be'):
                files.direct_url(url)

    def test_downloads_once_and_reads_the_format_the_host_or_link_says(self):
        book = workbook({'Sheet1': [['a'], [1]]})
        with FakeWeb({'https://example.com/prices.csv': Response(content=CSV, headers={'Content-Type': 'text/csv; charset=utf-8'}),
                      'https://example.com/report': Response(content=book, headers={'Content-Type': 'application/octet-stream'}),
                      'https://example.com/rows.json.gz': Response(content=gzip.compress(b'[{"x": 1}]'))}) as fake:
            self.assertEqual(len(read_url_table('https://example.com/prices.csv')), 3)
            self.assertEqual(len(read_url_table('https://example.com/prices.csv', columns=['close'])), 3)
            self.assertEqual(read_url_table('https://example.com/report').to_dict('list'), {'a': [1]})
            self.assertEqual(read_url_table('https://example.com/rows.json.gz').to_dict('list'), {'x': [1]})
        self.assertEqual([r.path for r in fake.requests], ['https://example.com/prices.csv', 'https://example.com/report',
                                                           'https://example.com/rows.json.gz'])

    def test_says_what_to_do_when_the_link_isnt_shared_or_isnt_a_file(self):
        with FakeWeb({'https://example.com/private.csv': Response(text='denied', status_code=403),
                      'https://example.com/gone.csv': Response(text='', status_code=404),
                      'https://docs.google.com/': Response(content=b'<!DOCTYPE html><html>Sign in</html>',
                                                           headers={'Content-Type': 'text/html; charset=utf-8'})}):
            with self.assertRaisesRegex(Exception, '403'):
                read_url_table('https://example.com/private.csv')
            with self.assertRaises(LookupError):
                read_url_table('https://example.com/gone.csv')
            with self.assertRaisesRegex(ValueError, 'web page'):
                read_url_table('https://docs.google.com/spreadsheets/d/abc/edit')

    def test_reads_a_github_file_kept_in_git_lfs_and_refuses_another_hosts_pointer(self):
        pointer = (b'version https://git-lfs.github.com/spec/v1\n'
                   b'oid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 39\n')
        with FakeWeb({'https://raw.githubusercontent.com/': Response(content=pointer, headers={'Content-Type': 'text/plain'}),
                      'https://media.githubusercontent.com/media/o/r/main/data/big.csv': Response(content=CSV),
                      'https://example.com/': Response(content=pointer)}) as fake:
            self.assertEqual(len(read_url_table('https://github.com/o/r/blob/main/data/big.csv')), 3)
            with self.assertRaisesRegex(ValueError, 'Git LFS pointer'):
                read_url_table('https://example.com/big.csv')
        self.assertEqual([r.path for r in fake.requests][:2], ['https://raw.githubusercontent.com/o/r/main/data/big.csv',
                                                               'https://media.githubusercontent.com/media/o/r/main/data/big.csv'])

    def test_sends_only_simple_headers(self):
        with FakeWeb({'https://example.com/': Response(content=CSV)}) as fake:
            read_url_table('https://example.com/prices.csv')
        self.assertEqual(sorted(fake.requests[0].headers), ['Accept', 'User-Agent'])


if __name__ == '__main__':
    unittest.main()
