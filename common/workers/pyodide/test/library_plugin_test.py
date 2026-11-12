"""Tests of src/library_plugin.py, which test:pyodide runs under Pyodide (src/pytest.ts)."""
import json
import sys
import urllib.error
import urllib.request

import pytest
import requests

import library_plugin

# A brick library whose package feeds.web browser-exclude leaves out, and its test files
LIBRARY = {
    "pyproject.toml": """
[project]
name = "lib"
version = "1"

[tool.bricks]
name = "lib"
browser-exclude = ["feeds.web"]
""",
    "lib/__init__.py": "",
    "lib/kept.py": "def handle(x: int) -> int:\n    return x\n",
    "lib/feeds/__init__.py": "",
    "lib/feeds/web/__init__.py": "",
    "lib/feeds/web/client.py": "def handle(x: int) -> int:\n    return x\n",
    # a test beside its module, as in brickutils
    "lib/feeds/web/client_test.py": "from .client import handle\n\n\ndef test_client():\n    pass\n",
    "lib/tests/__init__.py": "",
    "lib/tests/helper.py": "from lib.feeds.web.client import handle\n",
    "lib/tests/test_kept.py": "from lib.kept import handle\n\n\ndef test_kept():\n    assert handle(1) == 1\n",
    "lib/tests/test_web.py": "import lib.kept\nfrom lib.feeds.web.client import handle\n\n\ndef test_web():\n    pass\n",
    "lib/tests/test_helper.py": "import lib.kept\n\nfrom .helper import handle\n\n\ndef test_helper():\n    pass\n",
    "lib/tests/test_import.py": "def test_imports_web():\n    import lib.feeds.web.client\n",
}


@pytest.fixture
def library(pytester):
    for path, text in LIBRARY.items():
        (pytester.path / path).parent.mkdir(parents=True, exist_ok=True)
        (pytester.path / path).write_text(text)
    return pytester


def test_a_test_file_that_imports_an_excluded_module_skips_naming_it(library):
    result = library.runpytest_inprocess("-p", "no:cacheprovider", "-rs", plugins=[library_plugin])
    result.assert_outcomes(passed=1, failed=1, skipped=3)
    reason = "lib.feeds.web is left out of the browser: browser-exclude lists feeds.web"
    result.stdout.fnmatch_lines([
        "browser-exclude: test files that import lib.feeds.web skip, and tests fail",
        # a test module under the prefix, which skips before any of its lines runs
        f"SKIPPED [[]1[]] lib/feeds/web/client_test.py: {reason}",
        # through another module, at the line of the test file that imports it
        f"SKIPPED [[]1[]] lib/tests/test_helper.py:3: {reason}",
        f"SKIPPED [[]1[]] lib/tests/test_web.py:2: {reason}",
    ])


def test_a_running_test_that_imports_an_excluded_module_fails(library):
    result = library.runpytest_inprocess("-p", "no:cacheprovider", "lib/tests/test_import.py", plugins=[library_plugin])
    result.assert_outcomes(failed=1)
    result.stdout.fnmatch_lines(["*ImportError: lib.feeds.web is left out of the browser: browser-exclude lists feeds.web"])


@pytest.fixture
def workspace4(pytester):
    """The same library in a format-4 workspace: its package in logicbricks/python/lib/, named by
    settings.json, and its browserExclude in pyenv.json."""
    pytester.path.joinpath("settings.json").write_text('{"format": 4, "version": "1.0.0", "library": {"python": "lib"}}\n')
    pytester.path.joinpath("pyenv.json").write_text('{"format": 4, "browserExclude": ["feeds.web"]}\n')
    for path, text in LIBRARY.items():
        if path.startswith("lib/"):
            (pytester.path / "logicbricks" / "python" / path).parent.mkdir(parents=True, exist_ok=True)
            (pytester.path / "logicbricks" / "python" / path).write_text(text)
    return pytester


def test_a_format4_workspace_skips_what_its_pyenv_json_leaves_out(workspace4):
    result = workspace4.runpytest_inprocess("-p", "no:cacheprovider", "-rs", plugins=[library_plugin])
    result.assert_outcomes(passed=1, failed=1, skipped=3)
    reason = "lib.feeds.web is left out of the browser: browser-exclude lists feeds.web"
    result.stdout.fnmatch_lines([
        "browser-exclude: test files that import lib.feeds.web skip, and tests fail",
        f"SKIPPED [[]1[]] logicbricks/python/lib/feeds/web/client_test.py: {reason}",
        f"SKIPPED [[]1[]] logicbricks/python/lib/tests/test_helper.py:3: {reason}",
        f"SKIPPED [[]1[]] logicbricks/python/lib/tests/test_web.py:2: {reason}",
    ])


def test_the_finder_goes_with_the_run(library):
    finders = list(sys.meta_path)
    library.runpytest_inprocess("-p", "no:cacheprovider", "lib/tests/test_kept.py", plugins=[library_plugin])
    assert sys.meta_path == finders


def test_without_browser_exclude_every_test_runs(library):
    (library.path / "pyproject.toml").write_text('[project]\nname = "lib"\nversion = "1"\n[tool.bricks]\nname = "lib"\n')
    result = library.runpytest_inprocess("-p", "no:cacheprovider", plugins=[library_plugin])
    result.assert_outcomes(passed=5, failed=0)
    result.stdout.fnmatch_lines(["browser-exclude: none"])


def test_http_requests_fail_at_once_naming_their_url():
    library_plugin.block_network()
    with pytest.raises(requests.ConnectionError, match="The Pyodide run is offline: GET https://api.example.com:443/v1/rates[?]base=EUR"):
        requests.get("https://api.example.com/v1/rates", params={"base": "EUR"}, timeout=5)
    with pytest.raises(urllib.error.URLError, match="The Pyodide run is offline: GET http://example.com:80/data.csv"):
        urllib.request.urlopen("http://example.com/data.csv", timeout=5)


def metadata(*values):
    return json.dumps({"bricks": [{"path": "a", "fixture": list(values)}], "name": "lib"}, sort_keys=True, indent=2) + "\n"


def test_metadata_must_be_the_same():
    assert library_plugin.compare_metadata(metadata(0.1, "x"), metadata(0.1, "x")) == ("", 0, 0.0)
    diff, floats, _ = library_plugin.compare_metadata(metadata(0.1, "x"), metadata(0.1, "y"))
    assert '-        "x"\n+        "y"\n' in diff
    assert floats == 0


def test_floats_may_differ_in_their_last_digits():
    expected, actual = metadata(0.004573391782787705, 1.0), metadata(0.004573391782787704, 1.0)
    diff, floats, worst = library_plugin.compare_metadata(expected, actual)
    assert (diff, floats) == ("", 1)
    assert 0 < worst < 1e-15
    diff, floats, _ = library_plugin.compare_metadata(metadata(0.0045733917827), metadata(0.0045733917828))
    assert "-        0.0045733917827\n+        0.0045733917828\n" in diff
