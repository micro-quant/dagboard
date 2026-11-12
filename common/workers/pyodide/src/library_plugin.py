"""What the brick libraries' runner (library.ts) adds to a library's run under Pyodide.

- block_network() makes every HTTP request fail at once, naming its URL, so the run stays
  offline. The tests mock the hosts the feeds read, and whether a browser may read those hosts
  is a question for the app, not for this run.
- compare_metadata() compares the brick metadata Pyodide writes with CPython's.
- As a pytest plugin, it leaves out what pyproject.toml's [tool.bricks] browser-exclude, or a
  format-4 workspace's pyenv.json's browserExclude, leaves out of the app (bridge_core.library):
  a test file whose imports reach a module under one of its prefixes is skipped, naming that
  module, and a running test that imports one fails. The library's tests don't change for it, and
  CPython runs don't load it.
"""
import difflib
import http.client
import importlib.abc
import json
import math
import sys

import pytest

from bridge_core import importer, library, workspace

OFFLINE = "The Pyodide run is offline"


class OfflineError(OSError):
    pass


def block_network():
    """Makes requests (through urllib3), urllib and http.client fail at once, naming the URL."""

    def request(self, method, url, *args, **kwargs):
        # HTTPSConnection's default port, and Pyodide has no ssl for HTTPSConnection itself
        scheme = "https" if self.default_port == 443 else "http"
        raise OfflineError(f"{OFFLINE}: {method} {scheme}://{self.host}:{self.port}{url}")

    http.client.HTTPConnection.request = request
    try:
        import urllib3.connectionpool
    except ImportError:
        return

    # In Pyodide urllib3 sends through the JavaScript runtime, not http.client. requests turns an
    # OSError from it into a ConnectionError with the same message.
    def urlopen(self, method, url, *args, **kwargs):
        raise OfflineError(f"{OFFLINE}: {method} {self.scheme}://{self.host}:{self.port}{url}")

    urllib3.connectionpool.HTTPConnectionPool.urlopen = urlopen


def compare_metadata(expected, actual, rel_tol=1e-12):
    """Compares `actual`, bridge_core.library's file from Pyodide, with `expected`, CPython's.

    Everything must be the same but floats, which may differ by `rel_tol`: some bricks' sample
    inputs come from np.sin and the like, whose last bits differ between x86 and wasm32. Returns
    a unified diff of the other differences, empty when there are none, how many floats differed,
    and the largest relative difference among them."""
    if expected == actual:
        return "", 0, 0.0
    close = []

    def merge(e, a):
        # a, with each float close to e's replaced by e's
        if isinstance(e, float) and isinstance(a, float) and e != a and math.isclose(e, a, rel_tol=rel_tol):
            close.append(abs(e - a) / max(abs(e), abs(a)))
            return e
        if isinstance(e, dict) and isinstance(a, dict):
            return {k: merge(e[k], v) if k in e else v for k, v in a.items()}
        if isinstance(e, list) and isinstance(a, list) and len(e) == len(a):
            return [merge(x, y) for x, y in zip(e, a)]
        return a

    merged = library.to_json(merge(json.loads(expected), json.loads(actual)))
    diff = "".join(difflib.unified_diff(expected.splitlines(True), merged.splitlines(True), "cpython", "pyodide"))
    return diff, len(close), max(close, default=0.0)


def excluded_modules(folder):
    """The library's package and its browser-exclude prefixes, as module names in the package: in
    a format-4 workspace, the package named by settings.json and pyenv.json's browserExclude."""
    if workspace.is_format4(folder):
        found = workspace.python_library(folder)
        return found.package, [f"{found.package}.{prefix}" for prefix in found.browser_exclude]
    _, bricks = library.read_pyproject(folder)
    files = importer.list_files_with_pattern(folder, importer.ENTRYPOINT_PATTERN)
    packages = sorted({importer.module_name_from_path(f, folder).split(".")[0] for f in files})
    if len(packages) != 1:
        raise library.LibraryError(f"{folder} should hold the bricks of one package, and holds {packages or 'none'}")
    return packages[0], [f"{packages[0]}.{prefix}" for prefix in bricks.get("browser-exclude", [])]


class ExcludedModules(importlib.abc.MetaPathFinder):
    """Stops the import of a module under one of `prefixes`: while pytest collects a test file, by
    skipping the file; afterwards, with an ImportError."""

    def __init__(self, prefixes):
        self.prefixes = prefixes
        # The test file pytest is collecting, and the skip it gets: its line and the reason
        self.collecting = None
        self.skip = None

    def find_spec(self, name, path=None, target=None):
        prefix = next((p for p in self.prefixes if name == p or name.startswith(p + ".")), None)
        if prefix is None:
            return None
        reason = f"{name} is left out of the browser: browser-exclude lists {prefix.split('.', 1)[1]}"
        if self.collecting is None:
            raise ImportError(reason, name=name)
        # The line in the test file whose import reached the module, maybe through other modules
        frame = sys._getframe(1)
        while frame and frame.f_code.co_filename != self.collecting:
            frame = frame.f_back
        self.skip = (frame.f_lineno if frame else None, reason)
        raise pytest.skip.Exception(reason, allow_module_level=True)


_finder = None


def pytest_configure(config):
    global _finder
    _, prefixes = excluded_modules(str(config.rootpath))
    # A module imported before the tests would get past the finder
    loaded = [m for m in sys.modules if any(m == p or m.startswith(p + ".") for p in prefixes)]
    if loaded:
        raise pytest.UsageError(f"{', '.join(sorted(loaded))} imported before the tests: browser-exclude can't leave them out")
    _finder = ExcludedModules(prefixes)
    sys.meta_path.insert(0, _finder)


def pytest_unconfigure(config):
    if _finder in sys.meta_path:
        sys.meta_path.remove(_finder)


@pytest.hookimpl(wrapper=True)
def pytest_make_collect_report(collector):
    if not isinstance(collector, pytest.Module):
        return (yield)
    _finder.collecting, _finder.skip = str(collector.path), None
    try:
        report = yield
    finally:
        _finder.collecting = None
    if report.skipped and _finder.skip:
        # pytest would report the skip where it was raised, in this file
        lineno, reason = _finder.skip
        report.longrepr = (str(collector.path), lineno, reason)
    return report


def pytest_report_header(config):
    if _finder.prefixes:
        return f"browser-exclude: test files that import {', '.join(_finder.prefixes)} skip, and tests fail"
    return "browser-exclude: none"
