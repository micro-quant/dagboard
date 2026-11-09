"""Describes a library's bricks when an app is built, so the app lists them without importing them: python -m bridge_core.library <folder> [--browser] [-o <file>]

The folder holds the library's pyproject.toml and its one import package. Its [tool.bricks] table
names the library for the app (`name`) and lists the modules a browser can't run
(`browser-exclude`): module paths in the package, each with what's under it. --browser leaves them
out before importing anything, and fails when a module it keeps imports one of them.

The command writes one JSON file: the library's name, import package, distribution and version,
and each brick's module path and FunctionInfo, its metadata with fixtures and its code, in
protobuf's JSON. Keys are sorted, so the same library gives the same bytes.

It's a host (README.md): it needs the *_pb2 modules on sys.path, and the library's requirements.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import sys
import time
import tomllib
from collections.abc import Sequence
from typing import Any

if __name__ == "__main__":
    # Bricks run in UTC, as on the servers, and the host sets it before importing the bridge
    os.environ["TZ"] = "UTC"
    if hasattr(time, "tzset"):
        time.tzset()

import faasd_pb2 as faasdpb
from google.protobuf import json_format

from bridge_core import importer

PYPROJECT = "pyproject.toml"


class LibraryError(Exception):
    """A library the command can't describe, with what's wrong with it."""


def describe(folder: str, browser: bool = False) -> dict[str, Any]:
    """The library in `folder`, as the command writes it. With `browser`, without the modules
    that browser-exclude lists, which it doesn't import."""
    folder = os.path.abspath(folder)
    project, bricks = read_pyproject(folder)
    files = sorted(importer.list_files_with_pattern(folder, importer.ENTRYPOINT_PATTERN))
    modules = {importer.module_name_from_path(f, folder): f for f in files}
    packages = sorted({name.split(".")[0] for name in modules})
    if len(packages) != 1:
        raise LibraryError(f"{folder} should hold the bricks of one package, and holds {packages or 'none'}")
    package = packages[0]

    excluded = bricks.get("browser-exclude", []) if browser else []
    for prefix in excluded:
        path = os.path.join(folder, package, *prefix.split("."))
        if not (os.path.isfile(path + ".py") or os.path.isfile(os.path.join(path, "__init__.py"))):
            raise LibraryError(f"browser-exclude names {prefix}, which isn't a module of {package}")

    def is_excluded(module: str) -> bool:
        path = module[len(package) + 1 :]
        return module.startswith(package + ".") and any(path == p or path.startswith(p + ".") for p in excluded)

    kept = {name: f for name, f in modules.items() if not is_excluded(name)}
    imports = []
    for name, path in kept.items():
        imports += [f"{name} imports {dep}" for dep in importer.find_module_deps(name, path) if is_excluded(dep)]
    if imports:
        raise LibraryError("browser-exclude leaves out modules that bricks import: " + "; ".join(sorted(imports)))

    # What a brick prints at import isn't the command's output
    with contextlib.redirect_stdout(sys.stderr):
        imported = importer.import_modules_from_files(list(kept.values()), exclude_prefix=folder, include_code=True)
    return {
        "name": bricks["name"],
        "package": package,
        "distribution": project["name"],
        "version": project["version"],
        "bricks": [
            {"path": name[len(package) + 1 :], "info": json_format.MessageToDict(faasdpb.FunctionInfo(metadata=meta, code=code))}
            for name, (_, meta, code) in sorted(imported.items())
        ],
    }


def read_pyproject(folder: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """The [project] and [tool.bricks] tables of the library's pyproject.toml, checked for the keys the command needs."""
    try:
        with open(os.path.join(folder, PYPROJECT), "rb") as f:
            pyproject = tomllib.load(f)
    except FileNotFoundError:
        raise LibraryError(f"{folder} has no {PYPROJECT}")
    project = pyproject.get("project", {})
    bricks = pyproject.get("tool", {}).get("bricks", {})
    for table, key in (("project", "name"), ("project", "version"), ("tool.bricks", "name")):
        if not isinstance((project if table == "project" else bricks).get(key), str):
            raise LibraryError(f"{PYPROJECT} in {folder} has no [{table}] {key}")
    if not all(isinstance(p, str) for p in bricks.get("browser-exclude", [])):
        raise LibraryError(f"{PYPROJECT} in {folder}: [tool.bricks] browser-exclude should list module paths")
    return project, bricks


def to_json(library: dict[str, Any]) -> str:
    """The library as the command writes it: JSON with sorted keys, so the same library gives the same bytes."""
    return json.dumps(library, sort_keys=True, indent=2, ensure_ascii=False, allow_nan=False) + "\n"


def main(argv: Sequence[str] | None = None) -> None:
    """Runs the command on argv, or on the command line's arguments."""
    parser = argparse.ArgumentParser(prog="python -m bridge_core.library", description=__doc__.split("\n\n")[0])
    parser.add_argument("folder", help="the library's folder, with its pyproject.toml")
    parser.add_argument("--browser", action="store_true", help="leave out the modules browser-exclude lists")
    parser.add_argument("-o", "--output", help="the file to write, instead of stdout")
    args = parser.parse_args(argv)
    try:
        library = describe(args.folder, args.browser)
    except LibraryError as err:
        sys.exit(f"bridge_core.library: {err}")
    text = to_json(library)
    if args.output:
        with open(args.output, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        sys.stdout.write(text)
    print(f"{library['name']}: {len(library['bricks'])} bricks", file=sys.stderr)


if __name__ == "__main__":
    main()
