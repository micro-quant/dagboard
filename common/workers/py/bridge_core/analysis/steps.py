"""A notebook's or a module's analysis: its steps, each read into the program (python.py), and the
result that analyze gives."""

from __future__ import annotations

import ast
from typing import Any

from bridge_core.analysis import magics, module, notebook, python
from bridge_core.analysis.nesting import TOO_DEEP, nesting_too_deep, parse, too_deep

SCHEMA_VERSION = 1


def analyze_notebook(filename: str, data: bytes) -> dict[str, Any]:
    """A notebook's analysis, from its name and bytes. Raises NotebookError for a file that isn't a
    notebook that can be read."""
    source, cells = notebook.read(filename, data)
    program = python.Program()
    steps, saved = [], []
    highest = None
    for index, cell in enumerate(cells):
        step = python.Step(cell.id, index, cell.tags)
        program.steps.append(step)
        parsed = False
        if cell.kind == "code":
            parsed = read_step(program, step, cell.source, shows_table=cell.shows_table)
            if cell.execution_count is not None:
                if highest is not None and cell.execution_count < highest:
                    program.issue(
                        "execution-order",
                        f"This cell ran as In [{cell.execution_count}], after a cell above it ran as In [{highest}]",
                        step.id,
                    )
                highest = max(highest or 0, cell.execution_count)
        steps.append(entry(step, cell.kind, filename, 1, notebook.line_count(cell.source), parsed, cell.execution_count, cell.heading))
        if cell.outputs:
            saved.append({"step": cell.id, "outputs": cell.outputs})
    return result(program, source, steps, saved)


def analyze_module(filename: str, data: bytes) -> dict[str, Any]:
    """A Python module's analysis, from its name and bytes. Raises ModuleError for a file that isn't
    Python source that can be read."""
    source, text = module.read(filename, data)
    parts = module_parts(text)[1]
    program = python.Program()
    steps = []
    for index, part in enumerate(parts):
        step = python.Step(part.id, index, part.tags)
        program.steps.append(step)
        parsed = part.kind == "code" and read_step(program, step, part.code, part.first, ipython=part.cell)
        steps.append(entry(step, part.kind, filename, part.start, part.end, parsed, None, part.heading))
    return result(program, source, steps, [])


def module_parts(text: str) -> tuple[list[str], list[module.Part]]:
    """A module's lines and steps: its # %% cells, its top-level code, or, when it doesn't parse, the
    whole module, whose issue says where."""
    lines = text.split("\n")
    parts = module.cells(lines)
    if parts is None:
        tree = parse(text)
        parts = module.top_level(tree, lines) if tree else [module.whole(lines)]
    return lines, parts


def entry(
    step: python.Step,
    kind: str,
    filename: str,
    start: int,
    end: int,
    parsed: bool,
    count: int | None,
    heading: str | None,
) -> dict[str, Any]:
    """A step's entry in the result, whose names are filled in once every step is read."""
    return {
        "id": step.id,
        "kind": kind,
        "file": filename,
        "lines": {"start": start, "end": end},
        "parsed": parsed,
        "executionCount": count,
        "heading": heading,
        "tags": step.tags,
        "defines": [],
        "uses": [],
        "mutates": [],
        "magics": sorted(step.magics, key=lambda m: m["line"]),
    }


def result(
    program: python.Program,
    source: dict[str, Any],
    steps: list[dict[str, Any]],
    saved: list[dict[str, Any]],
) -> dict[str, Any]:
    """The analysis, once every step is read: the steps' entries, with the names each defines, uses
    and changes filled in, the flow, parameters, outputs, imports, saved outputs and issues."""
    flow, parameters, outputs, imports, issues = program.finish()
    for found, step in zip(steps, program.steps):
        found["defines"] = list(step.defines)
        found["uses"] = list(step.uses)
        found["mutates"] = list(step.mutates)
    return {
        "schemaVersion": SCHEMA_VERSION,
        "language": "python",
        "source": source,
        "steps": steps,
        "flow": flow,
        "parameters": parameters,
        "outputs": outputs,
        "imports": imports,
        "savedOutputs": saved,
        "issues": issues,
    }


def read_step(
    program: python.Program,
    step: python.Step,
    source: str,
    first: int = 1,
    ipython: bool = True,
    shows_table: bool = False,
) -> bool:
    """Reads a code step's source into it, and says whether it parsed. The source starts on line
    `first` of its file, so its lines are the file's. `ipython` says it runs as a notebook cell
    does: IPython's syntax is blanked, a one-line cell that names a line magic runs as that magic,
    and its last expression's value is shown."""
    named = magics.automagic(source, program.bound | python.BUILTINS) if ipython else source
    blanked = magics.blank(named) if ipython else magics.Cell(source, [], [], None)
    if named != source:
        # The magic's text as written, without the % it runs as
        for found in blanked.magics:
            found["text"] = found["text"].removeprefix("%")
    offset = first - 1
    read_magics(program, step, blanked, offset)
    if blanked.unsupported is not None:
        program.issue(
            "unsupported-cell-magic",
            f"The cell runs under %%{blanked.unsupported}, so it isn't read as Python",
            step.id,
            blanked.magics[-1]["line"],
        )
        return False
    return parse_and_add(program, step, blanked, offset, first, ipython, shows_table)


def read_magics(program: python.Program, step: python.Step, blanked: magics.Cell, offset: int) -> None:
    """Adds what blanking a step's IPython syntax found, at its lines in the file: its magics to the
    step, the packages they install to the program, and an issue for each %run, which makes the
    step opaque."""
    for found in blanked.magics:
        found["line"] += offset
    step.magics += blanked.magics
    for package in blanked.packages:
        program.packages.append({**package, "line": package["line"] + offset, "step": step.id, "_index": step.index, "_seq": program.next()})
    for found in blanked.magics:
        if found["kind"] == "line-magic" and found["name"] == "run":
            program.issue("unresolved-run", f"{found['text']} runs another file, which the analysis doesn't read", step.id, found["line"])
            step.opaque = True


def parse_and_add(
    program: python.Program,
    step: python.Step,
    blanked: magics.Cell,
    offset: int,
    first: int,
    ipython: bool,
    shows_table: bool,
) -> bool:
    """Parses a step's code, with its IPython syntax blanked, and adds it to the program, and says
    whether it did. Code that doesn't parse, or nests too deep to read safely, gives a parse-error
    issue instead."""
    code = blanked.code
    deep: tuple[int | None, int | None] | None
    line: int | None
    column: int | None
    deep = nesting_too_deep(code)
    if not deep:
        try:
            tree = ast.parse(code)
        except SyntaxError as err:
            program.issue("parse-error", f"{type(err).__name__}: {err.msg}", step.id, err.lineno and err.lineno + offset, err.offset)
            return False
        except UnicodeEncodeError as err:
            # A notebook's JSON can hold a lone surrogate, which isn't text
            line, column = code.count("\n", 0, err.start) + 1, err.start - code.rfind("\n", 0, err.start)
            program.issue("parse-error", "The code holds a lone surrogate, which isn't text Python can read", step.id, line + offset, column)
            return False
        except ValueError as err:
            program.issue("parse-error", str(err), step.id)
            return False
        except (RecursionError, MemoryError):
            deep = None, None
        else:
            deep = too_deep(tree, code)
    if deep:
        line, column = deep
        program.issue("parse-error", TOO_DEEP, step.id, line and line + offset, column)
        return False
    hidden = any(m["kind"] == "cell-magic" and m["name"] in ("timeit", "capture") for m in blanked.magics)
    program.add(step, tree, code, shows_table, displays=ipython and not hidden, first=first)
    return True
