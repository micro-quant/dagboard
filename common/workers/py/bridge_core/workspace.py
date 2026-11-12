"""Reads a workspace kept in a folder in format 4, as far as a Python library's bricks need it, with
the standard library only.

Format 4 keeps a workspace's parts in these files, every one of them optional:

    settings.json                    its settings, with its libraries' names: library.python and library.r
    pyenv.json                       what its Python library needs of the environment: packages, browserExclude
    renv.json                        what its R library needs of the environment
    logicbricks/python/<library>/    the Python library's import package, named after library.python
    logicbricks/r/<library>/         the R library, an R package
    .dagboard/lock.json              the app's lock, with "format": 4

Format 3 kept the Python library's package at the root, `<library>/`, beside a pyproject.toml whose
[tool.bricks] table named it and declared what it needs. A library's bricks get the same module
paths in both formats, since its package's folder has the library's name in both, so the app gives
them the same ids, `<library>/<module.path>`.

The format's JSON files each have a JSON Schema, in common/contracts/schemas, which the app's
readers check them against (@microquant/contracts/repo-layout). This module holds the same
schemas, without their descriptions, and checks them with the few keywords they use, so a file
reads the same here as in the app: tests/test_workspace.py checks that the schemas are the same,
and runs the cases that the app's tests run too. A file whose `format` is above 4 was written by
a newer app, and is refused with NewerFormatError. Keys a reader doesn't know stay in the object it
reads.

detect_format() tells a listing's format as the app does, and folder_format() a folder's.
python_library() reads a format-4 workspace's Python library: where its package is, and what
pyenv.json declares for it.
"""

from __future__ import annotations

import json
import os
import re
import tomllib
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

# The version of the layout this module reads, which its JSON files and its lock carry as `format`
WORKSPACE_FORMAT = 4

SETTINGS_FILE = "settings.json"
PYENV_FILE = "pyenv.json"
RENV_FILE = "renv.json"
LOGICBRICKS_FOLDER = "logicbricks"
PYTHON_BRICKS_FOLDER = f"{LOGICBRICKS_FOLDER}/python"
R_BRICKS_FOLDER = f"{LOGICBRICKS_FOLDER}/r"
LOCK_FILE = ".dagboard/lock.json"
PYPROJECT = "pyproject.toml"
DAGBOARDS_FOLDER = "dagboards"
WIDGETS_FOLDER = "widgets"

# The Python library's name when settings.json names none, as a new workspace's is
DEFAULT_PYTHON_LIBRARY = "workspace"

# The oldest lock format, format 2, which has format 3's layout
_FIRST_LOCK_FORMAT = 2
# An earlier bundle format's manifest, which a workspace's layout never has at its root
_BUNDLE_MANIFEST = "manifest.json"
# An R package's name, which an R library's is: letters and digits
_R_LIBRARY_NAME = re.compile(r"[A-Za-z][A-Za-z0-9]*\Z", re.ASCII)

_FORMAT = {"const": 4}
_RELEASE = {"type": "string", "pattern": "^py-\\d{4}\\.(0[1-9]|1[0-2])(\\.[1-9]\\d{0,5})?$"}

# settings.json's JSON Schema, as common/contracts/schemas/settings.schema.json has it
SETTINGS_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["format"],
    "properties": {
        "format": _FORMAT,
        "name": {"type": "string", "minLength": 1, "maxLength": 100},
        "description": {"type": "string", "maxLength": 1000},
        "version": {"type": "string", "pattern": "^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)$"},
        "library": {
            "type": "object",
            "properties": {
                "python": {"type": "string", "pattern": "^[A-Za-z_][A-Za-z0-9_]*$"},
                "r": {"type": "string", "pattern": "^[A-Za-z][A-Za-z0-9]*$"},
            },
        },
        "appearance": {"type": "object"},
        "favourites": {"type": "array", "items": {"type": "string", "pattern": "^dagboard:"}},
        "keepResults": {"type": "array", "items": {"type": "string"}},
        "remote": {"type": "string"},
    },
}

# pyenv.json's JSON Schema, as common/contracts/schemas/pyenv.schema.json has it
PYENV_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["format"],
    "properties": {
        "format": _FORMAT,
        "release": _RELEASE,
        "python": {"type": "string", "pattern": "^>=\\d+\\.\\d+$"},
        "packages": {
            "type": "object",
            "propertyNames": {"pattern": "^[a-z0-9]+(-[a-z0-9]+)*$"},
            "additionalProperties": {"type": "string", "pattern": "^(\\*|>=[0-9][0-9A-Za-z.+!-]*)$"},
        },
        "browserExclude": {
            "type": "array",
            "items": {"type": "string", "pattern": "^[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)*$"},
        },
    },
}

# renv.json's JSON Schema, as common/contracts/schemas/renv.schema.json has it
RENV_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["format"],
    "properties": {
        "format": _FORMAT,
        "release": _RELEASE,
        "r": {"type": "string", "pattern": "^>=\\d+\\.\\d+(\\.\\d+)?$"},
        "packages": {
            "type": "object",
            "propertyNames": {"pattern": "^[A-Za-z][A-Za-z0-9.]*[A-Za-z0-9]$"},
            "additionalProperties": {"type": "string", "pattern": "^(\\*|>=[0-9][0-9.-]*)$"},
        },
    },
}


class WorkspaceError(ValueError):
    """A workspace's file or folder this module can't read, with what's wrong with it."""


class NewerFormatError(Exception):
    """A file or lock of a format above WORKSPACE_FORMAT, which a newer app wrote. It isn't a
    WorkspaceError, since the file isn't wrong: what reads it is too old."""

    def __init__(self, file: str, format: int):
        super().__init__(f"{file} was made by a newer dagboard.ai: it has format {format}, and this reads up to {WORKSPACE_FORMAT}")
        self.file = file
        self.format = format
        self.newest = WORKSPACE_FORMAT


_TYPES = {
    "object": lambda v: isinstance(v, dict),
    "array": lambda v: isinstance(v, list),
    "string": lambda v: isinstance(v, str),
}


def _number(value: Any) -> bool:
    # A JSON number: 4 and 4.0 are the same number, and true isn't one
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _whole(value: Any) -> int | None:
    # A JSON number that's a whole number, as JavaScript's Number.isSafeInteger takes it
    return int(value) if _number(value) and float(value).is_integer() and abs(value) <= 2**53 - 1 else None


def _same(value: Any, const: Any) -> bool:
    # JSON Schema's const: numbers compare by value, and other values by type and value
    return value == const if _number(const) and _number(value) else type(value) is type(const) and value == const


def _pattern(pattern: str) -> re.Pattern[str]:
    # JSON Schema's patterns are ECMAScript's: \d is ASCII, and $ is the end of the text, not of a line
    return re.compile(pattern[:-1] + r"\Z" if pattern.endswith("$") else pattern, re.ASCII)


def schema_problems(schema: Mapping[str, Any], value: Any, path: str = "") -> list[str]:
    """The problems with `value` that `schema` finds, each `<JSON pointer>: <what's wrong>`, for
    the keywords the format's schemas use: type, required, properties, const, pattern, minLength,
    maxLength, items, additionalProperties and propertyNames. Empty when it's valid."""
    at = path or "/"
    if "const" in schema and not _same(value, schema["const"]):
        return [f"{at}: must be {json.dumps(schema['const'])}"]
    if "type" in schema and not _TYPES[schema["type"]](value):
        return [f"{at}: must be of type {schema['type']}"]
    problems = []
    if isinstance(value, str):
        # In characters, code points, as JSON Schema counts them
        if "minLength" in schema and len(value) < schema["minLength"]:
            problems.append(f"{at}: must be at least {schema['minLength']} characters long")
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            problems.append(f"{at}: must be at most {schema['maxLength']} characters long")
        if "pattern" in schema and not _pattern(schema["pattern"]).search(value):
            problems.append(f"{at}: must match {schema['pattern']}")
    if isinstance(value, list) and "items" in schema:
        for i, item in enumerate(value):
            problems += schema_problems(schema["items"], item, f"{path}/{i}")
    if isinstance(value, dict):
        problems += [f"{at}: must have the property {json.dumps(key)}" for key in schema.get("required", []) if key not in value]
        properties = schema.get("properties", {})
        for key, item in value.items():
            pointer = f"{path}/{key.replace('~', '~0').replace('/', '~1')}"
            if "propertyNames" in schema and schema_problems(schema["propertyNames"], key):
                problems.append(f"{pointer}: {json.dumps(key)} isn't a name this file takes")
            if key in properties:
                problems += schema_problems(properties[key], item, pointer)
            elif "additionalProperties" in schema:
                problems += schema_problems(schema["additionalProperties"], item, pointer)
    return problems


def read_format_file(file: str, content: str | bytes, schema: Mapping[str, Any]) -> dict[str, Any]:
    """One of the format's JSON files, as the object it holds, once its `format` and its schema
    accept it: keys the schema doesn't name stay in it. Raises NewerFormatError for a whole number
    above WORKSPACE_FORMAT, and WorkspaceError for bytes that aren't UTF-8 JSON, a value that isn't
    an object, and any problem with the schema, each with the file's path."""
    try:
        value = json.loads(content.decode("utf-8") if isinstance(content, bytes) else content)
    except ValueError as err:
        raise WorkspaceError(f"{file} isn't JSON: {err}") from None
    if not isinstance(value, dict):
        raise WorkspaceError(f"{file} must hold a JSON object")
    # A newer format is told first, since its other keys may be what that format means by them
    format = _whole(value.get("format"))
    if format is not None and format > WORKSPACE_FORMAT:
        raise NewerFormatError(file, format)
    problems = schema_problems(schema, value)
    if problems:
        raise WorkspaceError(f"{file}: {'; '.join(problems)}")
    return value


def read_settings(content: str | bytes) -> dict[str, Any]:
    """settings.json's settings, as read_format_file reads them."""
    return read_format_file(SETTINGS_FILE, content, SETTINGS_SCHEMA)


def read_pyenv(content: str | bytes) -> dict[str, Any]:
    """pyenv.json's declaration, what the Python library needs of the environment, as read_format_file reads it."""
    return read_format_file(PYENV_FILE, content, PYENV_SCHEMA)


def read_renv(content: str | bytes) -> dict[str, Any]:
    """renv.json's declaration, what the R library needs of the environment, as read_format_file reads it."""
    return read_format_file(RENV_FILE, content, RENV_SCHEMA)


def library_names(settings: Mapping[str, Any] | None = None) -> dict[str, str]:
    """The workspace's libraries' names, by language, which its dagboards name their bricks by.
    `python` is settings.json's library.python, or `workspace`. `r` is library.r, or else the
    Python library's name when that's letters and digits alone, since an R package's name can't
    hold `_`; otherwise it's left out, and a workspace with R bricks must name it."""
    library = (settings or {}).get("library") or {}
    python = library.get("python", DEFAULT_PYTHON_LIBRARY)
    r = library.get("r", python if _R_LIBRARY_NAME.match(python) else None)
    return {"python": python, **({"r": r} if r is not None else {})}


def detect_format(paths: Iterable[str], lock: str | None = None, pyproject: str | None = None) -> dict[str, Any]:
    """The format a folder's files are in, from their paths, relative to its root, and the texts
    of its lock and its pyproject.toml where it has them, as the app tells it, in this order:

    1. the lock's `format`, where the lock's text is given and has one: 2 and 3 are format 3, and
       above 4 is `newer`;
    2. else settings.json, pyenv.json, renv.json or anything in logicbricks/ is format 4;
    3. else a manifest.json at the root is an earlier bundle, `none`;
    4. else a pyproject.toml with a [tool.bricks] table is format 3;
    5. else a lock, a .dgb in dagboards/ or a widget's widget.json is format 4;
    6. else nothing, or only files any repo may have, such as hidden ones or a README, is format 4,
       an empty workspace;
    7. else it's `none`: the files are another kind of project's.

    It gives `{"format": 3 | 4, "by": <what told it>}`, `{"format": "newer", "lockFormat": <n>}`
    or `{"format": "none", "by": "bundle" | "other files"}`, and never raises."""
    listed = list(paths)
    lock_format = None if lock is None else _lock_format(lock)
    if lock_format is not None and lock_format > WORKSPACE_FORMAT:
        return {"format": "newer", "lockFormat": lock_format}
    if lock_format is not None:
        return {"format": 4 if lock_format == WORKSPACE_FORMAT else 3, "by": "lock"}
    if any(path in (SETTINGS_FILE, PYENV_FILE, RENV_FILE) or path.startswith(f"{LOGICBRICKS_FOLDER}/") for path in listed):
        return {"format": 4, "by": "format 4 files"}
    if _BUNDLE_MANIFEST in listed:
        return {"format": "none", "by": "bundle"}
    if PYPROJECT in listed and pyproject is not None and has_bricks_table(pyproject):
        return {"format": 3, "by": "bricks table"}
    if any(path == LOCK_FILE or _is_dagboard_file(path) or _is_widget_manifest(path) for path in listed):
        return {"format": 4, "by": "workspace files"}
    if all(_any_repo_file(path) for path in listed):
        return {"format": 4, "by": "empty"}
    return {"format": "none", "by": "other files"}


def has_bricks_table(pyproject: str) -> bool:
    """Whether a pyproject.toml's text has a [tool.bricks] table, which a format-3 workspace's has."""
    try:
        return isinstance(tomllib.loads(pyproject).get("tool", {}).get("bricks"), dict)
    except tomllib.TOMLDecodeError:
        # The app reads the table's header alone, so a file that isn't all valid TOML has one too
        return any(re.fullmatch(r"\s*\[\s*tool\s*\.\s*bricks\s*\]\s*(#.*)?", line) for line in pyproject.splitlines())


def _lock_format(text: str) -> int | None:
    # The lock's format, when its text is JSON with a whole number from 2 there
    try:
        value = json.loads(text)
    except ValueError:
        return None
    format = _whole(value.get("format")) if isinstance(value, dict) else None
    return format if format is not None and format >= _FIRST_LOCK_FORMAT else None


def _is_dagboard_file(path: str) -> bool:
    # A dagboard's file, directly in dagboards/
    rest = path[len(DAGBOARDS_FOLDER) + 1 :]
    return path.startswith(f"{DAGBOARDS_FOLDER}/") and path.endswith(".dgb") and "/" not in rest


def _is_widget_manifest(path: str) -> bool:
    # A widget's manifest, in widgets/<type>/
    parts = path.split("/")
    return len(parts) == 3 and parts[0] == WIDGETS_FOLDER and parts[1] != "" and parts[2] == "widget.json"


def _any_repo_file(path: str) -> bool:
    # A file any repo may have, which leaves a workspace empty: a hidden one, or one in a hidden
    # folder, a system file, an archiver's folder, or a README, licence or the like at the root
    parts = path.split("/")
    if parts[0] == "__MACOSX" or any(p.startswith(".") or p.startswith("~$") or p.lower() in ("thumbs.db", "desktop.ini") for p in parts):
        return True
    return len(parts) == 1 and re.match(
        r"(readme|licen[cs]e|copying|notice|authors|contributing|changelog|code_of_conduct|security)([.-].*)?\Z", path, re.IGNORECASE
    ) is not None


def folder_format(folder: str) -> dict[str, Any]:
    """The format of the workspace in `folder` on disk, as detect_format tells it from the folder's
    files. Hidden folders aren't walked, as their files leave the format as it is, but the lock is
    read where the folder has it."""
    paths = []
    for root, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        rel = os.path.relpath(root, folder)
        paths += [name if rel == "." else f"{rel.replace(os.sep, '/')}/{name}" for name in sorted(files)]

    def text(path: str) -> str | None:
        try:
            with open(os.path.join(folder, *path.split("/")), encoding="utf-8", errors="replace") as f:
                return f.read()
        except (FileNotFoundError, IsADirectoryError, NotADirectoryError):
            return None

    lock = text(LOCK_FILE)
    if lock is not None:
        paths.append(LOCK_FILE)
    return detect_format(paths, lock=lock, pyproject=text(PYPROJECT) if PYPROJECT in paths else None)


def is_format4(folder: str) -> bool:
    """Whether `folder` holds a format-4 workspace by what only format 4 has: a lock of format 4,
    or settings.json, pyenv.json, renv.json or logicbricks/. A folder with neither, such as a
    format-3 library with its pyproject.toml, isn't. Raises NewerFormatError for a lock of a newer
    format."""
    detected = folder_format(folder)
    if detected["format"] == "newer":
        raise NewerFormatError(LOCK_FILE, detected["lockFormat"])
    return detected["format"] == 4 and detected["by"] in ("lock", "format 4 files")


@dataclass(frozen=True)
class PythonLibrary:
    """A format-4 workspace's Python library, as its settings.json and pyenv.json declare it."""

    # Its name, settings.json's library.python, which is its import package's too
    name: str
    # The folder its package is in, logicbricks/python in the workspace, which a runner puts on
    # sys.path, so a module's import name is its path from there, such as brickutils.df.merge
    root: str
    # Its release version, settings.json's version, where it has one
    version: str | None
    # The environment's packages its bricks import, by normalized name, each with its floor or *
    packages: dict[str, str] = field(default_factory=dict)
    # The module paths in the package, each with what's under it, that a browser can't run
    browser_exclude: list[str] = field(default_factory=list)
    # settings.json's and pyenv.json's objects, {} for a file the workspace doesn't have
    settings: dict[str, Any] = field(default_factory=dict)
    pyenv: dict[str, Any] = field(default_factory=dict)

    @property
    def package(self) -> str:
        """Its import package, named after the library."""
        return self.name

    @property
    def folder(self) -> str:
        """Its package's folder, logicbricks/python/<library>."""
        return os.path.join(self.root, self.name)


def _read(folder: str, file: str, reader: Any) -> dict[str, Any]:
    # A format file of the workspace, or {} when it has none
    try:
        with open(os.path.join(folder, file), "rb") as f:
            content = f.read()
    except FileNotFoundError:
        return {}
    return reader(content)


def python_library(folder: str) -> PythonLibrary:
    """The Python library of the format-4 workspace in `folder`: its package in
    logicbricks/python/<library>/, named by settings.json's library.python, or `workspace`, and
    what pyenv.json declares for it. Other folders in logicbricks/python/ are kept by the
    workspace, and not read. Raises NewerFormatError for a settings.json or pyenv.json of a newer
    format, and WorkspaceError for one it can't read, or a workspace without the library's
    package."""
    folder = os.path.abspath(folder)
    settings = _read(folder, SETTINGS_FILE, read_settings)
    pyenv = _read(folder, PYENV_FILE, read_pyenv)
    name = library_names(settings)["python"]
    root = os.path.join(folder, *PYTHON_BRICKS_FOLDER.split("/"))
    if not os.path.isfile(os.path.join(root, name, "__init__.py")):
        raise WorkspaceError(f"{folder} has no Python library {name}: {PYTHON_BRICKS_FOLDER}/{name}/__init__.py isn't there")
    return PythonLibrary(
        name=name,
        root=root,
        version=settings.get("version"),
        packages=dict(pyenv.get("packages", {})),
        browser_exclude=list(pyenv.get("browserExclude", [])),
        settings=settings,
        pyenv=pyenv,
    )
