"""Analyses code to import into microQuant without running or importing any of it,
with the standard library only: python -m bridge_core.analysis <file>

analyze(filename, data) takes a Jupyter notebook's or a Python module's bytes and returns its
analysis, a dict valid against common/contracts/ai/code-analysis.json: the steps (a notebook's
cells, a module's # %% cells or its top-level code), the names each defines, uses and changes, the
flow between them, the candidate parameters and outputs, the imports and packages, a notebook's saved
outputs and the issues. The same bytes give the same result, in CPython and in Pyodide. python.py
reads the steps' code, with the modules its docstring lists.

read_code(filename, data, steps) gives the source of the steps the analysis names, which it doesn't
hold, and reads what analyze refuses too: a notebook in another nbformat or for another kernel by
its cells, and any other text, such as a CSV, as one step.

analyze_project(filename, data) takes a project's zip and returns its overview, valid against
common/contracts/ai/project-analysis.json (project.py): its files, the project's modules each
imports, the packages, which of its workbooks hold formulas, and what it leaves out. analyze,
read_code and the sheet functions below read one of its files, by its path in the zip, as `member`.

analyze_sheet(filename, data) takes an Excel workbook's bytes (.xlsx or .xlsm), or a CSV file's
(.csv), which it reads as a workbook with one table (csvbook.py), and returns its
analysis, valid against common/contracts/ai/sheet-analysis.json: its data tables, inputs,
formula groups, outputs, charts and the values Excel saved, with no model. sheet_tables
gives each table's CSV, by the path of its data file, and read_sheet the cells of ranges, with a
table's rows and a group's values past the first ten withheld. sheet.py splits the workbook into
its parts, with the modules its docstring lists.

split_module(filename, data) splits one Python module, build_from_module's, into bricks and a
dagboard's plan, and join_module(data) writes a dagboard's bricks and plan back as such a module
(onefile.py).

The package's own modules hold the rest: steps.py reads a notebook's or a module's steps, readcode.py
gives their source, nesting.py keeps the parser within the stack, and files.py finds the file to
read. This module names what they offer, so callers import it all from bridge_core.analysis.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable
from typing import Any

from bridge_core.analysis import magics, module, notebook, project, python, sheet, xlsx
from bridge_core.analysis.files import AnalysisError, member_of
from bridge_core.analysis.nesting import (
    MAX_DEPTH,
    MAX_NESTING,
    NESTING_KEYWORDS,
    TOO_DEEP,
    nesting_too_deep,
    parse,
    too_deep,
)
from bridge_core.analysis.onefile import join_module, split_module
from bridge_core.analysis.readcode import (
    FILE_STEP,
    MAX_SOURCE,
    code_step,
    decode,
    file_steps,
    read_code,
)
from bridge_core.analysis.steps import (
    SCHEMA_VERSION,
    analyze_module,
    analyze_notebook,
    entry,
    module_parts,
    parse_and_add,
    read_magics,
    read_step,
    result,
)

__all__ = [
    "FILE_STEP",
    "MAX_DEPTH",
    "MAX_NESTING",
    "MAX_SOURCE",
    "NESTING_KEYWORDS",
    "SCHEMA_VERSION",
    "TOO_DEEP",
    "AnalysisError",
    "analyze",
    "analyze_module",
    "analyze_notebook",
    "analyze_project",
    "analyze_sheet",
    "code_step",
    "decode",
    "entry",
    "file_steps",
    "join_module",
    "magics",
    "member_of",
    "module",
    "module_parts",
    "nesting_too_deep",
    "notebook",
    "parse",
    "parse_and_add",
    "project",
    "python",
    "read_code",
    "read_magics",
    "read_sheet",
    "read_step",
    "result",
    "sheet",
    "sheet_tables",
    "split_module",
    "to_json",
    "too_deep",
    "xlsx",
]


def analyze(filename: str, data: bytes, member: str | None = None) -> dict[str, Any]:
    """The analysis of a file, from its name and bytes, or of the file at `member`, a path in a
    project's zip, named `<zip>/<path>`. Raises AnalysisError for a file it can't read."""
    filename, data = member_of(filename, data, member)
    name = filename.lower()
    try:
        if name.endswith(".ipynb"):
            return analyze_notebook(filename, data)
        if name.endswith(".py"):
            return analyze_module(filename, data)
    except (notebook.NotebookError, module.ModuleError) as err:
        raise AnalysisError(str(err)) from None
    raise AnalysisError(f"{filename} isn't a Jupyter notebook (.ipynb) or a Python module (.py), which are what can be analysed")


def analyze_project(filename: str, data: bytes) -> dict[str, Any]:
    """A project's overview, from its zip's name and bytes. Raises AnalysisError for a zip it can't read."""
    if not filename.lower().endswith(".zip"):
        raise AnalysisError(f"{filename} isn't a zip (.zip), which is what a project is read from")
    try:
        return project.analyze(filename, data)
    except project.ProjectError as err:
        raise AnalysisError(str(err)) from None


def analyze_sheet(filename: str, data: bytes, member: str | None = None) -> dict[str, Any]:
    """An Excel workbook's analysis, or a CSV file's, as one table, from its name and bytes,
    or of the workbook at `member` in a project's zip, as analyze reads one. Raises AnalysisError
    for a file it can't read."""
    return _sheet(sheet.analyze, filename, data, member)


def sheet_tables(filename: str, data: bytes, member: str | None = None) -> list[dict[str, str]]:
    """An Excel workbook's tables, or a CSV file's one, as the CSV of each data file the analysis
    names: [{path, text}]. `member` reads the workbook at that path in a project's zip, as
    analyze_sheet does."""
    return _sheet(sheet.tables, filename, data, member)


def read_sheet(
    filename: str,
    data: bytes,
    ranges: Iterable[str] | None = None,
    member: str | None = None,
) -> dict[str, Any]:
    """The cells of an Excel workbook's ranges, such as Orders!A1:D20, a sheet, a table or a defined
    name, or of every sheet when `ranges` is None: {file, cells, withheld, truncated}. `member`
    reads the workbook at that path in a project's zip, as analyze_sheet does. Raises
    AnalysisError for a range the workbook doesn't have."""
    return _sheet(sheet.read, filename, data, member, None if ranges is None else list(ranges))


def _sheet[T](read: Callable[..., T], filename: str, data: bytes, member: str | None, *args: Any) -> T:
    filename, data = member_of(filename, data, member)
    # A project's CSV files are the data its code reads, not spreadsheets
    if member is not None and not sheet.is_workbook(filename):
        raise AnalysisError(f"{filename} isn't an Excel workbook (.xlsx or .xlsm), which is what can be read as a spreadsheet")
    if not sheet.is_sheet(filename):
        raise AnalysisError(f"{filename} isn't an Excel workbook (.xlsx or .xlsm) or a CSV file (.csv), which is what can be read as a spreadsheet")
    try:
        return read(filename, data, *args)
    except xlsx.WorkbookError as err:
        raise AnalysisError(str(err)) from None


def to_json(analysis: dict[str, Any]) -> str:
    """The analysis as the command prints it: the same analysis gives the same bytes."""
    return json.dumps(analysis, indent=2, ensure_ascii=False, allow_nan=False) + "\n"
