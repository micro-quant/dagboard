"""The calls that read code without importing or running any of it, so the worker loads no package
for them. code() answers the analyser's methods with bridge_core.analysis: AnalyzeCode and ReadCode
read a notebook, a module or a file of a project's zip, AnalyzeProject a project's zip, and
AnalyzeSheet, ReadSheet and SheetTables an Excel workbook, or one of a project's zip, and
SplitModule and JoinModule split one module into bricks and a dagboard's plan and write it back. scan()
answers ScanCode with bridge_core.scan's static checks of code from outside the workspace."""

from collections.abc import Iterable
from typing import Any

from pyodide_host.protocol import (
    ANALYZE_CODE,
    ANALYZE_PROJECT,
    ANALYZE_SHEET,
    CODE_METHODS,
    INTERNAL,
    INVALID_ARGUMENT,
    JOIN_MODULE,
    OK,
    READ_CODE,
    READ_SHEET,
    SHEET_TABLES,
    SPLIT_MODULE,
    UNIMPLEMENTED,
    Answer,
    bytes_of,
    compact_json,
    named,
)


def code(method: str, name: str, data: Any, steps: Iterable[Any] | None = None, member: Any = None, ranges: Iterable[Any] | None = None) -> Answer:
    """Answers the analyser's methods: (OK, the result as compact JSON text), or (code, message):
    INVALID_ARGUMENT for a file the analyser refuses, saying why, and INTERNAL as answer() fails.
    AnalyzeCode gives the file's analysis, and ReadCode the source of its steps, by their ids, or
    of every step when `steps` is None. AnalyzeProject gives a project's overview, from its zip.
    AnalyzeSheet gives a workbook's analysis, ReadSheet the cells of its `ranges`, or of every sheet
    when they're None, and SheetTables its tables' data files. All but AnalyzeProject and the module
    methods read the file at `member` in a project's zip when it's given. SplitModule gives a
    module's bricks and plan, and JoinModule {module}, the module of the plan that `data` holds."""
    if method not in CODE_METHODS:
        return UNIMPLEMENTED, f"{method} is not served"
    # Imported on the first call, so a worker that only runs bricks doesn't start slower
    from bridge_core import analysis

    member = None if member is None else str(member)
    try:
        if method == ANALYZE_CODE:
            result = analysis.analyze(name, bytes_of(data), member)
        elif method == READ_CODE:
            result = analysis.read_code(name, bytes_of(data), None if steps is None else [str(s) for s in steps], member)
        elif method == ANALYZE_PROJECT:
            result = analysis.analyze_project(name, bytes_of(data))
        elif method == ANALYZE_SHEET:
            result = analysis.analyze_sheet(name, bytes_of(data), member)
        elif method == READ_SHEET:
            result = analysis.read_sheet(name, bytes_of(data), None if ranges is None else [str(r) for r in ranges], member)
        elif method == SHEET_TABLES:
            result = analysis.sheet_tables(name, bytes_of(data), member)
        elif method == SPLIT_MODULE:
            result = analysis.split_module(name, bytes_of(data))
        elif method == JOIN_MODULE:
            result = {"module": analysis.join_module(bytes_of(data))}
        else:
            return UNIMPLEMENTED, f"{method} is not served"
        return OK, compact_json(result)
    except analysis.AnalysisError as err:
        return INVALID_ARGUMENT, str(err)
    except Exception as err:
        return INTERNAL, str(err)
    except BaseException as err:
        return INTERNAL, named(err)


def scan(paths: Iterable[Any], texts: Iterable[Any], modules: Iterable[Any]) -> Answer:
    """Answers ScanCode: (OK, the static findings in the files, by their paths and texts, as compact
    JSON text valid against code-scan.json), or (code, message) as answer() fails. `modules` are the
    top-level modules the files may import besides the standard library and their own: the
    runtime's lock's, and those the call adds."""
    # Imported on the first call, as the analyser is
    from bridge_core import scan as scanning

    try:
        files = {str(path): str(text) for path, text in zip(paths, texts)}
        result = scanning.scan(files, [str(name) for name in modules])
        return OK, compact_json(result)
    except Exception as err:
        return INTERNAL, str(err)
    except BaseException as err:
        return INTERNAL, named(err)
