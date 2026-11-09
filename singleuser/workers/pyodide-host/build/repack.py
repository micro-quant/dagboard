"""Repacks zips for the Pyodide host's assets: precompiled for Pyodide's Python and
stored uncompressed, so that a worker
doesn't compile what it imports at every start:
- "sourceless": each module's source is replaced by its bytecode, for Pyodide's standard library
  and its packages, and the PyPI builds that the assets upgrade some of them to. It runs only in a
  Python started with -X no_debug_ranges, whose bytecode has no column tables: a traceback reads
  them to underline part of a source line, which a sourceless module doesn't have, and they're
  about a tenth of what a first visit downloads;
- "pycache": an unchecked __pycache__/*.pyc goes beside each source, for bridge-core, the host,
  the libraries and their sdists' wheels, whose sources stay for tracebacks and the bricks' code,
  with the column tables that underline a traceback's lines.

`add` puts more files in, such as the *_pb2 modules in bridge-core's wheel. `library` is a brick
library's folder: its wheel leaves out the modules that its pyproject.toml's [tool.bricks]
browser-exclude lists, each with what's under it, which a browser can't run and the app doesn't
list, and its METADATA keeps its headers without the README that follows them, which a
first visit would download and nothing reads. A wheel's RECORD is written afresh, with each
path and no hash or size, as an installed project's RECORD may be and as pip writes bytecode's: the
zips are what Pyodide installs, and nothing checks the hashes, whose random bytes no compression
shrinks, about 46 KB of the install set. Each file gets the same date, so a zip's bytes
depend only on its contents. It must run on CPython 3.14, whose bytecode Pyodide 314 runs.

    python repack.py <jobs.json>

<jobs.json> is a list of {"src", "dst", "mode", "prefix", "add": {name: path}, "library": folder},
where prefix is the folder Pyodide puts the zip's files in, for the code's file names. It prints,
for each job, the top-level modules and packages of what it wrote, as a JSON list.
"""

import importlib.util
import json
import os
import sys
import tomllib
import zipfile
from importlib._bootstrap_external import _code_to_hash_pyc, _code_to_timestamp_pyc

DATE = (1980, 1, 1, 0, 0, 0)


def compiled(source, filename):
    try:
        return compile(source, filename, "exec", dont_inherit=True)
    except (SyntaxError, ValueError):
        return None  # such as test data in Python 2: the source stays


def files(src, add):
    with zipfile.ZipFile(src) as z:
        for info in z.infolist():
            if not info.is_dir():
                yield info.filename, z.read(info)
    for name, path in sorted(add.items()):
        with open(path, "rb") as f:
            yield name, f.read()


def browser_excluded(folder):
    """The modules that a library's browser-exclude lists, as paths in its package, such as feeds/yfinance."""
    with open(os.path.join(folder, "pyproject.toml"), "rb") as f:
        bricks = tomllib.load(f).get("tool", {}).get("bricks", {})
    return [path.replace(".", "/") for path in bricks.get("browser-exclude", [])]


def left_out(name, excluded):
    """Whether `name`, a file of a library's wheel, is one of the modules `excluded` names, or under one."""
    top, _, rest = name.partition("/")
    return top.isidentifier() and any(rest == f"{path}.py" or rest.startswith(f"{path}/") for path in excluded)


def record(out, name):
    lines = [f"{path},," for path in out if path != name]
    return ("\n".join([*lines, f"{name},,"]) + "\n").encode()


def headers(metadata):
    """A METADATA's headers, without the description that may follow them, after a blank line."""
    return metadata.replace(b"\r\n", b"\n").split(b"\n\n", 1)[0].rstrip(b"\n") + b"\n"


def top_level(names):
    """The modules and packages at the top of a zip, as a lock's `imports` lists them."""
    found = set()
    for name in names:
        top, _, rest = name.partition("/")
        if not rest:
            top = top.rpartition(".")[0] if top.endswith((".py", ".pyc")) else ""
        if top.isidentifier() and top != "__pycache__":
            found.add(top)
    return sorted(found)


def column_tables():
    """Whether this Python's bytecode has column tables, as it has unless -X no_debug_ranges is set."""
    return next(compile("x", "", "eval").co_positions())[2] is not None


def repack(src, dst, mode, prefix, add=None, library=None):
    tag = sys.implementation.cache_tag
    excluded = browser_excluded(library) if library else []
    out = {}
    for name, data in files(src, add or {}):
        if left_out(name, excluded):
            continue
        code = compiled(data, prefix + name) if name.endswith(".py") else None
        if code is None:
            out[name] = data
        elif mode == "sourceless":
            out[name + "c"] = _code_to_timestamp_pyc(code, 0, len(data))
        else:
            folder, _, module = name.rpartition("/")
            out[name] = data
            pyc = f"{folder}/__pycache__/{module[:-3]}.{tag}.pyc".lstrip("/")
            out[pyc] = _code_to_hash_pyc(code, importlib.util.source_hash(data), checked=False)
    if library:
        for name in [n for n in out if n.endswith(".dist-info/METADATA")]:
            out[name] = headers(out[name])
    for name in [n for n in out if n.endswith(".dist-info/RECORD")]:
        out[name] = record(out, name)
    with zipfile.ZipFile(dst, "w", zipfile.ZIP_STORED) as z:
        for name, data in out.items():
            info = zipfile.ZipInfo(name, date_time=DATE)
            info.external_attr = 0o644 << 16
            z.writestr(info, data)
    return top_level(out)


def main():
    if sys.version_info[:2] != (3, 14):
        sys.exit(f"repack.py needs CPython 3.14, the Python of Pyodide 314, not {sys.version.split()[0]}")
    with open(sys.argv[1]) as f:
        jobs = json.load(f)
    if any(job["mode"] == "sourceless" for job in jobs) and column_tables():
        sys.exit("repack.py writes sourceless zips only in a Python started with -X no_debug_ranges")
    print(json.dumps([repack(**job) for job in jobs]))


if __name__ == "__main__":
    main()
