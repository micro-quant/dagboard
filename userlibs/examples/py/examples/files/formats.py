'''Which format to read a file as, and its bytes opened: a gzip or a zip of one file unpacked, no
further than the size limit, and its text decoded.'''
import gzip
import io
import os
import zipfile
from urllib.parse import urlparse

from examples.files import sources

FORMATS = ('csv', 'tsv', 'excel', 'parquet', 'json')
EXTENSIONS = {
    '.csv': 'csv', '.txt': 'csv', '.tsv': 'tsv', '.tab': 'tsv',
    '.xlsx': 'excel', '.xlsm': 'excel', '.xlsb': 'excel', '.xls': 'excel', '.ods': 'excel',
    '.parquet': 'parquet', '.pq': 'parquet',
    '.json': 'json', '.jsonl': 'json', '.ndjson': 'json',
}
MIME_TYPES = {
    'text/csv': 'csv', 'application/csv': 'csv', 'text/tab-separated-values': 'tsv',
    'application/vnd.ms-excel': 'excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'excel',
    'application/vnd.ms-excel.sheet.macroenabled.12': 'excel',
    'application/vnd.ms-excel.sheet.binary.macroenabled.12': 'excel',
    'application/vnd.oasis.opendocument.spreadsheet': 'excel',
    'application/vnd.apache.parquet': 'parquet', 'application/x-parquet': 'parquet',
    'application/json': 'json', 'application/x-ndjson': 'json', 'application/jsonl': 'json',
}
BOMS = ((b'\xff\xfe\x00\x00', 'utf-32'), (b'\x00\x00\xfe\xff', 'utf-32'), (b'\xff\xfe', 'utf-16'), (b'\xfe\xff', 'utf-16'))


def detect_format(data, fmt='', name='', mime=''):
    '''The format to read data as: fmt when given, else from the MIME type, the name's ending, or
    the first bytes, and CSV when none says. An Excel MIME type counts only for bytes that start as
    a workbook does: Windows types every .csv application/vnd.ms-excel when Office is installed.'''
    fmt = (fmt or '').strip().lower()
    if fmt:
        fmt = {'xlsx': 'excel', 'xls': 'excel', 'xlsm': 'excel', 'ods': 'excel', 'jsonl': 'json',
               'txt': 'csv', 'pq': 'parquet'}.get(fmt, fmt)
        if fmt not in FORMATS:
            raise ValueError(f"format should be one of {', '.join(FORMATS)}, or empty to tell from the file, not '{fmt}'.")
        return fmt
    if mime in MIME_TYPES and (MIME_TYPES[mime] != 'excel' or data[:4] in (b'\xd0\xcf\x11\xe0', b'PK\x03\x04')):
        return MIME_TYPES[mime]
    stem, ext = os.path.splitext(urlparse(name).path if '://' in name else name)
    if ext.lower() in ('.gz', '.zip'):
        ext = os.path.splitext(stem)[1]
    ext = ext.lower()
    if ext in EXTENSIONS:
        return EXTENSIONS[ext]
    head = data[:8]
    if head.startswith(b'\x1f\x8b'):
        return 'csv'  # gzip, which unpack() opens
    if head.startswith(b'PAR1'):
        return 'parquet'
    if head.startswith(b'\xd0\xcf\x11\xe0'):
        return 'excel'
    if head.startswith(b'PK\x03\x04'):
        try:
            names = zipfile.ZipFile(io.BytesIO(data)).namelist()
        except zipfile.BadZipFile:
            return 'csv'
        if any(n.startswith('xl/') for n in names) or 'content.xml' in names:
            return 'excel'
        return 'csv'  # a zipped CSV, which unpack() opens
    wide = bom_encoding(data)
    # past a byte order mark: UTF-8's, as Windows tools write it, or a wider encoding's
    if wide:
        first = data[:64].decode(wide, errors='ignore').lstrip()[:1].encode()
    else:
        first = data.removeprefix(b'\xef\xbb\xbf').lstrip()[:1]
    if first in (b'{', b'['):
        return 'json'
    return 'csv'


def unpack(data, name=''):
    '''data with gzip, or a zip of one file, opened, and the name of what it held: None when it was
    neither.'''
    if data[:2] == b'\x1f\x8b':
        stem, ext = os.path.splitext(urlparse(name).path if '://' in name else name)
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as held:
            return read_limited(held), stem if ext.lower() == '.gz' else ''
    if data[:4] == b'PK\x03\x04':
        try:
            archive = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile:
            return data, None
        names = archive.namelist()
        if any(n.startswith('xl/') for n in names) or 'content.xml' in names:
            return data, None  # a workbook
        files = [n for n in names if not n.endswith('/') and not n.split('/')[-1].startswith('.')
                 and not n.startswith('__MACOSX/')]
        if len(files) != 1:
            raise ValueError(f"The zip file holds {len(files)} files: a brick reads a zip of one file only.")
        info = archive.getinfo(files[0])
        if info.file_size > sources.MAX_BYTES:
            raise ValueError(too_large())
        try:
            with archive.open(info) as held:  # read with the limit too, since a zip's header can understate the size
                return read_limited(held), files[0]
        except zipfile.BadZipFile as e:
            raise ValueError(f"The zip file is damaged: {e}.") from None
    return data, None


def too_large():
    '''The message for a file over MAX_BYTES.'''
    return f"The file is larger than {sources.MAX_BYTES // 2 ** 20} MB, the most a brick reads."


def read_limited(stream):
    '''What stream holds, read in chunks, so a small gzip or zip that unpacks to more than MAX_BYTES
    stops at the limit instead of filling the worker's memory.'''
    chunks, size = [], 0
    while chunk := stream.read(2 ** 20):
        size += len(chunk)
        if size > sources.MAX_BYTES:
            raise ValueError(too_large())
        chunks.append(chunk)
    return b''.join(chunks)


def bom_encoding(data):
    '''The UTF-16 or UTF-32 encoding that data's byte order mark names, or '' when it has none.'''
    return next((enc for bom, enc in BOMS if data.startswith(bom)), '')


def text_of(data, encoding=''):
    '''data as text: in encoding when given, else UTF-16 or UTF-32 by its byte order mark, as
    Excel's Unicode Text export, UTF-8, with or without its BOM, or Windows-1252.'''
    encoding = encoding or bom_encoding(data)
    if encoding:
        return data.decode(encoding)
    try:
        return data.decode('utf-8-sig')
    except UnicodeDecodeError:
        return data.decode('cp1252', errors='replace')
