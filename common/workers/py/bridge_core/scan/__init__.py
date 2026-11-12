"""Scans the code of bricks from outside the workspace before the user trusts it, without
running or importing any of it, with the standard library only: python -m bridge_core.scan <path>...

scan(files, modules) takes Python files by path, such as a repo's at a commit or the ones an update
changes, and returns the findings, a dict valid against common/contracts/ai/code-scan.json. Each
finding has a rule, a line and a short explanation, for the user deciding whether to trust the code.
The scan informs that decision: it never says code is safe, and code it finds nothing in can still
do harm.

The rules:
- network: modules and calls that reach other hosts, such as requests, urllib, http.client, socket,
  pyodide.http and js.fetch, with the hosts their URLs name when those are literals;
- browser: js, pyodide.ffi and pyodide_js, which reach the page's JavaScript;
- dynamic-code: eval, exec, compile, __import__ and importlib on arguments that aren't literals, code
  loaded from data (marshal, pickle, runpy, and the pickles that pandas.read_pickle, numpy.load with
  allow_pickle and shelve load), names looked up at run time, and long base64, hex,
  zlib, gzip, bz2, lzma or marshal literals;
- system: subprocess, ctypes, os.system and the like, and files written, moved or deleted outside
  the temporary folder;
- unlisted-import: modules that neither the standard library, the runtime's lock nor the files
  themselves give, or, checked against the managed Python environment, neither the
  standard library, the environment's base, the packages the library declares in its
  pyproject.toml's [tool.bricks] packages nor the files themselves;
- unreadable: a file that isn't Python text, doesn't parse or nests too deeply, so it wasn't checked.

Code that literals hand to exec, eval or compile, even through base64 or zlib, is decoded and scanned
too, with its findings on the call's line.

With --environment, the command checks a brick library, as CI does: a folder with its pyproject.toml,
or a format-4 workspace, with its pyenv.json and its package in logicbricks/python/<library>/,
whose code, but its tests and the modules its browser-exclude lists, may import only the standard
library, the environment's base and the allow-listed packages it declares, by --lock's imports. It
fails for a declared package off the allow-list, and exits with 1 when an import isn't one of those.

The package holds scan() and the command. The checks are in its modules, and each module imports
only those above it in this list:

- vocabulary: the modules and calls each rule looks for, as tables;
- findings: a finding, the order findings sort in, and the unreadable finding;
- nodes: a call's argument, the docstrings among nodes, and how the code writes a call's function;
- decoding: a literal's value through base64, zlib and the other decoders, and the literals that
  hold encoded data;
- names: the names a file binds, and what a name or an attribute refers to through them;
- paths: whether a path is in the temporary folder, and the calls that write files outside it;
- network: the calls that contact a host, and the URLs and hosts the code names;
- imports: the modules code may import, and the checks of what an import reaches;
- library: a brick library's declared packages and the files its check leaves out, for the command;
- checks: Code, which scans one file's or literal's code, with the mixins above.

Callers import every name from here, so the package re-exports the names of those modules too.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tomllib
from collections.abc import Iterable, Mapping
from typing import Any

from bridge_core import workspace
from bridge_core.analysis import module
from bridge_core.scan.checks import MAX_NESTED, Code
from bridge_core.scan.decoding import (
    BASE64,
    BINARY_HEADERS,
    CODECS,
    DECODERS,
    HEX,
    LONG_LITERAL,
    MAX_DECODED,
    SHORT_BINARY,
    TEXT_ENCODINGS,
    inflate,
    is_zlib,
)
from bridge_core.scan.findings import finding, parse, place
from bridge_core.scan.imports import (
    RUNTIME_MODULES,
    UNLISTED,
    Available,
    local_modules,
    lock_modules,
    matching,
)
from bridge_core.scan.library import (
    UNDECLARED,
    browser_excluded,
    environment_modules,
    is_test,
    library_settings,
)
from bridge_core.scan.network import HOST, URL, host_of
from bridge_core.scan.nodes import argument, docstrings, label
from bridge_core.scan.paths import TEMP_DIR, is_temp_text
from bridge_core.scan.vocabulary import (
    BROWSER_CALLS,
    BROWSER_MODULES,
    CODE_BUILTINS,
    CODE_CALLS,
    FETCH_METHODS,
    HIDING_MODULES,
    HOST_CALLS,
    IMPORT_CALLS,
    JOIN_CALLS,
    MEMORY_CALLS,
    NETWORK_CALLS,
    NETWORK_MODULES,
    OPEN_CALLS,
    PATH_CALLS,
    PATH_METHODS,
    PATH_WRITE_METHODS,
    PICKLE_FLAGS,
    SYSTEM_CALLS,
    SYSTEM_MODULES,
    SYSTEM_PREFIXES,
    UNPICKLES,
    URL_KEYWORDS,
    URL_TOOLS,
    WRITE_CALLS,
    WRITE_FLAGS,
    WRITE_METHODS,
)

# What callers import from here: the names of the modules above, and this module's own.
__all__ = [
    "Available",
    "BASE64",
    "BINARY_HEADERS",
    "BROWSER_CALLS",
    "BROWSER_MODULES",
    "CODECS",
    "CODE_BUILTINS",
    "CODE_CALLS",
    "Code",
    "DECODERS",
    "FETCH_METHODS",
    "HEX",
    "HIDING_MODULES",
    "HOST",
    "HOST_CALLS",
    "IMPORT_CALLS",
    "JOIN_CALLS",
    "LONG_LITERAL",
    "MAX_DECODED",
    "MAX_NESTED",
    "MEMORY_CALLS",
    "NETWORK_CALLS",
    "NETWORK_MODULES",
    "OPEN_CALLS",
    "PATH_CALLS",
    "PATH_METHODS",
    "PATH_WRITE_METHODS",
    "PICKLE_FLAGS",
    "RULES",
    "RUNTIME_MODULES",
    "SCHEMA_VERSION",
    "SHORT_BINARY",
    "SYSTEM_CALLS",
    "SYSTEM_MODULES",
    "SYSTEM_PREFIXES",
    "TEMP_DIR",
    "TEXT_ENCODINGS",
    "UNDECLARED",
    "UNLISTED",
    "UNPICKLES",
    "URL",
    "URL_KEYWORDS",
    "URL_TOOLS",
    "WRITE_CALLS",
    "WRITE_FLAGS",
    "WRITE_METHODS",
    "argument",
    "browser_excluded",
    "command_parser",
    "docstrings",
    "environment_modules",
    "finding",
    "host_of",
    "inflate",
    "is_temp_text",
    "is_test",
    "is_zlib",
    "label",
    "library_inputs",
    "library_settings",
    "local_modules",
    "lock_modules",
    "main",
    "matching",
    "module",
    "parse",
    "place",
    "read_files",
    "read_inputs",
    "scan",
    "scan_file",
    "to_json",
]

SCHEMA_VERSION = 1
# The rules, in the order of code-scan.json's
RULES = ("network", "browser", "dynamic-code", "system", "unlisted-import", "unreadable")


def scan(files: Mapping[str, str | bytes], modules: Iterable[str] | None = None, why: str = UNLISTED) -> dict[str, Any]:
    """The findings in `files`, a dict of each file's path to its bytes or text, as a dict valid
    against code-scan.json, with the files sorted by path. `modules` are the top-level modules the
    code may import besides the standard library and the files' own, such as lock_modules() gives
    for the runtime's lock, or environment_modules() for the managed environment, with the repo's
    own when only some of its files are given, and `why` says why another import is a finding.
    Without them, imports aren't checked."""
    local = local_modules(files)
    available = None if modules is None else Available({*sys.stdlib_module_names, *RUNTIME_MODULES, *local, *modules}, why)
    results = [scan_file(path, data, available) for path, data in sorted(files.items())]
    return {
        "schemaVersion": SCHEMA_VERSION,
        "files": results,
        "hosts": sorted({host for result in results for host in result["hosts"]}),
    }


def scan_file(path: str, data: str | bytes, available: Available | None) -> dict[str, Any]:
    """One file's result: its path, the hosts it names and its findings, in line order."""
    try:
        text = data.replace("\r\n", "\n").replace("\r", "\n") if isinstance(data, str) else module.read(path, bytes(data))[1]
    except module.ModuleError as err:
        findings = [finding("unreadable", None, None, None, f"{err}, so it wasn't checked")]
        return {"file": path, "hosts": [], "findings": findings}
    code = Code(text, available)
    for f in code.findings:
        f["hosts"] = sorted(f["hosts"])
    findings = sorted(code.findings, key=place)
    hosts = set()
    if any(f["rule"] == "network" for f in findings):
        hosts = {host for f in findings for host in f["hosts"]} | code.literal_hosts()
    return {"file": path, "hosts": sorted(hosts), "findings": findings}


def to_json(result: dict[str, Any]) -> str:
    """The result as the command prints it: the same result gives the same bytes."""
    return json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False) + "\n"


def read_files(paths: Iterable[str]) -> dict[str, bytes]:
    """The .py files under each path, a file or a folder, by their paths relative to it: a folder's
    hidden folders, __pycache__ and node_modules are left out."""
    files = {}
    for path in paths:
        if os.path.isdir(path):
            for folder, subfolders, names in os.walk(path):
                subfolders[:] = sorted(d for d in subfolders if not d.startswith(".") and d not in ("__pycache__", "node_modules"))
                for name in sorted(names):
                    if name.endswith(".py"):
                        full = os.path.join(folder, name)
                        with open(full, "rb") as f:
                            files[os.path.relpath(full, path).replace(os.sep, "/")] = f.read()
        else:
            with open(path, "rb") as f:
                files[os.path.basename(path)] = f.read()
    return files


def main(argv: list[str] | None = None) -> None:
    """The command: prints the findings in the files and folders given as JSON. With
    --environment, it exits with 1 when the library imports what its environment doesn't give."""
    parser = command_parser()
    args = parser.parse_args(argv)
    if args.environment and (not args.lock or len(args.paths) != 1 or not os.path.isdir(args.paths[0])):
        parser.error("--environment takes --lock and one library's folder")
    files, modules, why = read_inputs(args)
    result = scan(files, modules, why)
    sys.stdout.write(to_json(result))
    if args.environment and any(f["rule"] == "unlisted-import" for file in result["files"] for f in file["findings"]):
        sys.exit(1)


def command_parser() -> argparse.ArgumentParser:
    """The command's arguments: the paths to scan, and the --lock and --environment files."""
    parser = argparse.ArgumentParser(prog="python -m bridge_core.scan", description="prints the findings in Python files as JSON (bridge_core.scan)")
    parser.add_argument("paths", nargs="+", metavar="path", help="a Python file, or a folder whose .py files are scanned")
    parser.add_argument("--lock", help="a Pyodide lock, pyodide-lock.json, whose packages' imports the code may import")
    parser.add_argument(
        "--environment",
        help="the assets' environment.json: checks the library in the one folder given, with its pyproject.toml or, in format 4, its pyenv.json, against its base and declared packages, by --lock's imports",
    )
    return parser


def read_inputs(args: argparse.Namespace) -> tuple[dict[str, bytes], list[str] | None, str]:
    """What the command scans, as scan takes it: the files, the modules they may import, from
    --lock's packages, and the reason an import of another module gives. It exits with a message
    when a file can't be read, or a lock or a pyproject.toml isn't valid."""
    why = UNLISTED
    try:
        files = read_files(args.paths)
        modules = None
        if args.lock:
            with open(args.lock, "rb") as f:
                try:
                    lock = json.load(f)
                except ValueError as err:
                    raise ValueError(f"{args.lock} isn't a Pyodide lock: {err}") from None
            modules = lock_modules(lock)
        if args.environment:
            files, modules, why = library_inputs(args, files, lock)
    except OSError as err:
        sys.exit(f"bridge_core.scan: can't read {err.filename}: {err.strerror}")
    except (ValueError, tomllib.TOMLDecodeError, workspace.NewerFormatError) as err:
        sys.exit(f"bridge_core.scan: {err}")
    return files, modules, why


def library_inputs(args: argparse.Namespace, files: dict[str, bytes], lock: Mapping[str, Any]) -> tuple[dict[str, bytes], list[str], str]:
    """What --environment scans of the library: its files, but for its tests and those its
    pyproject.toml leaves out of the browser, the modules its environment's base and declared
    packages give, by the lock's imports, and UNDECLARED as the reason an import of another gives.
    In a format-4 workspace, its files are its package's, logicbricks/python/<library>/, by their
    paths from logicbricks/python, as format 3's are from its folder, and pyenv.json declares its
    packages and browserExclude."""
    with open(args.environment, "rb") as f:
        environment = json.load(f)
    folder = args.paths[0]
    if workspace.is_format4(folder):
        library = workspace.python_library(folder)
        declared, excluded = list(library.packages), library.browser_exclude
        files = {f"{library.package}/{path}": data for path, data in read_files([library.folder]).items()}
        modules = environment_modules(lock, environment, declared, f"{workspace.PYENV_FILE}'s packages")
    else:
        with open(os.path.join(folder, "pyproject.toml"), encoding="utf-8") as f:
            declared, excluded = library_settings(f.read())
        modules = environment_modules(lock, environment, declared)
    files = {path: data for path, data in files.items() if not is_test(path) and not browser_excluded(path, excluded)}
    return files, modules, UNDECLARED
