"""What the project reader takes from a notebook's or a module's code, without running it: its
title, the modules it imports, the files its %run magics run, its text literals, and whether
it runs something, as an entry point does."""

from __future__ import annotations

import ast
import posixpath
from typing import Any

from bridge_core.analysis import magics, module, notebook
from bridge_core.analysis.projectfiles import title_of

# The longest text literal read as a path, in characters
MAX_PATH = 260


def read_notebook(entry: dict[str, Any], name: str, data: bytes) -> None:
    """Reads a notebook's title, imports, the files its %run magics run and its text literals into its entry."""
    entry["entry"] = not entry["test"]
    try:
        cells = notebook.read(name, data)[1]
    except notebook.NotebookError as err:
        entry["issue"] = str(err)
        return
    code = Code()
    for cell in cells:
        if cell.kind == "markdown" and entry["title"] is None:
            entry["title"] = title_of(next(iter(notebook.headings(cell.source)), None))
        if cell.kind != "code":
            continue
        blanked = magics.blank(cell.source)
        code.runs += runs_of(entry["path"], blanked.magics)
        if blanked.unsupported is None:
            code.read(blanked.code)
    if code.unparsed:
        entry["issue"] = f"{code.unparsed} of its cells don't parse as Python, so what they import isn't known"
    code.into(entry)


def runs_of(path: str, found: list[dict[str, Any]]) -> list[str]:
    """The files a cell's %run magics run, by their path in the project, from the notebook's folder."""
    files = []
    for magic in found:
        if magic["kind"] == "line-magic" and magic["name"] == "run":
            words = [w for w in magic["text"].split()[1:] if not w.startswith("-")]
            if words:
                files.append(posixpath.normpath(posixpath.join(posixpath.dirname(path), words[0].strip("'\""))))
    return files


def read_module(entry: dict[str, Any], name: str, data: bytes) -> None:
    """Reads a module's title, imports, text literals and whether it runs as a script into its entry."""
    try:
        text = module.read(name, data)[1]
    except module.ModuleError as err:
        entry["issue"] = str(err)
        return
    code = Code()
    tree = code.read(text)
    if tree is None:
        entry["issue"] = "It doesn't parse as Python, so what it imports isn't known"
        return
    entry["title"] = title_of((ast.get_docstring(tree) or "").strip().split("\n")[0] or None)
    entry["entry"] = not entry["test"] and (posixpath.basename(entry["path"]) == "__main__.py" or any(map(runs, tree.body)))
    code.into(entry)


def runs(statement: ast.stmt) -> bool:
    """Whether a top-level statement runs something when the module runs, as a script's do: its
    main block, a call, or a loop or a with block."""
    if module.is_main(statement):
        return True
    if isinstance(statement, ast.Expr):
        return isinstance(statement.value, (ast.Call, ast.Await))
    return isinstance(statement, (ast.For, ast.AsyncFor, ast.While, ast.With, ast.AsyncWith))


class Code:
    """What a file's code imports, as (module, names, level), the files it runs, its text literals,
    and how many of its parts didn't parse."""

    def __init__(self) -> None:
        self.imports: list[tuple[str, list[str], int]] = []
        self.runs: list[str] = []
        self.literals: set[str] = set()
        self.unparsed = 0

    def read(self, source: str) -> ast.Module | None:
        """Reads one part of the code, and gives its syntax tree, or None when it doesn't parse."""
        # Imported here, since the package imports the project reader, and so this module, first
        from bridge_core.analysis import parse

        tree = parse(source)
        if tree is None:
            self.unparsed += 1
            return None
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                self.imports += [(alias.name, [], 0) for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                self.imports.append((node.module or "", [alias.name for alias in node.names if alias.name != "*"], node.level))
            elif isinstance(node, ast.Constant) and isinstance(node.value, str) and 0 < len(node.value) <= MAX_PATH:
                self.literals.add(node.value)
        return tree

    def into(self, entry: dict[str, Any]) -> None:
        """Puts what was read into the file's entry, for the project reader to resolve once every file is read."""
        entry["_imports"], entry["_runs"], entry["_literals"] = self.imports, self.runs, self.literals
