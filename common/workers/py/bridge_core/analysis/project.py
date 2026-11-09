"""Reads a project uploaded as a zip, with the standard library only and
without running or importing any of it.

analyze(filename, data) gives the project's overview, valid against
common/contracts/ai/project-analysis.json: each file with its kind, size and title, whether it's an
entry point or a test, the project's modules it imports, the packages it imports and the files its
code names, then the packages the requirements files list and what was left out. An Excel workbook
whose cells hold formulas is a workbook to convert, as one uploaded alone is, and one with
none a data file. Each file the code reads, other than code, is named where the import puts it in
the workspace's data files. member(filename, data, path) gives one of its files, to analyse
or read as a file uploaded alone.

It bounds what it unpacks, and leaves out what a project doesn't need, which is never read: hidden
files and folders, such as .git and .env, caches, virtual environments, compiled files and links.

This module opens the zip within its bounds, reads each file into its entry, links the files that
import and read each other, and names the data files; it holds the limits the tests patch. The
rest of the reader is beside it, and each module imports only those above it in this list:

- projectfiles: why a file is left out, a file's kind, whether it's a test's or describes the
  project, and a text file's text and title;
- projectcode: what a notebook's or a module's code imports, runs and names, and whether it's an
  entry point;
- projectimports: the project's files an import resolves to, and the files a text literal names;
- requirements: the packages the requirements files and pyproject.toml list.

Callers import every name from here, so this module re-exports the names of those modules too.
"""

from __future__ import annotations

import hashlib
import io
import posixpath
import zipfile
import zlib
from typing import Any

from bridge_core.analysis import notebook, sheet, xlsx
from bridge_core.analysis.projectcode import (
    MAX_PATH,
    Code,
    read_module,
    read_notebook,
    runs,
    runs_of,
)
from bridge_core.analysis.projectfiles import (
    COMPILED_EXTENSIONS,
    DATA_EXTENSIONS,
    DRIVE,
    ENVIRONMENT_FOLDERS,
    GENERATED_FOLDERS,
    LINK,
    MAX_TITLE,
    REASONS,
    TEST,
    TEXT_EXTENSIONS,
    TEXT_NAMES,
    is_described,
    is_test,
    kind_of,
    left_out,
    text_of,
    title_of,
)
from bridge_core.analysis.projectimports import find, is_package, join, reads, resolve, roots
from bridge_core.analysis.requirements import (
    ARCHIVE_NAME,
    EGG,
    REQUIREMENT_NAME,
    REQUIREMENT_URL,
    REQUIREMENTS,
    lists_requirements,
    pyproject_specs,
    requirement_name,
    requirements_of,
    requirements_specs,
)

# What callers import from here: the names of the modules above, and this module's own.
__all__ = [
    "ARCHIVE_NAME",
    "CODE",
    "COMPILED_EXTENSIONS",
    "Code",
    "DATA_EXTENSIONS",
    "DRIVE",
    "EGG",
    "ENVIRONMENT_FOLDERS",
    "GENERATED_FOLDERS",
    "LINK",
    "MAX_FILES",
    "MAX_PATH",
    "MAX_SIZE",
    "MAX_TITLE",
    "MAX_UNPACKED",
    "Project",
    "ProjectError",
    "REASONS",
    "REQUIREMENTS",
    "REQUIREMENT_NAME",
    "REQUIREMENT_URL",
    "SCHEMA_VERSION",
    "TEST",
    "TEXT_EXTENSIONS",
    "TEXT_NAMES",
    "UNPACKED",
    "analyze",
    "find",
    "is_described",
    "is_package",
    "is_test",
    "join",
    "kind_of",
    "left_out",
    "link_files",
    "lists_requirements",
    "member",
    "name_data_files",
    "notebook",
    "pyproject_specs",
    "read_files",
    "read_module",
    "read_notebook",
    "read_workbook",
    "reads",
    "requirement_name",
    "requirements_of",
    "requirements_specs",
    "resolve",
    "root_of",
    "roots",
    "runs",
    "runs_of",
    "safe",
    "sheet",
    "skipped_of",
    "text_of",
    "title_of",
    "xlsx",
]

SCHEMA_VERSION = 1
# The largest zip, and the largest file in it that's read, as for a file uploaded alone
MAX_SIZE = notebook.MAX_SIZE
# The most files a project holds once what it doesn't need is left out, and the most they unpack to
MAX_FILES = 200
MAX_UNPACKED = 100 * 1024 * 1024
# The kinds of the project's code, and the compressions a data file is unpacked from in the browser too
CODE = ("notebook", "module")
UNPACKED = (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)


class ProjectError(ValueError):
    """The zip can't be read as a project, or a file of it can't be read. The message says why, for the user."""


class Project:
    """A project's zip: the files it keeps, by path, in order, and the ones it leaves out, by path, with why."""

    def __init__(self, filename: str, data: bytes):
        self.filename = filename
        if len(data) > MAX_SIZE:
            raise ProjectError(f"{filename} is {len(data) / 2**20:.1f} MB, over the {MAX_SIZE // 2**20} MB a zip can be")
        try:
            self.zip = zipfile.ZipFile(io.BytesIO(data))
            infos = self.zip.infolist()
        except (zipfile.BadZipFile, zipfile.LargeZipFile, ValueError, EOFError, OSError):
            raise ProjectError(f"{filename} isn't a zip that can be read") from None
        entries = []
        self.left_out: dict[str, tuple[str, str]] = {}
        for info in infos:
            if info.is_dir():
                continue
            raw = info.filename.replace("\\", "/")
            parts = [p for p in raw.split("/") if p not in ("", ".")]
            if raw.startswith("/") or DRIVE.match(raw) or ".." in parts:
                self.left_out[raw] = ("unsafe-path", raw)
            elif parts:
                entries.append(("/".join(parts), parts, info))
        environments = {posixpath.dirname(path) for path, parts, _ in entries if parts[-1] == "pyvenv.cfg"}
        files = {}
        for path, parts, info in entries:
            reason, where = left_out(path, parts, info, environments)
            if reason is None and path in files:
                reason, where = "duplicate", path
            if reason is None:
                files[path] = info
            else:
                self.left_out[path] = (reason, where)
        self.files = dict(sorted(files.items()))
        if len(self.files) > MAX_FILES:
            raise ProjectError(
                f"{filename} holds {len(self.files)} files, leaving out hidden, generated and compiled ones, over the "
                f"{MAX_FILES} a project can hold: zip only the project's code and the data it reads"
            )
        self.unpacked = sum(info.file_size for info in self.files.values())
        if self.unpacked > MAX_UNPACKED:
            raise ProjectError(
                f"{filename} unpacks to {self.unpacked / 2**20:.1f} MB, over the {MAX_UNPACKED // 2**20} MB a project can: "
                "zip only the project's code and the data it reads"
            )

    def read(self, path: str) -> bytes:
        """A kept file's bytes. Raises ProjectError for one the project doesn't keep, over MAX_SIZE, or that can't be unpacked."""
        name = f"{self.filename}/{path}"
        info = self.files.get(path)
        if info is None:
            if path in self.left_out:
                raise ProjectError(f"{name} is left out of the project, as {REASONS[self.left_out[path][0]]}, so it isn't read")
            raise ProjectError(f"{self.filename} has no file {path}")
        if info.file_size > MAX_SIZE:
            raise ProjectError(f"{name} is {info.file_size / 2**20:.1f} MB, over the {MAX_SIZE // 2**20} MB a file can be")
        try:
            return self.zip.read(info)
        except (NotImplementedError, RuntimeError):
            # Such as LZMA, whose module Pyodide doesn't load
            raise ProjectError(f"{name} is compressed in a way that can't be read here: zip it again with the usual compression") from None
        except (zipfile.BadZipFile, EOFError, OSError, zlib.error):
            raise ProjectError(f"{name} can't be unpacked: the zip is damaged") from None


def member(filename: str, data: bytes, path: str) -> tuple[str, bytes]:
    """One of a project's files: its name, `<zip>/<path>`, and its bytes, to analyse or read as a
    file uploaded alone. Raises ProjectError for a file the project doesn't keep, or that can't be read."""
    path = "/".join(p for p in path.replace("\\", "/").split("/") if p not in ("", "."))
    return f"{filename}/{path}", Project(filename, bytes(data)).read(path)


def analyze(filename: str, data: bytes) -> dict[str, Any]:
    """A project's overview, from its zip's name and bytes. Raises ProjectError for a zip it can't read."""
    data = bytes(data)
    project = Project(filename, data)
    paths = set(project.files)
    found, requirements = read_files(filename, project)
    link_files(found, paths)
    files = list(found.values())
    root = root_of(paths)
    name_data_files(files, filename, root, project)
    return {
        "schemaVersion": SCHEMA_VERSION,
        "source": {
            "name": filename,
            "size": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "files": len(files),
            "unpacked": project.unpacked,
        },
        "root": root,
        "files": files,
        "packages": sorted({p for entry in files for p in entry["packages"]}),
        "requirements": requirements,
        "skipped": skipped_of(project),
    }


def read_files(filename: str, project: Project) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
    """Each kept file's entry, by path, with what its code imports, runs and names still to resolve,
    and the packages the requirements files list."""
    found = {}
    requirements = []
    for path, info in project.files.items():
        kind = kind_of(path)
        entry = {
            "path": path, "kind": kind, "size": info.file_size, "title": None, "entry": False, "test": is_test(path),
            "imports": [], "importedBy": [], "packages": [], "reads": [], "dataFile": None, "issue": None,
        }
        found[path] = entry
        if sheet.is_workbook(path):
            read_workbook(entry, f"{filename}/{path}", project)
            continue
        described = is_described(path)
        lists = lists_requirements(path)
        if kind not in CODE and not described and not lists:
            continue
        try:
            content = project.read(path)
        except ProjectError as err:
            entry["issue"] = str(err)
            continue
        if kind == "notebook":
            read_notebook(entry, f"{filename}/{path}", content)
        elif kind == "module":
            read_module(entry, f"{filename}/{path}", content)
        elif described:
            entry["title"] = title_of(next(iter(notebook.headings(text_of(content))), None))
        else:
            requirements += requirements_of(path, text_of(content))
    return found, requirements


def link_files(found: dict[str, dict[str, Any]], paths: set[str]) -> None:
    """Resolves what each file's code imports, runs and names into the project's files it imports
    and reads, and the packages it imports, and gives each file the files that import it."""
    for entry in found.values():
        imported, packages = set(), set()
        for name, names, level in entry.pop("_imports", []):
            targets, package = resolve(entry["path"], name, names, level, paths)
            imported.update(targets)
            if package:
                packages.add(package)
        for target in entry.pop("_runs", []):
            imported.update(t for t in (target, f"{target}.py") if t in paths)
        imported.discard(entry["path"])
        entry["imports"] = sorted(imported)
        entry["packages"] = sorted(packages)
        entry["reads"] = sorted(reads(entry["path"], entry.pop("_literals", ()), paths) - imported)
        for target in imported:
            found[target]["importedBy"].append(entry["path"])
    for entry in found.values():
        entry["importedBy"].sort()


def root_of(paths: set[str]) -> str:
    """The project's own folder, `<folder>/`, when every file is in the same one, or ""."""
    tops = {path.split("/")[0] for path in paths}
    return f"{next(iter(tops))}/" if len(tops) == 1 and all("/" in path for path in paths) else ""


def skipped_of(project: Project) -> list[dict[str, Any]]:
    """What the project leaves out, by the file or folder that is and why, with how many files each holds."""
    skipped: dict[tuple[str, str], int] = {}
    for reason, where in project.left_out.values():
        skipped[where, reason] = skipped.get((where, reason), 0) + 1
    return [{"path": where, "reason": reason, "files": count} for (where, reason), count in sorted(skipped.items())]


def name_data_files(files: list[dict[str, Any]], filename: str, root: str, project: Project) -> None:
    """Names each file that the project's code reads, other than its code, where the import puts it
    in the workspace's data files, for its bricks to read: under the zip's name, at its path
    in the project without the project's own folder, such as sales_project/data/orders.csv, as a
    workbook's tables go under the workbook's name. A file over MAX_SIZE, one compressed in a way
    that can't be unpacked everywhere, or one whose name is another's once made safe, gets none."""
    read = {path for entry in files if entry["kind"] in CODE for path in entry["reads"]}
    stem = safe(posixpath.basename(filename).rsplit(".", 1)[0], "project")
    used = set()
    for entry in files:
        path = entry["path"]
        if path not in read or entry["kind"] in CODE or entry["size"] > MAX_SIZE or project.files[path].compress_type not in UNPACKED:
            continue
        data_file = "/".join([stem, *(safe(part, "data") for part in path[len(root):].split("/"))])
        if data_file.upper() not in used:
            used.add(data_file.upper())
            entry["dataFile"] = data_file


def safe(name: str, otherwise: str) -> str:
    """A part of a data file's path, with the characters a workbook's table names keep."""
    return sheet.SAFE_NAME.sub("_", name).strip(" .") or otherwise


def read_workbook(entry: dict[str, Any], name: str, project: Project) -> None:
    """Makes a workbook whose cells hold formulas one to convert, an entry point unless it's a
    test's, and leaves one with none a data file."""
    try:
        if xlsx.has_formulas(name, project.read(entry["path"])):
            entry["kind"] = "workbook"
            entry["entry"] = not entry["test"]
    except (ProjectError, xlsx.WorkbookError) as err:
        entry["issue"] = str(err)
