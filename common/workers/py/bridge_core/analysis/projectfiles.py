"""Which of a project's files the project reader keeps, and what each is: why a file is left out,
such as a hidden, generated or compiled one, a file's kind and whether it's a test's, from its
path, and a text file's text and its title."""

from __future__ import annotations

import posixpath
import re
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import zipfile

# The longest title kept, in characters
MAX_TITLE = 200

DATA_EXTENSIONS = {
    ".csv", ".tsv", ".json", ".jsonl", ".ndjson", ".parquet", ".feather", ".arrow", ".xlsx", ".xlsm", ".xls",
    ".ods", ".h5", ".hdf5", ".pkl", ".pickle", ".npy", ".npz", ".sqlite", ".db", ".dat", ".xml", ".geojson",
}
TEXT_EXTENSIONS = {
    ".md", ".rst", ".txt", ".toml", ".cfg", ".ini", ".yaml", ".yml", ".sh", ".bat", ".sql", ".r", ".jl",
    ".js", ".ts", ".html", ".css", ".tex",
}
TEXT_NAMES = {"readme", "license", "licence", "makefile", "dockerfile", "procfile", "pipfile", "notice", "authors"}
# Folders of generated files, as an .egg-info folder is, and of installed packages, as a folder
# holding pyvenv.cfg is
GENERATED_FOLDERS = {"__pycache__", "__MACOSX", "node_modules"}
ENVIRONMENT_FOLDERS = {"venv", "virtualenv", "site-packages", "conda-meta"}
COMPILED_EXTENSIONS = {".pyc", ".pyo", ".pyd", ".so", ".dll", ".dylib", ".exe", ".o", ".a", ".class", ".whl", ".egg"}
# The reasons a file is left out, as project-analysis.json names them, with what each means
REASONS = {
    "hidden": "a hidden file or folder",
    "generated": "a generated file",
    "environment": "an installed package or virtual environment",
    "compiled": "a compiled file",
    "link": "a symbolic link",
    "encrypted": "encrypted",
    "unsafe-path": "a path outside the project",
    "duplicate": "a second file with the same path",
}
DRIVE = re.compile(r"^[A-Za-z]:")
TEST = re.compile(r"(?:^|/)(?:tests?/|test_[^/]*\.py$|[^/]*_test\.py$|conftest\.py$)")
# A symbolic link's mode, in a zip entry's external attributes made on Unix
LINK = 0o120000


def left_out(
    path: str,
    parts: list[str],
    info: zipfile.ZipInfo,
    environments: set[str],
) -> tuple[str, str] | tuple[None, None]:
    """Why a file is left out, and the file or folder that is, or (None, None) when it's kept."""
    for i, part in enumerate(parts):
        folder = "/".join(parts[: i + 1])
        where = folder if i == len(parts) - 1 else folder + "/"
        if part.startswith("."):
            return "hidden", where
        if i < len(parts) - 1 and (part in GENERATED_FOLDERS or part.endswith(".egg-info")):
            return "generated", where
        if i < len(parts) - 1 and (part in ENVIRONMENT_FOLDERS or folder in environments):
            return "environment", where
    if (info.external_attr >> 16) & 0o170000 == LINK:
        return "link", path
    if posixpath.splitext(path)[1].lower() in COMPILED_EXTENSIONS:
        return "compiled", path
    if info.flag_bits & 0x1:
        return "encrypted", path
    return None, None


def kind_of(path: str) -> str:
    """A file's kind, from its name: notebook, module, data, text or other. A workbook is data
    until the project reader finds formulas in it."""
    name = posixpath.basename(path).lower()
    extension = posixpath.splitext(name)[1]
    if extension == ".ipynb":
        return "notebook"
    if extension == ".py":
        return "module"
    if extension in DATA_EXTENSIONS:
        return "data"
    if extension in TEXT_EXTENSIONS or (extension == "" and name in TEXT_NAMES) or name.split(".")[0] in TEXT_NAMES:
        return "text"
    return "other"


def is_test(path: str) -> bool:
    """Whether a file is a test's: in a test or tests folder, or named as pytest finds tests."""
    return bool(TEST.search(path))


def is_described(path: str) -> bool:
    """Whether a file describes the project, as a README or a Markdown or reStructuredText file does,
    so that its first heading is its title."""
    return posixpath.splitext(path)[1].lower() in (".md", ".rst") or posixpath.basename(path).lower().startswith("readme")


def text_of(data: bytes) -> str:
    """A text file's text, with every line break a newline, whatever bytes it holds."""
    return data.decode("utf-8", "replace").replace("\r\n", "\n").replace("\r", "\n")


def title_of(text: str | None) -> str | None:
    """A title, on one line and at most MAX_TITLE characters, or None."""
    if not text:
        return None
    text = " ".join(text.split())
    return text if len(text) <= MAX_TITLE else text[: MAX_TITLE - 1].rstrip() + "…"
