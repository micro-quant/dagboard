"""read_code: the source of a file's steps, by the ids its analysis gives them, or of any text file
whole."""

from __future__ import annotations

import codecs
from collections.abc import Iterable
from typing import Any

from bridge_core.analysis import module, notebook
from bridge_core.analysis.files import AnalysisError, member_of
from bridge_core.analysis.steps import module_parts

# The most source read_code gives at once, in UTF-8 bytes
MAX_SOURCE = 100 * 1024
# The step read_code gives for a file it reads whole
FILE_STEP = "file"


def read_code(filename: str, data: bytes, steps: Iterable[str] | None = None, member: str | None = None) -> dict[str, Any]:
    """The source of a file's steps, by the ids its analysis gives them, or of every step when
    `steps` is None, without their outputs: {file, steps: [{id, kind, lines, source, truncated}],
    omitted}. A notebook in another nbformat or for another kernel is read by its cells, and any
    other text whole, as the step FILE_STEP. At most MAX_SOURCE of source is given, in the file's
    order: the step that passes it is cut at a line end, with `truncated` and the lines given, and
    the steps after it are named in `omitted`. `member` reads the file at that path in a project's
    zip, as analyze does. Raises AnalysisError for a file that isn't text, that is over 20 MB, or
    that has no step of a name asked for."""
    filename, data = member_of(filename, data, member)
    if len(data) > notebook.MAX_SIZE:
        raise AnalysisError(f"{filename} is {len(data) / 2**20:.1f} MB, over the {notebook.MAX_SIZE // 2**20} MB a file can be")
    found = file_steps(filename, data)
    if steps is not None:
        asked = list(dict.fromkeys(steps))
        known = {id for id, *_ in found}
        missing = [id for id in asked if id not in known]
        if missing:
            raise AnalysisError(f"{filename} has no step {', '.join(map(str, missing))}")
        found = [f for f in found if f[0] in asked]
    given, omitted, room = [], [], MAX_SOURCE
    for id, kind, start, end, source in found:
        encoded = source.encode("utf-8", "surrogatepass")
        if len(encoded) <= room:
            given.append(code_step(id, kind, start, end, source, False))
            room -= len(encoded)
            continue
        # The first step that doesn't fit is cut after its last whole line that does
        cut = encoded[:room].rfind(b"\n") if room else -1
        if cut >= 0:
            kept = encoded[:cut].decode("utf-8", "surrogatepass")
            given.append(code_step(id, kind, start, start + kept.count("\n"), kept, True))
        else:
            omitted.append(id)
        room = 0
    return {"file": filename, "steps": given, "omitted": omitted}


def file_steps(filename: str, data: bytes) -> list[tuple[str, str, int, int, str]]:
    """Every step of a file, as (id, kind, first line, last line, source)."""
    name = filename.lower()
    if name.endswith(".ipynb"):
        try:
            cells = notebook.sources(notebook.load(filename, data))
        except notebook.NotebookError:
            pass
        else:
            return [(id, kind, 1, notebook.line_count(source), source) for id, kind, source in cells]
    elif name.endswith(".py"):
        try:
            text = module.read(filename, data)[1]
        except module.ModuleError:
            pass
        else:
            lines, parts = module_parts(text)
            return [(p.id, p.kind, p.start, p.end, "\n".join(lines[p.start - 1 : p.end])) for p in parts]
    text = decode(filename, data).replace("\r\n", "\n").replace("\r", "\n")
    return [(FILE_STEP, "code" if name.endswith(".py") else "raw", 1, notebook.line_count(text), text)]


def decode(filename: str, data: bytes) -> str:
    """A text file's text: in the Unicode encoding its byte order mark names, else UTF-8, else
    Windows' Western encoding, else Latin-1, which reads any bytes. Raises AnalysisError for a file
    with a NUL byte outside UTF-16 or UTF-32, as text files have none."""
    for bom, encoding in ((codecs.BOM_UTF32_LE, "utf-32"), (codecs.BOM_UTF32_BE, "utf-32"), (codecs.BOM_UTF8, "utf-8-sig"),
                          (codecs.BOM_UTF16_LE, "utf-16"), (codecs.BOM_UTF16_BE, "utf-16")):
        if data.startswith(bom):
            try:
                return data.decode(encoding)
            except UnicodeDecodeError:
                break
    if b"\0" in data:
        raise AnalysisError(f"{filename} isn't text, so it has no code to read")
    for encoding in ("utf-8", "cp1252"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            pass
    return data.decode("latin-1")


def code_step(id: str, kind: str, start: int, end: int, source: str, truncated: bool) -> dict[str, Any]:
    """A step's entry in read_code's result: its id, kind, first and last lines and source, with
    `truncated` saying whether the source was cut."""
    return {"id": id, "kind": kind, "lines": {"start": start, "end": end}, "source": source, "truncated": truncated}
