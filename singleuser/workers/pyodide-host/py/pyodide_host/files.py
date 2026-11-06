"""The files a brick reads that the call doesn't bring. put_data() writes the workspace's data files
that a brick reads, PutDataFiles's, at data/<path> under the working directory the package starts
in, where the brick's code finds them, and removes those the brick doesn't read. put_packages()
writes Start's packages, under a folder first on sys.path, so a library's bricks import its other
modules: the default libraries' packages, which the app gives from their sources' archives in place
of the lock's wheels of them, and a git library's files at a commit."""

import importlib
import os
import sys
import tomllib
from collections.abc import Iterable
from typing import Any

from pyodide_host import managed
from pyodide_host.managed import PYPROJECT, Refused
from pyodide_host.protocol import INTERNAL, INVALID_ARGUMENT, OK, Answer, bytes_of

# Where a brick reads the workspace's data files, as `data/<path>` from its working directory
DATA_DIR = os.path.join(os.getcwd(), "data")

# Where Start's packages go, first on sys.path: a brick library's files that the runtime doesn't ship
PACKAGES_DIR = "/mq/packages"


def put_data(paths: Iterable[Any], files: Iterable[Any], remove: Iterable[Any] = ()) -> Answer:
    """Writes data files under DATA_DIR, each file's bytes at its path, after removing the files at
    the paths in remove, with the folders they leave empty: (OK, None), or (INVALID_ARGUMENT,
    message) for a path outside it, before anything changes, and INTERNAL for a file that can't be
    written, such as one whose folder is a file."""
    paths = [str(path) for path in paths]
    remove = [str(path) for path in remove]
    for path in paths + remove:
        if not _is_relative_path(path):
            return INVALID_ARGUMENT, f"{path!r} isn't a data file's path, such as sales/Orders.csv"
    try:
        for path in remove:
            target = os.path.join(DATA_DIR, *path.split("/"))
            if os.path.isfile(target):
                os.remove(target)
            folder = os.path.dirname(target)
            while folder != DATA_DIR and os.path.isdir(folder) and not os.listdir(folder):
                os.rmdir(folder)
                folder = os.path.dirname(folder)
        for path, data in zip(paths, files):
            target = os.path.join(DATA_DIR, *path.split("/"))
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, "wb") as f:
                f.write(bytes_of(data))
        return OK, None
    except Exception as err:
        return INTERNAL, f"could not write a data file: {err}"


def put_packages(paths: Iterable[Any], files: Iterable[Any]) -> Answer:
    """Writes Start's packages, the files of brick libraries that the worker imports from them
    rather than from the lock, such as the default libraries' packages and a git library's at a
    commit, each file's bytes at its path under PACKAGES_DIR, which goes first on sys.path, so a
    brick imports its library's other modules: (OK, None), or (INVALID_ARGUMENT, message) for a
    path outside it, before anything is written, or for a pyproject.toml that declares a package
    off the managed environment's allow-list, naming it, and INTERNAL for a file that can't be
    written. A git library's pyproject.toml, at the top, says what it declares in [tool.bricks]
    packages, which its bricks may import; the default libraries' declarations are the
    environment's. The worker then loads no package of the lock for the top-level modules the
    files hold (managed.use_start_packages)."""
    paths = [str(path) for path in paths]
    for path in paths:
        if not _is_relative_path(path):
            return INVALID_ARGUMENT, f"{path!r} isn't a package file's path, such as rates/fx/helpers.py"
    for path, data in zip(paths, files):
        if path == PYPROJECT:
            try:
                bricks = tomllib.loads(bytes_of(data).decode("utf-8")).get("tool", {}).get("bricks", {})
                library = (str(bricks["name"]), [str(name) for name in bricks.get("packages", [])])
            except (KeyError, TypeError, ValueError) as err:
                return INVALID_ARGUMENT, f"the library's {PYPROJECT} names no library in [tool.bricks]: {err}"
            try:
                managed.use_start_library(library)
            except Refused as err:
                return INVALID_ARGUMENT, str(err)
    try:
        for path, data in zip(paths, files):
            if path == PYPROJECT:
                continue
            target = os.path.join(PACKAGES_DIR, *path.split("/"))
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, "wb") as f:
                f.write(bytes_of(data))
    except Exception as err:
        return INTERNAL, f"could not write a package's file: {err}"
    if PACKAGES_DIR not in sys.path:
        sys.path.insert(0, PACKAGES_DIR)
    importlib.invalidate_caches()
    managed.use_start_packages(_top_level(path for path in paths if path != PYPROJECT))
    return OK, None


def _top_level(paths: Iterable[str]) -> set[str]:
    """The top-level modules and packages that files at `paths` hold, as a lock's `imports` names
    them: `brickutils` for brickutils/txt/upper.py, and `helpers` for helpers.py."""
    found = set()
    for path in paths:
        top, _, rest = path.partition("/")
        if not rest:
            top = top[: -len(".py")] if top.endswith(".py") else ""
        if top.isidentifier() and top != "__pycache__":
            found.add(top)
    return found


def _is_relative_path(path: str) -> bool:
    """Whether `path` is a file's path below a folder: no part of it empty, `.` or `..`."""
    return all(part not in ("", ".", "..") for part in path.split("/"))
