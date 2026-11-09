"""Reads a Python module's source, with no import: its text, and the parts that are its steps.

- **Cells.** A module with `# %%` cells, as VS Code and Jupytext mark them, has those cells for steps,
  each read as a notebook's: `# %% [markdown]` and `# %% [raw]` mark other kinds, the rest of the
  marker's line is the cell's title, and Jupytext's `tags=[...]` gives its tags. Code before the
  first marker is a cell too, unless it's only comments.
- **Top level.** Any other module has its top-level functions and classes for steps, each the runs of
  statements between them, and its `if __name__ == "__main__":` block.
"""

from __future__ import annotations

import ast
import hashlib
import io
import json
import re
import tokenize
from typing import Any

from bridge_core.analysis import notebook

# A cell marker at the start of a line, and the rest of it: the cell's title, type and metadata
MARKER = re.compile(r"^#\s?%%(?!%)(.*)$")
CELL_TYPES = {"markdown": "markdown", "md": "markdown", "raw": "raw"}
CELL_TYPE = re.compile(r"\[(markdown|md|raw)\](?=\s|$)")
METADATA = re.compile(r"([A-Za-z_][\w.-]*)=")
WORD = re.compile(r"\S+")
SPACE = re.compile(r"\s*")


class ModuleError(ValueError):
    """The file can't be read as a Python module. The message says why."""


class Part:
    """A step of a module: its id and kind, its first and last lines in the file, and its code, which
    starts on line `first` of the file. `cell` says it's a # %% cell, which runs as a notebook's does."""

    def __init__(
        self,
        id: str,
        kind: str,
        start: int,
        end: int,
        first: int,
        code: str,
        cell: bool,
        heading: str | None = None,
        tags: list[str] | None = None,
    ):
        self.id = id
        self.kind = kind
        self.start = start
        self.end = end
        self.first = first
        self.code = code
        self.cell = cell
        self.heading = heading
        self.tags = tags or []


def read(filename: str, data: bytes) -> tuple[dict[str, Any], str]:
    """The module's source description and its text, with every line break a newline. Raises
    ModuleError for a file that isn't text in the encoding it declares, UTF-8 by default, or that
    is over notebook.MAX_SIZE."""
    if len(data) > notebook.MAX_SIZE:
        raise ModuleError(f"{filename} is {len(data) / 2**20:.1f} MB, over the {notebook.MAX_SIZE // 2**20} MB a module can be")
    try:
        encoding, _ = tokenize.detect_encoding(io.BytesIO(data).readline)
        text = data.decode(encoding)
    except (SyntaxError, UnicodeDecodeError, LookupError):
        raise ModuleError(f"{filename} isn't Python source: it isn't text in UTF-8 or the encoding it declares") from None
    source = {
        "kind": "module",
        "name": filename,
        "size": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "nbformat": None,
        "kernel": None,
    }
    return source, text.replace("\r\n", "\n").replace("\r", "\n")


def cells(lines: list[str]) -> list[Part] | None:
    """The module's # %% cells as parts, or None when it has none."""
    markers = [i for i, line in enumerate(lines) if MARKER.match(line)]
    if not markers:
        return None
    heading: str | None
    parts, heading = [], None
    preamble = lines[: markers[0]]
    if any(line.strip() and not line.lstrip().startswith("#") for line in preamble):
        end = last_line(lines, 0, markers[0])
        parts.append(Part("cell-1", "code", 1, end, 1, "\n".join(lines[:end]), True))
    for n, i in enumerate(markers):
        stop = markers[n + 1] if n + 1 < len(markers) else len(lines)
        kind, title, tags = marker(MARKER.match(lines[i]).group(1))
        end = max(last_line(lines, i + 1, stop), i + 1)
        body = lines[i + 1 : end]
        if kind == "markdown":
            heading = (notebook.headings(uncomment(body)) or [heading])[-1]
        part = Part(f"cell-{len(parts) + 1}", kind, i + 1, end, i + 2, "\n".join(body), True, title or heading, tags)
        parts.append(part)
    return parts


def last_line(lines: list[str], start: int, stop: int) -> int:
    """The last line from 1 of lines[start:stop] that isn't blank, or start when they all are."""
    for i in range(stop - 1, start - 1, -1):
        if lines[i].strip():
            return i + 1
    return start


def marker(rest: str) -> tuple[str, str | None, list[str]]:
    """A cell marker's kind, title and tags, from the text after its %%: `# %% Title [markdown] tags=["a"]`."""
    kind, words, tags = "code", [], []
    decoder = json.JSONDecoder()
    i = 0
    while True:
        i = SPACE.match(rest, i).end()
        if i >= len(rest):
            break
        found = CELL_TYPE.match(rest, i)
        if found:
            kind, i = CELL_TYPES[found.group(1)], found.end()
            continue
        found = METADATA.match(rest, i)
        if found:
            try:
                value, end = decoder.raw_decode(rest, found.end())
            except ValueError:
                pass
            else:
                if found.group(1) == "tags" and isinstance(value, list):
                    tags = [t for t in value if isinstance(t, str)]
                i = end
                continue
        found = WORD.match(rest, i)
        words.append(found.group())
        i = found.end()
    return kind, " ".join(words) or None, tags


def uncomment(lines: list[str]) -> str:
    """A Markdown cell's text, which Jupytext writes as comments."""
    return "\n".join(line[2:] if line.startswith("# ") else line[1:] if line.startswith("#") else line for line in lines)


def top_level(tree: ast.Module, lines: list[str]) -> list[Part]:
    """A parsed module's steps as parts: its top-level functions and classes, each run of statements
    between them, and its main block."""
    run: list[tuple[int, int | None]]
    counts: dict[str, int]
    parts, run, counts = [], [], {}

    def add(id: str, start: int, end: int) -> None:
        counts[id] = counts.get(id, 0) + 1
        if counts[id] > 1:
            id = f"{id}-{counts[id]}"
        parts.append(Part(id, "code", start, end, start, "\n".join(lines[start - 1 : end]), False))

    def flush() -> None:
        if run:
            start, end = run[0][0], run[-1][1]
            add(f"lines-{start}-{end}", start, end)
            run.clear()

    for statement in tree.body:
        start = min([statement.lineno, *(d.lineno for d in getattr(statement, "decorator_list", []))])
        if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)):
            id = f"function-{statement.name}"
        elif isinstance(statement, ast.ClassDef):
            id = f"class-{statement.name}"
        elif is_main(statement):
            id = "main"
        else:
            run.append((start, statement.end_lineno))
            continue
        flush()
        add(id, start, statement.end_lineno)
    flush()
    return parts


def whole(lines: list[str]) -> Part:
    """The whole module as one step, when it doesn't parse."""
    end = last_line(lines, 0, len(lines))
    return Part("module", "code", 1, max(end, 1), 1, "\n".join(lines), False)


def is_main(statement: ast.stmt) -> bool:
    """Whether a statement is `if __name__ == "__main__":`."""
    if not isinstance(statement, ast.If):
        return False
    test = statement.test
    if not (isinstance(test, ast.Compare) and len(test.ops) == 1 and isinstance(test.ops[0], ast.Eq)):
        return False
    sides = [test.left, test.comparators[0]]
    return any(isinstance(s, ast.Name) and s.id == "__name__" for s in sides) and any(
        isinstance(s, ast.Constant) and s.value == "__main__" for s in sides
    )
