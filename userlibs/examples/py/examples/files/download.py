'''The file Link Bricks' downloads: the bytes at a link, after turning a shared or console link
into the one that downloads the file, kept for a while when they're small.'''
import base64
import re
from urllib.parse import parse_qsl, quote, urlencode, urlparse, urlunparse

from examples.files import sources
from examples.files.formats import too_large
from examples.utils.web import Client

CACHE_BYTES = 20 * 2 ** 20  # downloads up to this size are kept for 10 minutes

_web = Client('The file host', ttl=600, maxsize=16)
# How a Git LFS pointer starts: the text a repository holds in place of a file it keeps in Git LFS
LFS_POINTER = b'version https://git-lfs.github.com/spec/v1\n'


def download(url):
    '''The bytes at url, after direct_url, and the MIME type the host gives. Raises ValueError when
    the host answers with a web page, as a sign-in page for a file that isn't shared, or with a Git
    LFS pointer that isn't GitHub's.'''
    direct = direct_url(url)
    content, mime = _web.request('GET', direct, f'the file at {url}', headers={'Accept': '*/*'}, parse=_body, cache=False)
    if content.startswith(LFS_POINTER):
        # raw.githubusercontent.com serves a file kept in Git LFS as its pointer; GitHub serves the file itself from
        # media.githubusercontent.com, with the same owner, repository, ref and path
        parsed = urlparse(direct)
        if parsed.netloc.lower() != 'raw.githubusercontent.com':
            raise ValueError(f"{url} gives a Git LFS pointer, not the file: give the link that downloads the file itself.")
        media = urlunparse(parsed._replace(netloc='media.githubusercontent.com', path='/media' + parsed.path))
        content, mime = _web.request('GET', media, f'the file at {url}', headers={'Accept': '*/*'}, parse=_body, cache=False)
    if mime == 'text/html' or content.lstrip()[:15].lower().startswith((b'<!doctype html', b'<html')):
        raise ValueError(f"{url} gives a web page, not a file: share the file with anyone who has the link, or give the "
                         "link that downloads it.")
    return content, mime


def _body(response):
    content = response.content
    if len(content) > sources.MAX_BYTES:
        raise ValueError(too_large())
    headers = getattr(response, 'headers', None) or {}
    mime = next((v for k, v in headers.items() if k.lower() == 'content-type'), '') or ''
    return content, mime.split(';')[0].strip().lower()


def cached_download(url):
    '''download(url), kept for 10 minutes when it's at most CACHE_BYTES.'''
    key = direct_url(url)
    if key in _web.cache:
        return _web.cache[key]
    found = download(url)
    if len(found[0]) <= CACHE_BYTES:
        _web.cache[key] = found
    return found


def direct_url(url):
    '''The link that downloads the file a shared or console link shows.

    - Google Sheets: a sheet's link, or a published one, becomes its CSV export, of the tab its
      gid names, unless it already downloads: an export, gviz/tq, or a published output=;
    - Dropbox: dl=1;
    - OneDrive: the share link through OneDrive's shares API; SharePoint: download=1;
    - GitHub: a file's page becomes its raw file;
    - s3://bucket/key and gs://bucket/object become the public object's HTTPS URL, and a Cloud
      Console link to an object becomes storage.googleapis.com's.
    '''
    url = (url or '').strip()
    parsed = urlparse(url)
    scheme, host, path = parsed.scheme.lower(), parsed.netloc.lower(), parsed.path
    if scheme in ('s3', 'gs'):
        bucket, key = _bucket_and_key(url, 'key' if scheme == 's3' else 'object')
        if scheme == 'gs':
            return f'https://storage.googleapis.com/{bucket}/{key}'
        # AWS's certificate *.s3.amazonaws.com covers one label only, so a bucket with a dot in
        # its name needs the path-style URL over HTTPS
        return f'https://s3.amazonaws.com/{bucket}/{key}' if '.' in bucket else f'https://{bucket}.s3.amazonaws.com/{key}'
    if scheme not in ('http', 'https'):
        raise ValueError(f"'{url}' isn't a link: give an https:// link, or an s3:// or gs:// object.")
    query = dict(parse_qsl(parsed.query, keep_blank_values=True))
    if host == 'docs.google.com' and path.startswith('/spreadsheets/'):
        gid = query.get('gid') or dict(parse_qsl(parsed.fragment)).get('gid')
        return _sheet_csv_url(url, path, gid)
    if host in ('www.dropbox.com', 'dropbox.com'):
        query['dl'] = '1'
        return urlunparse(parsed._replace(query=urlencode(query)))
    if host in ('1drv.ms', 'onedrive.live.com'):
        token = base64.urlsafe_b64encode(url.encode()).decode().rstrip('=')
        return f'https://api.onedrive.com/v1.0/shares/u!{token}/root/content'
    if host.endswith('.sharepoint.com') and 'download' not in query:
        query['download'] = '1'
        return urlunparse(parsed._replace(query=urlencode(query)))
    if host in ('github.com', 'www.github.com'):
        blob = re.match(r'^/([^/]+)/([^/]+)/(?:blob|raw)/(.+)$', path)
        if blob:
            return f'https://raw.githubusercontent.com/{blob[1]}/{blob[2]}/{blob[3]}'
    if host == 'storage.cloud.google.com':
        return urlunparse(parsed._replace(netloc='storage.googleapis.com'))
    if host == 'console.cloud.google.com':
        obj = re.match(r'^/storage/browser/_details/([^/]+)/(.+)$', path)
        if obj:
            return f'https://storage.googleapis.com/{obj[1]}/{obj[2]}'
    return url


def _sheet_csv_url(url, path, gid):
    '''The CSV export of the Google sheet at path, of the tab gid names, or url when the link
    already downloads: an export, a query's output (gviz/tq, which can name its tab by name), or
    a published sheet's output in a format it names, such as xlsx.'''
    # a browser signed in to several Google accounts puts the account's number first
    path = re.sub(r'^/spreadsheets/u/\d+/', '/spreadsheets/', path)
    if '/gviz/' in path:
        return url
    published = re.match(r'^/spreadsheets/d/e/([^/]+)', path)
    if published:
        if path.rstrip('/').endswith('/pub') and dict(parse_qsl(urlparse(url).query)).get('output'):
            return url
        params = {'output': 'csv', **({'gid': gid} if gid else {})}
        return f'https://docs.google.com/spreadsheets/d/e/{published[1]}/pub?{urlencode(params)}'
    sheet = re.match(r'^/spreadsheets/d/([^/]+)', path)
    if sheet and not path.rstrip('/').endswith('/export'):
        params = {'format': 'csv', **({'gid': gid} if gid else {})}
        return f'https://docs.google.com/spreadsheets/d/{sheet[1]}/export?{urlencode(params)}'
    return url


def _bucket_and_key(url, part):
    '''The bucket of an s3:// or gs:// link, and the rest, its object's name, percent-encoded but
    for /: an object's name may hold # and ?, which a URL would read as its fragment and query.'''
    scheme, _, rest = url.partition('://')
    bucket, _, key = rest.partition('/')
    if not re.fullmatch(r'[\w.-]+', bucket, re.A) or not key.strip('/'):
        raise ValueError(f"'{url}' should be {scheme.lower()}://bucket/{part}.")
    return bucket, quote(key, safe='/')
