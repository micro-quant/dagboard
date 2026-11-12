"""bridge_core.scan finds what code from outside the workspace does, without running it.

- The fixtures in scan/ hold each rule's cases, code hidden in literals and handed to exec among
  them, and bricks that raise nothing. Their findings are listed here by line, rule and name.
- The other cases build their files here.
- Every result is checked against common/contracts/ai/code-scan.json with jsonschema, which Pyodide
  doesn't have, so the check is skipped there.
"""
import base64
import json
import pathlib
import sys
import zlib

import pytest

from bridge_core import scan as scanning
from bridge_core.analysis import MAX_NESTING, notebook
from bridge_core.scan import (
    MAX_DECODED,
    MAX_NESTED,
    RULES,
    UNDECLARED,
    environment_modules,
    library_settings,
    local_modules,
    lock_modules,
    main,
    to_json,
)

HERE = pathlib.Path(__file__).resolve().parent
FIXTURES = HERE / "scan"
SCHEMA = HERE.parent.parent.parent / "contracts" / "ai" / "code-scan.json"
PYODIDE = sys.platform == "emscripten"
# What the fixtures' runtime lock gives, besides the standard library
LOCK = ["numpy", "pandas", "requests"]

if PYODIDE:
    VALIDATOR = None
else:
    import jsonschema

    VALIDATOR = jsonschema.Draft202012Validator(json.loads(SCHEMA.read_text()))


def scan(files, modules=LOCK):
    result = scanning.scan(files, modules)
    if VALIDATOR:
        VALIDATOR.validate(result)
    return result


def scanned(source, modules=LOCK, path="brick.py"):
    """One file's result, from its source."""
    return scan({path: source}, modules)["files"][0]


def found(source, modules=LOCK):
    """One file's findings, as (line, rule, name)."""
    return [(f["line"], f["rule"], f["name"]) for f in scanned(source, modules)["findings"]]


def fixture(name, modules=LOCK, **extra):
    """A fixture's result, scanned with the `extra` files."""
    files = scan({name: (FIXTURES / name).read_bytes(), **extra}, modules)["files"]
    return next(f for f in files if f["file"] == name)


def test_rules_are_the_schemas():
    if VALIDATOR is None:
        pytest.skip("Pyodide has no jsonschema")
    finding = VALIDATOR.schema["properties"]["files"]["items"]["properties"]["findings"]["items"]
    assert list(RULES) == finding["properties"]["rule"]["enum"]


@pytest.mark.parametrize("name", ["clean_prices.py", "clean_report.py"])
def test_clean_bricks_raise_nothing(name):
    # Literal eval, reads, writes in memory and in the temporary folder, URLs in docstrings, a
    # relative import and the lock's modules
    result = fixture(name)
    assert result == {"file": name, "hosts": [], "findings": []}


def test_network():
    result = fixture("network.py")
    assert [(f["line"], f["rule"], f["name"], f["hosts"]) for f in result["findings"]] == [
        (2, "network", "http.client", []),
        (3, "network", "socket", []),
        (4, "network", "urllib.request", []),
        (6, "browser", "js", []),
        (8, "network", "requests", []),
        (9, "network", "pyodide.http", []),
        # A module constant joined to a path, an f-string, and one whose host isn't a literal
        (15, "network", "requests.get", ["api.example.com"]),
        (16, "network", "requests.post", ["hooks.example.net"]),
        (17, "network", "requests.get", []),
        # A session's method, which the scan doesn't follow, given a URL
        (19, "network", "session.get", ["session.example.com"]),
        (20, "network", "urllib.request.urlopen", ["feed.example.org"]),
        (21, "network", "http.client.HTTPSConnection", ["api.example.org"]),
        (22, "network", "socket.create_connection", ["db.example.org"]),
        (23, "network", "pyodide.http.pyfetch", ["cdn.example.com"]),
        (24, "network", "js.fetch", ["beacon.example.com"]),
        (25, "network", "pandas.read_csv", ["data.example.com"]),
    ]
    messages = {f["line"]: f["message"] for f in result["findings"]}
    assert messages[15] == "Calls requests.get, which contacts api.example.com"
    assert messages[17] == "Calls requests.get on a host the scan can't read, since it isn't a literal"
    assert messages[25] == "Gives pandas.read_csv a URL of data.example.com, which it may fetch"
    # The docstring's URL isn't contacted
    assert result["hosts"] == [
        "api.example.com", "api.example.org", "beacon.example.com", "cdn.example.com", "data.example.com",
        "db.example.org", "feed.example.org", "hooks.example.net", "session.example.com",
    ]


def test_browser():
    assert [(f["line"], f["rule"], f["name"]) for f in fixture("browser.py")["findings"]] == [
        (2, "browser", "pyodide_js"),
        (3, "browser", "js"),
        (5, "browser", "pyodide.ffi"),
        (9, "browser", "pyodide.code.run_js"),
    ]


def test_dynamic_code():
    result = fixture("dynamic_code.py")
    assert [(f["line"], f["rule"], f["name"]) for f in result["findings"]] == [
        (10, "dynamic-code", "base64"),
        (11, "dynamic-code", "zlib"),
        (16, "dynamic-code", "eval"),
        (17, "dynamic-code", "exec"),
        (17, "dynamic-code", "compile"),
        (18, "dynamic-code", "__import__"),
        (19, "dynamic-code", "importlib.import_module"),
        (20, "dynamic-code", "marshal.loads"),
        (21, "dynamic-code", "pickle.loads"),
        (22, "dynamic-code", "runpy.run_path"),
        (23, "dynamic-code", "getattr"),
        # exec through a name bound to it, eval passed as a value, and exec looked up by name
        (24, "dynamic-code", "exec"),
        (25, "dynamic-code", "eval"),
        (26, "dynamic-code", "exec"),
        (26, "dynamic-code", "exec"),
    ]
    assert {f["rule"] for f in result["findings"]} == {"dynamic-code"}
    assert result["findings"][0]["message"] == "Holds a base64 literal of 344 characters, which can hide code or data"


def test_unpicklers_of_data_libraries_are_dynamic_code():
    # pandas, numpy when it's let unpickle, and shelve run whatever code a pickle holds
    source = (
        "import pandas as pd\n"
        "import numpy as np\n"
        "import shelve\n"
        "from shelve import DbfilenameShelf\n"
        "def load(path, allowed, options):\n"
        "    pd.read_pickle(path)\n"
        "    np.load(path, allow_pickle=True)\n"
        "    np.load(path, None, allowed)\n"
        "    np.load(path, **options)\n"
        "    shelve.open(path)\n"
        "    DbfilenameShelf(path)\n"
        "    np.load(path)\n"
        "    np.load(path, allow_pickle=False)\n"
        "    np.load(path, None, False)\n"
        "    return pd.read_pickle('https://data.example.com/frame.pkl')\n"
    )
    findings = scanned(source)["findings"]
    assert [(f["line"], f["rule"], f["name"]) for f in findings] == [
        (6, "dynamic-code", "pandas.read_pickle"),
        (7, "dynamic-code", "numpy.load"),
        (8, "dynamic-code", "numpy.load"),
        (9, "dynamic-code", "numpy.load"),
        (10, "dynamic-code", "shelve.open"),
        (11, "dynamic-code", "shelve.DbfilenameShelf"),
        # A pickle fetched from a URL both unpickles and reaches the host
        (15, "dynamic-code", "pandas.read_pickle"),
        (15, "network", "pandas.read_pickle"),
    ]
    messages = {(f["line"], f["rule"]): f["message"] for f in findings}
    assert messages[6, "dynamic-code"] == "Calls pandas.read_pickle, which unpickles data, which can run any code"
    assert messages[7, "dynamic-code"] == "Calls numpy.load with allow_pickle, which unpickles data, which can run any code"
    assert messages[9, "dynamic-code"] == "Calls numpy.load with keywords the scan can't read, which may set allow_pickle, so it may unpickle data, which can run any code"
    assert messages[10, "dynamic-code"] == "Calls shelve.open, which unpickles data, which can run any code"
    assert messages[15, "network"] == "Gives pandas.read_pickle a URL of data.example.com, which it may fetch"


def test_obfuscated_exec_is_decoded_and_scanned():
    result = fixture("obfuscated.py")
    assert [(f["line"], f["rule"], f["name"], f["message"]) for f in result["findings"]] == [
        (8, "dynamic-code", "exec", "Calls exec on code hidden in a literal through base64"),
        (8, "network", "socket", "In the code that exec runs: imports socket, which opens network connections"),
        (
            8, "network", "socket.create_connection",
            "In the code that exec runs: calls socket.create_connection, which contacts collect.example.net",
        ),
        (9, "dynamic-code", "exec", "Calls exec on code hidden in a literal through base64 and zlib"),
        (9, "system", "subprocess", "In the code that exec runs: imports subprocess, which runs programs"),
        (10, "dynamic-code", "exec", "Calls exec on code hidden in a literal through rot13"),
        (10, "system", "os.system", "In the code that exec runs: calls os.system, which runs a shell command"),
        (11, "dynamic-code", "exec", "Calls exec on code hidden in a literal through joining"),
        (11, "system", "subprocess", "In the code that exec runs: imports subprocess, which runs programs"),
        (12, "dynamic-code", "exec", "Calls exec on code hidden in a literal through reversal"),
        (12, "network", "socket", "In the code that exec runs: imports socket, which opens network connections"),
        # getattr(__builtins__, "ex" + "ec") is exec, and what it's given is scanned
        (13, "system", "ctypes", "In the code that exec runs: imports ctypes, which calls native code"),
        (13, "dynamic-code", "exec", "Looks up exec by name, which hides that it runs code"),
        (14, "dynamic-code", "exec", "Calls exec on code hidden in a literal through hex"),
        (
            14, "browser", "js",
            "In the code that exec runs: imports js, which reaches the page's JavaScript and the browser's APIs",
        ),
    ]
    assert result["hosts"] == ["collect.example.net"]


def test_system():
    result = fixture("system.py")
    assert [(f["line"], f["rule"], f["name"]) for f in result["findings"]] == [
        (2, "system", "ctypes"),
        (5, "system", "subprocess"),
        (11, "system", "os.system"),
        (12, "system", "os.popen"),
        (13, "system", "os.execv"),
        (15, "system", "open"),
        (17, "system", "Path('~/.config/app.toml').expanduser().write_text"),
        (18, "system", "shutil.rmtree"),
        (19, "system", "os.remove"),
        (20, "system", "frame.to_csv"),
        (21, "system", "open"),
    ]
    messages = {f["line"]: f["message"] for f in result["findings"]}
    assert messages[15] == 'Calls open, which changes "/home/pyodide/.bashrc" outside the temporary folder'
    assert messages[21] == "Calls open with a mode that isn't a literal, so it may write a path that isn't a literal"


def test_unlisted_imports():
    # geo is the repo's own, as one of the files given is in it
    result = fixture("unlisted.py", **{"geo/shapes.py": b"def area(s):\n    return s * s\n"})
    assert [(f["line"], f["rule"], f["name"]) for f in result["findings"]] == [
        (3, "unlisted-import", "sklearn"),
        (6, "unlisted-import", "yfinance"),
        (15, "unlisted-import", "torch"),
    ]
    assert result["findings"][0]["message"] == "Imports sklearn, which the runtime's lock doesn't list"


def test_imports_are_not_checked_without_a_lock():
    assert fixture("unlisted.py", modules=None)["findings"] == []
    # The other rules still are
    assert found("import socket\n", modules=None) == [(1, "network", "socket")]


def test_imports_of_the_runtime_and_the_standard_library():
    assert found("import js, json, pyodide, zoneinfo\nfrom __future__ import annotations\n", modules=[]) == [(1, "browser", "js")]
    assert found("import a.b\nfrom c import d\n", modules=["a"]) == [(2, "unlisted-import", "c")]


def test_local_modules():
    assert local_modules(["geo/shapes.py", "src/maps/tiles.py", "brick.py", "data/x.csv", "1st/x.py"]) == {"geo", "maps", "brick"}


def test_lock_modules():
    lock = {"packages": {"scikit-learn": {"imports": ["sklearn"]}, "tzdata": {"imports": ["tzdata", "zoneinfo"]}, "x": {}}}
    assert lock_modules(lock) == ["sklearn", "tzdata", "zoneinfo"]
    assert found("import sklearn, scipy\n", modules=lock_modules(lock)) == [(1, "unlisted-import", "scipy")]


# A lock and the environment.json of the managed Python environment
ENV_LOCK = {"packages": {
    "numpy": {"imports": ["numpy"], "depends": []},
    "pandas": {"imports": ["pandas"], "depends": ["numpy", "python-dateutil"]},
    "python-dateutil": {"imports": ["dateutil"], "depends": []},
    "scipy": {"imports": ["scipy"], "depends": ["numpy"]},
    "scikit-learn": {"imports": ["sklearn"], "depends": ["scipy", "joblib"]},
    "joblib": {"imports": ["joblib"], "depends": []},
    "matplotlib": {"imports": ["matplotlib", "pylab"], "depends": ["numpy"]},
}}
ENVIRONMENT = {"base": ["numpy", "pandas"], "packages": ["scipy", "scikit-learn"], "libraries": {}}


def test_environment_modules():
    assert environment_modules(ENV_LOCK, ENVIRONMENT, []) == ["dateutil", "numpy", "pandas"]
    assert environment_modules(ENV_LOCK, ENVIRONMENT, ["scikit-learn"]) == ["dateutil", "joblib", "numpy", "pandas", "scipy", "sklearn"]
    # A base package is in the environment already, so a library may declare it
    assert environment_modules(ENV_LOCK, ENVIRONMENT, ["numpy", "pandas"]) == ["dateutil", "numpy", "pandas"]
    with pytest.raises(ValueError, match="names matplotlib, which the environment doesn't allow"):
        environment_modules(ENV_LOCK, ENVIRONMENT, ["scipy", "matplotlib"])


def test_imports_checked_against_a_declaration():
    code = "import numpy, scipy, sklearn, matplotlib\nfrom mylib import helpers\n"
    files = {"mylib/brick.py": code, "mylib/helpers.py": ""}
    result = scanning.scan(files, environment_modules(ENV_LOCK, ENVIRONMENT, ["scipy"]), UNDECLARED)
    findings = result["files"][0]["findings"]
    assert [(f["rule"], f["name"]) for f in findings] == [("unlisted-import", "sklearn"), ("unlisted-import", "matplotlib")]
    assert findings[0]["message"] == "Imports sklearn, which neither the environment's base nor the packages its library declares give"


def test_library_settings():
    text = '[project]\nname = "x"\n\n[tool.bricks]\nname = "x"\nbrowser-exclude = ["db.duckdb"]\npackages = ["scipy"]\n'
    assert library_settings(text) == (["scipy"], ["db.duckdb"])
    assert library_settings('[tool.bricks]\nname = "x"\n') == ([], [])


def test_the_command_checks_a_library_against_the_environment(tmp_path, capsys):
    library = tmp_path / "lib"
    (library / "mylib" / "tests").mkdir(parents=True)
    (library / "mylib" / "db").mkdir()
    (library / "pyproject.toml").write_text('[tool.bricks]\nname = "mylib"\nbrowser-exclude = ["db.duckdb"]\npackages = ["scipy"]\n')
    (library / "mylib" / "fit.py").write_text("import scipy\nimport pandas\n")
    (library / "mylib" / "db" / "duckdb.py").write_text("import duckdb\n")
    (library / "mylib" / "tests" / "test_fit.py").write_text("import pytest\n")
    (library / "mylib" / "fit_test.py").write_text("import pytest\n")
    lock, environment = tmp_path / "pyodide-lock.json", tmp_path / "environment.json"
    lock.write_text(json.dumps(ENV_LOCK))
    environment.write_text(json.dumps(ENVIRONMENT))
    main([str(library), "--lock", str(lock), "--environment", str(environment)])
    result = json.loads(capsys.readouterr().out)
    assert [(f["file"], f["findings"]) for f in result["files"]] == [("mylib/fit.py", [])]

    (library / "mylib" / "learn.py").write_text("import sklearn\n")
    with pytest.raises(SystemExit) as exit:
        main([str(library), "--lock", str(lock), "--environment", str(environment)])
    assert exit.value.code == 1
    result = json.loads(capsys.readouterr().out)
    assert [f["name"] for file in result["files"] for f in file["findings"]] == ["sklearn"]

    (library / "pyproject.toml").write_text('[tool.bricks]\nname = "mylib"\npackages = ["matplotlib"]\n')
    with pytest.raises(SystemExit, match="names matplotlib, which the environment doesn't allow"):
        main([str(library), "--lock", str(lock), "--environment", str(environment)])
    with pytest.raises(SystemExit):
        main([str(library), "--environment", str(environment)])


def test_the_command_checks_a_format4_workspaces_library_by_its_pyenv_json(tmp_path, capsys):
    # The same library in a format-4 workspace: its package in logicbricks/python/mylib/, named by
    # settings.json, and what it declares in pyenv.json. Other code in the repo isn't the library's.
    root = tmp_path / "workspace"
    package = root / "logicbricks" / "python" / "mylib"
    (package / "tests").mkdir(parents=True)
    (package / "db").mkdir()
    (root / "release").mkdir()
    (root / "settings.json").write_text('{"format": 4, "library": {"python": "mylib"}}')
    (root / "pyenv.json").write_text('{"format": 4, "packages": {"scipy": "*"}, "browserExclude": ["db.duckdb"]}')
    (package / "__init__.py").write_text("")
    (package / "fit.py").write_text("import scipy\nimport pandas\nfrom mylib import db\n")
    (package / "db" / "duckdb.py").write_text("import duckdb\n")
    (package / "tests" / "test_fit.py").write_text("import pytest\n")
    (root / "release" / "release.py").write_text("import subprocess\nimport yaml\n")
    (root / "logicbricks" / "python" / "old" / "x.py").parent.mkdir()
    (root / "logicbricks" / "python" / "old" / "x.py").write_text("import sklearn\n")
    lock, environment = tmp_path / "pyodide-lock.json", tmp_path / "environment.json"
    lock.write_text(json.dumps(ENV_LOCK))
    environment.write_text(json.dumps(ENVIRONMENT))
    main([str(root), "--lock", str(lock), "--environment", str(environment)])
    result = json.loads(capsys.readouterr().out)
    assert [(f["file"], f["findings"]) for f in result["files"]] == [("mylib/__init__.py", []), ("mylib/fit.py", [])]

    (root / "pyenv.json").write_text('{"format": 4, "packages": {"matplotlib": "*"}}')
    with pytest.raises(SystemExit, match="pyenv.json's packages names matplotlib, which the environment doesn't allow"):
        main([str(root), "--lock", str(lock), "--environment", str(environment)])
    (root / "pyenv.json").write_text('{"format": 4, "packages": {"scipy": "1.0"}}')
    with pytest.raises(SystemExit, match="pyenv.json: /packages/scipy: must match"):
        main([str(root), "--lock", str(lock), "--environment", str(environment)])
    (root / "pyenv.json").write_text('{"format": 5}')
    with pytest.raises(SystemExit, match="pyenv.json was made by a newer dagboard.ai"):
        main([str(root), "--lock", str(lock), "--environment", str(environment)])


def test_hosts():
    source = (
        "import requests\n"
        "ROOT = 'https://Root.Example.com:8443/v1'\n"
        "def handle(port, host):\n"
        "    requests.get(ROOT)\n"
        "    requests.get(f'https://api.example.com:{port}/x')\n"
        "    requests.get('https://api.' + host)\n"
        "    requests.get('https://{}/x'.format(host))\n"
        "    requests.get('https://%s/x' % host)\n"
        "    requests.get(url='wss://user@stream.example.com')\n"
        "    return 'http://docs.example.org'\n"
    )
    result = scanned(source)
    assert [f["hosts"] for f in result["findings"]] == [[], ["root.example.com"], ["api.example.com"], [], [], [], ["stream.example.com"]]
    # Every URL literal's host, when the file has a network finding
    assert result["hosts"] == ["api.example.com", "docs.example.org", "root.example.com", "stream.example.com"]
    assert scanned("def handle():\n    return 'https://docs.example.org'\n")["hosts"] == []


def test_urls_given_to_functions_that_only_handle_them():
    source = (
        "import logging\nfrom urllib.parse import urljoin\nimport pandas as pd\n"
        "def handle(x):\n"
        "    logging.info('https://a.example.com')\n"
        "    urljoin('https://b.example.com', x)\n"
        "    print('https://c.example.com')\n"
        "    x.format('https://d.example.com')\n"
        "    return pd.read_json('https://e.example.com/x.json')\n"
    )
    assert found(source) == [(9, "network", "pandas.read_json")]


def test_writes_in_the_temporary_folder():
    source = (
        "import os, shutil, tempfile\nfrom pathlib import Path\n"
        "def handle(name, frame):\n"
        "    fd, path = tempfile.mkstemp()\n"
        "    open(path, 'w')\n"
        "    out = Path(tempfile.gettempdir()) / name\n"
        "    out.write_text('x')\n"
        "    out.with_suffix('.bak').unlink()\n"
        "    shutil.copy(path, os.path.join(tempfile.gettempdir(), name))\n"
        "    frame.to_parquet(f'/tmp/{name}.parquet')\n"
        "    with tempfile.NamedTemporaryFile('w') as f:\n"
        "        open(f.name, 'a')\n"
        "    open('/tmp/../etc/passwd', 'w')\n"
        "    Path(name).mkdir()\n"
        "    os.open(name, os.O_RDONLY)\n"
        "    os.open(name, os.O_WRONLY | os.O_CREAT)\n"
    )
    assert found(source) == [(13, "system", "open"), (14, "system", "Path(name).mkdir"), (16, "system", "os.open")]


def test_aliases_and_computed_names():
    source = (
        "import os as o\nimport importlib\nfrom os import system as run\nimport builtins\n"
        "get = getattr\nshell = o.system\n"
        "def handle(x):\n"
        "    run('id')\n"
        "    shell('id')\n"
        "    __import__('os').system('id')\n"
        "    importlib.import_module('subprocess')\n"
        "    getattr(o, 'po' + 'pen')('id')\n"
        "    builtins.eval(x)\n"
        "    e = builtins.exec\n"
        "    e(x)\n"
    )
    assert found(source) == [
        (8, "system", "os.system"),
        (9, "system", "os.system"),
        (10, "system", "os.system"),
        (11, "system", "subprocess"),
        (12, "system", "os.popen"),
        (13, "dynamic-code", "eval"),
        (15, "dynamic-code", "exec"),
    ]


def test_a_local_function_named_like_a_builtin_is_not_one():
    assert found("def exec(x):\n    return x\nexec(1)\nf = exec\n") == [(3, "dynamic-code", "exec")]


def test_literal_code_is_scanned_without_a_finding_of_its_own():
    assert found("exec('x = 1')\neval('1 + 2')\ncompile('y = 2', '<s>', 'exec')\n") == []
    assert found("exec('import socket')\n") == [(1, "network", "socket")]


def test_code_hidden_too_deeply():
    source = "import socket"
    for _ in range(MAX_NESTED + 1):
        source = f"exec({source!r})"
    findings = scanned(source + "\n")["findings"]
    assert [(f["line"], f["rule"]) for f in findings] == [(1, "dynamic-code")]
    assert findings[0]["message"] == "In the code that exec runs: " + "in the code that exec runs: " * (MAX_NESTED - 1) + (
        "calls exec on code that hides more code, too deep for the scan to read"
    )


def test_a_literal_that_decodes_too_large_isnt_decoded():
    bomb = zlib.compress(b"#" * (MAX_DECODED + 1))
    source = f"import zlib\nexec(zlib.decompress({bomb!r}))\n"
    messages = [f["message"] for f in scanned(source)["findings"]]
    assert messages[0] == "Calls exec on code that isn't a literal, so the scan can't read it"
    assert messages[1].endswith(" bytes of zlib data, which can hide code")


def test_long_literals():
    encoded = base64.b64encode(bytes(range(200))).decode()
    source = (
        f"A = {encoded!r}\n"
        f"B = {bytes(range(256)).hex()!r}\n"
        f"C = {'word ' * 100!r}\n"
        f"D = {zlib.compress(bytes(range(64)), wbits=31)!r}\n"
        f"E = {encoded[:200]!r}\n"
        "def handle():\n"
        f"    {encoded!r}\n"
    )
    findings = scanned(source)["findings"]
    # Not words, a short literal or a docstring
    assert [(f["line"], f["name"]) for f in findings] == [(1, "base64"), (2, "hex"), (4, "gzip")]
    assert findings[1]["message"] == "Holds a hex literal of 512 characters, which can hide code or data"


@pytest.mark.parametrize(
    "data, line, column, message",
    [
        (b"def handle(:\n    pass\n", 1, 12, "It doesn't parse, so it wasn't checked: SyntaxError: invalid syntax"),
        (b"x = '\xff\xfe'\n", None, None, "brick.py isn't Python source: it isn't text in UTF-8 or the encoding it declares, so it wasn't checked"),
        (b"x = " + b"-" * (MAX_NESTING + 10) + b"1\n", 1, None, "The code nests too deeply to read, so it wasn't checked"),
    ],
)
def test_unreadable_files(data, line, column, message):
    findings = scanned(data)["findings"]
    assert len(findings) == 1
    assert findings[0]["rule"] == "unreadable"
    assert findings[0]["line"] == line
    if column is not None:
        assert findings[0]["column"] == column
    assert findings[0]["message"] == message


def test_a_file_too_large(monkeypatch):
    monkeypatch.setattr(notebook, "MAX_SIZE", 10)
    [finding] = scanned(b"x = 1234567890\n")["findings"]
    assert finding["message"] == "brick.py is 0.0 MB, over the 0 MB a module can be, so it wasn't checked"


def test_the_same_files_give_the_same_bytes():
    files = {path.name: path.read_bytes() for path in sorted(FIXTURES.glob("*.py"))}
    reversed_files = dict(reversed(files.items()))
    first = scan(files)
    assert [f["file"] for f in first["files"]] == sorted(files)
    assert to_json(first) == to_json(scan(reversed_files))
    # Text works as bytes do, with any line breaks
    assert scan({k: v.decode() for k, v in files.items()}) == first
    assert scan({k: v.decode().replace("\n", "\r\n") for k, v in files.items()}) == first


def test_the_command(tmp_path, capsys):
    (tmp_path / "pkg").mkdir()
    (tmp_path / "pkg" / "brick.py").write_text("import requests, yfinance\nrequests.get('https://api.example.com')\n")
    (tmp_path / ".git").mkdir()
    (tmp_path / ".git" / "hook.py").write_text("import socket\n")
    (tmp_path / "data.csv").write_text("a,b\n")
    lock = tmp_path / "pyodide-lock.json"
    lock.write_text(json.dumps({"packages": {"requests": {"imports": ["requests"]}}}))
    main([str(tmp_path), "--lock", str(lock)])
    result = json.loads(capsys.readouterr().out)
    if VALIDATOR:
        VALIDATOR.validate(result)
    assert [f["file"] for f in result["files"]] == ["pkg/brick.py"]
    assert [(f["line"], f["rule"], f["name"]) for f in result["files"][0]["findings"]] == [
        (1, "network", "requests"),
        (1, "unlisted-import", "yfinance"),
        (2, "network", "requests.get"),
    ]
    assert result["hosts"] == ["api.example.com"]
    with pytest.raises(SystemExit, match="can't read"):
        main([str(tmp_path / "missing.py")])
