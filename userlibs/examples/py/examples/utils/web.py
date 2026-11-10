import email.utils
import hashlib
import importlib
import json
import logging
import sys
import time
from datetime import datetime, timezone

import requests
from cachetools import TTLCache

log = logging.getLogger(__name__)

TIMEOUT_SECONDS = 30  # per request
RETRIES = 3  # attempts after the first, on a rate limit or a server that's busy
RETRY_STATUSES = {429, 502, 503, 504}
MAX_WAIT_SECONDS = 20  # the longest wait before a retry; a server that asks for more fails at once
# Sent where the request isn't from a browser, which sends its own and leaves no other out
USER_AGENT = 'microquant-examples/0.1 (+https://microquant.io)'
# What a request that fails in a browser may mean: the browser refuses to let a page read an answer
# whose host doesn't allow other sites to, and tells Python only that the request failed
CROSS_ORIGIN_HINT = ("In the browser this also happens when the host doesn't let other sites read its answers "
                     "(it sends no Access-Control-Allow-Origin header), so a brick can't read it there.")


class HttpError(RuntimeError):
    '''A failed request, with the HTTP status when the server answered.'''

    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


class NotFound(HttpError, LookupError):
    '''An HTTP 404.'''


class Client:
    '''GETs and POSTs to one service, as the Link Bricks of the examples library send them.

    - **A timeout** on every request, and errors that name the service and what was asked for. In
      a browser, a request that fails also says that the host may not allow cross-origin reads.
    - **Retries** on HTTP 429, 502, 503 and 504, after the wait the server's Retry-After asks for,
      or 1, 2 and 4 seconds, as long as it's at most MAX_WAIT_SECONDS. A gateway's 502 or 504 can
      come after the server acted on a POST, so a POST that changes something sends the API's own
      request id, the same on every try, and `retry_params`, which go on the tries after the first.
    - **A cache** of answers for `ttl` seconds, by method, URL, parameters and body. Failures aren't
      cached. Give `cache=False` for answers that depend on a secret, which a cache shared by every
      call in a worker must not keep.
    - **Secrets redacted:** the values `secrets()` returns are replaced with *** in every message.
    - **Only simple headers** by default: `Accept`, which a browser sends without asking the server
      first, and a User-Agent, which a browser replaces with its own.
    '''

    def __init__(self, name, base_url='', ttl=3600, maxsize=64, secrets=lambda: ()):
        self.name = name
        self.base_url = base_url
        self.cache = TTLCache(maxsize, ttl) if ttl else None
        self.secrets = secrets

    def redact(self, text):
        for secret in self.secrets() or ():
            if secret:
                text = text.replace(secret, '***')
        return text

    def get_json(self, path, what, params=None, headers=None, cache=True):
        '''The JSON the service returns for a GET of path.'''
        return self.request('GET', path, what, params=params, headers=headers, cache=cache, parse=_json)

    def get_bytes(self, path, what, params=None, headers=None, cache=True):
        '''The body the service returns for a GET of path.'''
        return self.request('GET', path, what, params=params, headers=headers, cache=cache, parse=_content)

    def post_json(self, path, what, body=None, data=None, params=None, headers=None, cache=False):
        '''The JSON the service returns for a POST of `body` as JSON, or of the form `data`.'''
        return self.request('POST', path, what, params=params, headers=headers, body=body, data=data, cache=cache, parse=_json)

    def request(self, method, path, what, params=None, headers=None, body=None, data=None, cache=True, parse=None,
                accept=(200,), retry_params=None):
        url = path if path.startswith(('http://', 'https://')) else self.base_url + path
        key = None
        if cache and self.cache is not None:
            key = (method, url, _frozen(params), json.dumps(body, sort_keys=True, default=str), _frozen(data),
                   _frozen(headers))
            if key in self.cache:
                return self.cache[key]
        sent = {'Accept': 'application/json', 'User-Agent': USER_AGENT, **(headers or {})}
        for attempt in range(RETRIES + 1):
            query = {**dict(params or {}), **retry_params} if attempt and retry_params else params
            try:
                if method == 'GET':
                    response = requests.get(url, params=query, headers=sent, timeout=TIMEOUT_SECONDS)
                else:
                    response = requests.post(url, params=query, headers=sent, json=body, data=data,
                                             timeout=TIMEOUT_SECONDS)
            except requests.RequestException as err:
                hint = f". {CROSS_ORIGIN_HINT}" if in_browser() and not isinstance(err, requests.Timeout) else ""
                raise ConnectionError(self.redact(f"{self.name} could not be reached for {what}: {err}{hint}")) from err
            if response.status_code in RETRY_STATUSES and attempt < RETRIES:
                wait = self.retry_after(response, attempt)
                if wait is not None and wait <= MAX_WAIT_SECONDS:
                    log.info('%s answered HTTP %s for %s; retrying in %.1f s', self.name, response.status_code, what, wait)
                    time.sleep(wait)
                    continue
            break
        if response.status_code not in accept:
            raise self.error(response, what)
        try:
            result = (parse or _json)(response)
        except ValueError as err:
            raise HttpError(self.redact(f"{self.name} returned an answer that isn't JSON for {what}: "
                                        f"{response.text[:300]}"), response.status_code) from err
        if key is not None:
            self.cache[key] = result
        return result

    def retry_after(self, response, attempt):
        '''Seconds to wait before retrying `response`: its Retry-After, or 1, 2 and 4.'''
        return retry_after(getattr(response, 'headers', None) or {}, 2 ** attempt)

    def error(self, response, what):
        '''The exception for a response that failed: NotFound on HTTP 404, HttpError otherwise.'''
        status = response.status_code
        message = self.redact(error_message(response))
        if status == 404:
            return NotFound(f"{self.name} has no {what}: {message}", status)
        if status == 429:
            return HttpError(f"{self.name}'s rate limit was reached while getting {what}; try again later. {message}", status)
        if status in (401, 403):
            return HttpError(f"{self.name} refused the request for {what} (HTTP {status}): {message}", status)
        return HttpError(f"{self.name} returned HTTP {status} for {what}: {message}", status)


def in_browser():
    '''Whether this runs in a browser's Pyodide, where the browser applies CORS, and not in Pyodide under Node.'''
    if sys.platform != 'emscripten':
        return False
    # Pyodide's own module of the JavaScript globals, which only Pyodide has
    js = importlib.import_module('js')
    return not hasattr(js, 'process')


def retry_after(headers, default):
    '''The seconds a Retry-After header asks for, as a number or an HTTP date, else default.'''
    value = next((v for k, v in headers.items() if k.lower() == 'retry-after'), None)
    if value is None:
        return default
    try:
        return max(0.0, float(value))
    except ValueError:
        pass
    try:
        when = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return default
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return max(0.0, (when - datetime.now(timezone.utc)).total_seconds())


def error_message(response):
    '''The message in an error answer, from the keys services use for one, or its start.'''
    text = getattr(response, 'text', '') or ''
    try:
        payload = json.loads(text)
    except ValueError:
        return text[:300].strip()
    found = _find_message(payload)
    return (found or text)[:300].strip()


def _find_message(payload, depth=0):
    if depth > 4:
        return None
    if isinstance(payload, str):
        return payload
    if isinstance(payload, list):
        for item in payload:
            found = _find_message(item, depth + 1)
            if found:
                return found
        return None
    if isinstance(payload, dict):
        for key in ('message', 'error_message', 'reason', 'detail', 'title', 'label', 'value', 'error_description'):
            if isinstance(payload.get(key), str) and payload[key]:
                return payload[key]
        for key in ('error', 'errors', 'status', 'message'):
            if key in payload and not isinstance(payload[key], (bool, int, float)):
                found = _find_message(payload[key], depth + 1)
                if found:
                    return found
    return None


def fingerprint(secret):
    '''A short hash of a secret, to tell answers for different secrets apart without keeping it.'''
    return hashlib.sha256((secret or '').encode()).hexdigest()[:16]


def _json(response):
    return json.loads(response.text)


def _content(response):
    return response.content


def _frozen(value):
    if value is None:
        return None
    if isinstance(value, dict):
        return tuple(sorted((str(k), _frozen(v)) for k, v in value.items()))
    if isinstance(value, (list, tuple)):
        return tuple(_frozen(v) for v in value)
    return value
