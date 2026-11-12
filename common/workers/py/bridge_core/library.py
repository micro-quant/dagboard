"""Describes a library's bricks when an app is built, so the app lists them without importing them: python -m bridge_core.library <folder> [--browser] [-o <file>]

The folder holds a workspace, in format 3 or 4 (bridge_core.workspace):
- format 3: the library's pyproject.toml and its one import package. Its [tool.bricks] table names
  the library for the app (`name`) and lists the modules a browser can't run (`browser-exclude`),
  and its [project] table gives the distribution and version;
- format 4: settings.json, whose library.python names the library and its import package, in
  logicbricks/python/<library>/, and whose version is the library's, and pyenv.json, whose
  browserExclude lists the modules a browser can't run. The distribution is the library's name, as
  an R library's is, since format 4 names none.

The modules a browser can't run are module paths in the package, each with what's under it.
--browser leaves them out before importing anything, and fails when a module it keeps imports one
of them. A library's bricks get the same module paths in both formats.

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

from bridge_core import importer, workspace

PYPROJECT = "pyproject.toml"


class LibraryError(Exception):
    """A library the command can't describe, with what's wrong with it."""


def describe(folder: str, browser: bool = False) -> dict[str, Any]:
    """The library in `folder`, as the command writes it. With `browser`, without the modules
    that browser-exclude lists, which it doesn't import."""
    folder = os.path.abspath(folder)
    try:
        if workspace.is_format4(folder):
            return describe_workspace(folder, browser)
    except (workspace.WorkspaceError, workspace.NewerFormatError) as err:
        raise LibraryError(str(err)) from None
    project, bricks = read_pyproject(folder)
    files = sorted(importer.list_files_with_pattern(folder, importer.ENTRYPOINT_PATTERN))
    modules = {importer.module_name_from_path(f, folder): f for f in files}
    packages = sorted({name.split(".")[0] for name in modules})
    if len(packages) != 1:
        raise LibraryError(f"{folder} should hold the bricks of one package, and holds {packages or 'none'}")
    excluded = bricks.get("browser-exclude", []) if browser else []
    return _describe(folder, packages[0], modules, excluded, "browser-exclude", {
        "name": bricks["name"], "distribution": project["name"], "version": project["version"],
    })


def describe_workspace(folder: str, browser: bool = False) -> dict[str, Any]:
    """The Python library of the format-4 workspace in `folder`, as describe gives it. Raises
    LibraryError for a workspace without a library or a version, and
    bridge_core.workspace's errors for a settings.json or pyenv.json it can't read."""
    library = workspace.python_library(folder)
    if library.version is None:
        raise LibraryError(f"{workspace.SETTINGS_FILE} in {folder} has no version")
    files = sorted(importer.list_files_with_pattern(library.folder, importer.ENTRYPOINT_PATTERN))
    modules = {importer.module_name_from_path(f, library.root): f for f in files}
    excluded = library.browser_exclude if browser else []
    return _describe(library.root, library.package, modules, excluded, f"{workspace.PYENV_FILE}'s browserExclude", {
        "name": library.name, "distribution": library.name, "version": library.version,
    })


def _describe(root: str, package: str, modules: dict[str, str], excluded: list[str], exclude_key: str, names: dict[str, str]) -> dict[str, Any]:
    # The bricks of `package`, whose folder is in `root`, from their files by module name, without
    # the `excluded` module paths, with the library's `names`: its name, distribution and version
    for prefix in excluded:
        path = os.path.join(root, package, *prefix.split("."))
        if not (os.path.isfile(path + ".py") or os.path.isfile(os.path.join(path, "__init__.py"))):
            raise LibraryError(f"{exclude_key} names {prefix}, which isn't a module of {package}")

    def is_excluded(module: str) -> bool:
        path = module[len(package) + 1 :]
        return module.startswith(package + ".") and any(path == p or path.startswith(p + ".") for p in excluded)

    kept = {name: f for name, f in modules.items() if not is_excluded(name)}
    imports = []
    for name, path in kept.items():
        imports += [f"{name} imports {dep}" for dep in importer.find_module_deps(name, path) if is_excluded(dep)]
    if imports:
        raise LibraryError(f"{exclude_key} leaves out modules that bricks import: " + "; ".join(sorted(imports)))

    # What a brick prints at import isn't the command's output
    with contextlib.redirect_stdout(sys.stderr):
        imported = importer.import_modules_from_files(list(kept.values()), exclude_prefix=root, include_code=True)
    return {
        "name": names["name"],
        "package": package,
        "distribution": names["distribution"],
        "version": names["version"],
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
    parser.add_argument("folder", help="the workspace's folder: in format 3, with its pyproject.toml; in format 4, with its settings.json")
    parser.add_argument("--browser", action="store_true", help="leave out the modules browser-exclude, or pyenv.json's browserExclude, lists")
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
