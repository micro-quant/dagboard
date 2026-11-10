"""Reads a Jupyter notebook's JSON as nbformat 4 writes it, with no nbformat package: its kernel,
its cells, the Markdown headings above them, and their saved outputs, without image or HTML bytes."""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import re
from typing import Any

MAX_SIZE = 20 * 1024 * 1024
# The most of each saved text the result keeps, in UTF-8 bytes
MAX_TEXT = 2048
# The deepest JSON read. The json module recurses for each level, and Pyodide's stack overflows,
# which stops the runtime, long before CPython's recursion limit does.
MAX_NESTING = 200
# A JSON string, or a bracket outside one. A string that never closes runs to the end of the text,
# so the search never restarts inside it: restarting at each escaped quote of an unclosed tail,
# as a truncated file has, would scan to the end each time, in time quadratic in the file's size.
JSON_TOKENS = re.compile(r'"[^"\\]*(?:\\.[^"\\]*)*(?:"|\\?\Z)|[\[\]{}]', re.DOTALL)

ATX_HEADING = re.compile(r"^ {0,3}#{1,6}(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$")
SETEXT_UNDERLINE = re.compile(r"^ {0,3}(?:=+|-+)[ \t]*$")
FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})")


class NotebookError(ValueError):
    """The file can't be analysed as a notebook. The message says why."""


class Cell:
    """A notebook's cell: its id, kind, source, execution count, tags and saved outputs, and the
    Markdown heading above it."""

    def __init__(
        self,
        id: str,
        kind: str,
        source: str,
        execution_count: int | None,
        tags: list[str],
        outputs: list[dict[str, Any]],
    ):
        self.id = id
        self.kind = kind
        self.source = source
        self.execution_count = execution_count
        self.tags = tags
        self.outputs = outputs
        self.heading: str | None = None
        # Whether its saved result, its last expression's, is an HTML table, as a data frame's is
        self.shows_table = False


def read(filename: str, data: bytes) -> tuple[dict[str, Any], list[Cell]]:
    """The notebook's source description and its cells. Raises NotebookError for a file that isn't
    an nbformat 4 notebook with a Python kernel, or that is over MAX_SIZE."""
    notebook = load(filename, data)
    if not isinstance(notebook.get("cells", []), list):
        raise NotebookError(f"{filename} isn't a notebook: it has no list of cells")
    major, minor = notebook.get("nbformat"), notebook.get("nbformat_minor", 0)
    if major != 4 or not isinstance(minor, int):
        version = major if isinstance(major, int) else "unknown"
        raise NotebookError(
            f"{filename} is in nbformat {version}, and only nbformat 4 notebooks can be read: "
            "saving it from Jupyter writes nbformat 4"
        )
    metadata = notebook.get("metadata") if isinstance(notebook.get("metadata"), dict) else {}
    kernel = read_kernel(metadata)
    if kernel and kernel["language"] and kernel["language"].lower() != "python":
        raise NotebookError(
            f"{filename} runs on the {kernel['displayName'] or kernel['name'] or kernel['language']} kernel, "
            f"in {kernel['language']}, and only Python notebooks can be read"
        )

    ids: set[str]
    cells, ids = [], set()
    heading: str | None = None
    for n, raw in enumerate(notebook.get("cells", []), start=1):
        if not isinstance(raw, dict):
            raise NotebookError(f"{filename} isn't a notebook: its cell {n} isn't an object")
        kind = raw.get("cell_type")
        kind = kind if kind in ("code", "markdown", "raw") else "raw"
        id = cell_id(raw, n, ids)
        count = raw.get("execution_count") if kind == "code" else None
        meta = raw.get("metadata") if isinstance(raw.get("metadata"), dict) else {}
        tags = [t for t in meta.get("tags", []) if isinstance(t, str)] if isinstance(meta.get("tags"), list) else []
        outputs = read_outputs(raw.get("outputs")) if kind == "code" else []
        cell = Cell(id, kind, text(raw.get("source")), count if isinstance(count, int) else None, tags, outputs)
        cell.shows_table = kind == "code" and any(
            isinstance(o, dict) and o.get("output_type") == "execute_result" and isinstance(o.get("data"), dict)
            and "<table" in text(o["data"].get("text/html"))
            for o in (raw.get("outputs") if isinstance(raw.get("outputs"), list) else [])
        )
        if kind == "markdown":
            heading = (headings(cell.source) or [heading])[-1]
        cell.heading = heading
        cells.append(cell)

    source = {
        "kind": "notebook",
        "name": filename,
        "size": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "nbformat": f"{major}.{minor}",
        "kernel": kernel,
    }
    return source, cells


def load(filename: str, data: bytes) -> dict[str, Any]:
    """The notebook's JSON, a dict, in any nbformat. Raises NotebookError for a file that isn't a
    JSON object, or that is over MAX_SIZE."""
    if len(data) > MAX_SIZE:
        raise NotebookError(f"{filename} is {len(data) / 2**20:.1f} MB, over the {MAX_SIZE // 2**20} MB a notebook can be")
    try:
        content = data.decode(json.detect_encoding(data), "surrogatepass")
    except UnicodeDecodeError:
        raise NotebookError(f"{filename} isn't a notebook: it isn't JSON") from None
    if nests_too_deep(content):
        raise NotebookError(f"{filename} isn't a notebook: its JSON nests more than {MAX_NESTING} levels deep")
    try:
        notebook = json.loads(content)
    except (ValueError, RecursionError):
        raise NotebookError(f"{filename} isn't a notebook: it isn't JSON") from None
    if not isinstance(notebook, dict):
        raise NotebookError(f"{filename} isn't a notebook: it has no list of cells")
    return notebook


def cell_id(raw: dict[str, Any], n: int, ids: set[str]) -> str:
    """The n-th cell's id, from 1: its own, or cell-<n> when it has none or an earlier cell has it.
    `ids` holds the ids given so far."""
    id = raw.get("id")
    if not isinstance(id, str) or not id or id in ids:
        id = f"cell-{n}"
    ids.add(id)
    return id


def sources(notebook: dict[str, Any]) -> list[tuple[str, str, str]]:
    """Every cell's id, kind and source, in any nbformat and for any kernel, with the analysis's ids.
    nbformat 3 keeps its cells in worksheets, a code cell's source in `input`, and its headings in
    cells of their own, which are Markdown here."""
    major = notebook.get("nbformat")
    if isinstance(major, int) and major < 4:
        sheets = notebook.get("worksheets") if isinstance(notebook.get("worksheets"), list) else []
        cells = [c for w in sheets if isinstance(w, dict) and isinstance(w.get("cells"), list) for c in w["cells"]]
    else:
        cells = notebook.get("cells") if isinstance(notebook.get("cells"), list) else []
    ids: set[str]
    found, ids = [], set()
    for n, raw in enumerate(cells, start=1):
        if not isinstance(raw, dict):
            continue
        kind = raw.get("cell_type")
        source = text(raw.get("input" if kind == "code" and "source" not in raw else "source"))
        if kind == "heading":
            level = raw.get("level") if isinstance(raw.get("level"), int) else 1
            kind, source = "markdown", "#" * min(max(level, 1), 6) + " " + source
        found.append((cell_id(raw, n, ids), kind if kind in ("code", "markdown", "raw") else "raw", source))
    return found


def line_count(source: str) -> int:
    """How many lines a cell's source has, not counting the empty one after a final newline."""
    lines = source.split("\n")
    return len(lines) - 1 if len(lines) > 1 and lines[-1] == "" else len(lines)


def nests_too_deep(content: str) -> bool:
    """Whether JSON nests arrays and objects more than MAX_NESTING deep, found without parsing it."""
    depth = 0
    for match in JSON_TOKENS.finditer(content):
        char = content[match.start()]
        if char in "[{":
            depth += 1
            if depth > MAX_NESTING:
                return True
        elif char in "]}":
            depth -= 1
    return False


def read_kernel(metadata: dict[str, Any]) -> dict[str, str | None] | None:
    """The kernel the notebook's metadata names, from its kernelspec and language_info: its name,
    display name, language and language version, each None when not given, or None when it has neither."""
    spec = metadata.get("kernelspec") if isinstance(metadata.get("kernelspec"), dict) else {}
    info = metadata.get("language_info") if isinstance(metadata.get("language_info"), dict) else {}
    if not spec and not info:
        return None

    def string(value: Any) -> str | None:
        return value if isinstance(value, str) and value else None

    return {
        "name": string(spec.get("name")),
        "displayName": string(spec.get("display_name")),
        "language": string(spec.get("language")) or string(info.get("name")),
        "languageVersion": string(info.get("version")),
    }


def text(source: Any) -> str:
    """A source or text field, which nbformat stores as a string or a list of lines."""
    if isinstance(source, str):
        return source
    if isinstance(source, list):
        return "".join(s for s in source if isinstance(s, str))
    return ""


def headings(markdown: str) -> list[str]:
    """The headings in a Markdown cell, in order: ATX (`# Title`) and setext (a line underlined with
    = or -), outside fenced code."""
    found, fence, previous = [], None, ""
    for line in markdown.split("\n"):
        opened = FENCE.match(line)
        if fence:
            if opened and opened.group(1)[0] == fence[0] and len(opened.group(1)) >= len(fence):
                fence = None
            previous = ""
            continue
        if opened:
            fence = opened.group(1)
            previous = ""
            continue
        atx = ATX_HEADING.match(line)
        if atx:
            if atx.group(1):
                found.append(atx.group(1).strip())
            previous = ""
        elif SETEXT_UNDERLINE.match(line) and previous.strip():
            found.append(previous.strip())
            previous = ""
        else:
            previous = line
    return found


def read_outputs(outputs: Any) -> list[dict[str, Any]]:
    """A code cell's saved outputs: stream text, text/plain, an error's name and value, and the type,
    size and SHA-256 of each other MIME type's data, with at most MAX_TEXT of each text."""
    result = []
    for output in outputs if isinstance(outputs, list) else []:
        if not isinstance(output, dict):
            continue
        kind = output.get("output_type")
        if kind == "stream":
            result.append(saved("stream", output.get("name"), text(output.get("text")), []))
        elif kind in ("execute_result", "display_data"):
            data = output.get("data") if isinstance(output.get("data"), dict) else {}
            plain = text(data["text/plain"]) if "text/plain" in data else None
            others = [describe(mime, data[mime]) for mime in sorted(data) if mime != "text/plain"]
            result.append(saved("result" if kind == "execute_result" else "display", None, plain, others))
        elif kind == "error":
            result.append(saved("error", output.get("ename"), text(output.get("evalue")), []))
    return result


def saved(kind: str, name: Any, value: str | None, data: list[dict[str, Any]]) -> dict[str, Any]:
    """A saved output's entry, its text cut to at most MAX_TEXT, with `truncated` saying whether it was."""
    truncated = False
    if value is not None:
        encoded = value.encode("utf-8", "surrogatepass")
        if len(encoded) > MAX_TEXT:
            value, truncated = encoded[:MAX_TEXT].decode("utf-8", "ignore"), True
    return {"kind": kind, "name": name if isinstance(name, str) else None, "text": value, "truncated": truncated, "data": data}


def describe(mime: str, value: Any) -> dict[str, Any]:
    """A MIME type's data by its size and SHA-256: of the JSON with sorted keys and no spaces for a
    JSON type, of the decoded bytes for a binary type, which nbformat stores in base64, and of the
    UTF-8 text otherwise."""
    if mime == "application/json" or mime.endswith("+json"):
        data = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8", "surrogatepass")
    elif is_binary(mime):
        try:
            data = base64.b64decode(text(value))
        except (binascii.Error, ValueError):
            data = text(value).encode("utf-8", "surrogatepass")
    else:
        data = text(value).encode("utf-8", "surrogatepass")
    return {"mime": mime, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def is_binary(mime: str) -> bool:
    """Whether a MIME type's data is binary, which nbformat stores in base64."""
    return (mime.startswith("image/") and not mime.endswith("+xml")) or mime in ("application/pdf", "application/octet-stream")
