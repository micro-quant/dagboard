"""IPython's own syntax in a notebook cell, blanked in place so that the rest parses as Python with
its line numbers unchanged.

- A cell is cleaned up first, as IPython does before it runs one: the indent that all its lines
  share is removed, and so are the prompts of code pasted from a console, `>>> ` and `... `, or
  IPython's `In [3]: ` and `...: `.
- Line magics (`%matplotlib inline`), shell escapes (`!ls`) and help (`df?`, `?df`) become a blank
  line, or `pass` inside a block, as IPython reads them: at the start of a statement, not inside a
  string or brackets. `%time <statement>` keeps its statement, which IPython runs.
- An assignment from one (`files = !ls`, `x = %who_ls`) keeps its targets, bound to `...`, which is
  no literal, so later uses still find them.
- A cell magic on the cell's first line: `%%time`, `%%timeit` and `%%capture` run the rest of the cell
  as Python, so only that line is blanked (`%%capture out` binds out). Any other makes the cell
  unsupported, since its body isn't Python that runs.
- `%pip install` and `!pip install`, and conda's, list the packages they install.
- A cell of one line that starts with a line magic's name, without the `%`, runs as that magic
  (IPython's automagic, `pip install seaborn` or `cd data`), unless a name the code binds, a
  builtin or a keyword has that name, or the line assigns to it (`ls = 3`): `automagic` adds the `%`.
"""

from __future__ import annotations

import keyword
import re
import shlex
from collections.abc import Container
from typing import Any, NamedTuple

# Cell magics whose cell is Python that runs as written
PYTHON_CELL_MAGICS = {"time", "timeit", "capture"}

# IPython's line magics, and the shell commands it names as aliases, which automagic runs by name
LINE_MAGICS = {
    "alias", "alias_magic", "autoawait", "autocall", "automagic", "bookmark", "cat", "cd", "clear", "code_wrap",
    "colors", "conda", "config", "connect_info", "cp", "debug", "dhist", "dirs", "doctest_mode", "ed", "edit", "env",
    "gui", "hist", "history", "killbgscripts", "ldir", "less", "lf", "lk", "ll", "load", "load_ext", "loadpy",
    "logoff", "logon", "logstart", "logstate", "logstop", "ls", "lsmagic", "lx", "macro", "magic", "mamba", "man",
    "matplotlib", "micromamba", "mkdir", "more", "mv", "notebook", "page", "pastebin", "pdb", "pdef", "pdoc",
    "pfile", "pinfo", "pinfo2", "pip", "popd", "pprint", "precision", "prun", "psearch", "psource", "pushd", "pwd",
    "pycat", "pylab", "qtconsole", "quickref", "recall", "rehashx", "reload_ext", "rep", "rerun", "reset",
    "reset_selective", "rm", "rmdir", "run", "save", "sc", "set_env", "store", "sx", "system", "tb", "time",
    "timeit", "unalias", "unload_ext", "uv", "who", "who_ls", "whos", "xdel", "xmode",
}
# A line's first word, as IPython's automagic reads it, and the rest
FIRST_WORD = re.compile(r"([\w.*]*)\s*(.*)")
ASSIGNED = re.compile(r"^([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*=\s*([%!])")
INSTALLERS = {"pip", "pip3", "conda", "mamba", "micromamba"}
# Options of pip and conda install that take a value, as their own word
VALUE_OPTIONS = {
    "-r", "--requirement", "-c", "--constraint", "-e", "--editable", "-i", "--index-url", "--extra-index-url",
    "-f", "--find-links", "-t", "--target", "--prefix", "--root", "--src", "--platform", "--python-version",
    "--implementation", "--abi", "--upgrade-strategy", "--channel", "-n", "--name", "-p", "--file",
}
SHELL_OPERATORS = {"&&", "||", ";", "|", ">", ">>", "<", "&"}
PACKAGE_NAME = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?(?=$|[\[<>=!~;@ ])")
# The indent at a line's start
INDENT = re.compile(r"[ \t]*")
# Python's console prompts: a first one, and any one, a continuation's too
PYTHON_PROMPT = re.compile(r"^>>>(?: |$)")
PYTHON_PROMPTS = re.compile(r"^(?:>>>|\.\.\.)(?: |$)")
# IPython's prompts, `In [3]: ` and a continuation's `   ...: `, after vi mode's [nav] or [ins]
IPYTHON_PROMPTS = re.compile(r"^(?:(?:\[nav\] |\[ins\] )?In \[\d+\]: |\s*\.{3,}: ?)")


class Cell:
    """A code cell's source with IPython's syntax blanked: `code` parses as Python where the cell
    is Python. `magics` lists what was blanked, `packages` what the installs name, and `unsupported`
    names the cell magic that makes the cell unsupported, or is None."""

    def __init__(
        self,
        code: str,
        magics: list[dict[str, Any]],
        packages: list[dict[str, Any]],
        unsupported: str | None,
    ):
        self.code = code
        self.magics = magics
        self.packages = packages
        self.unsupported = unsupported


class LineSyntax(NamedTuple):
    """IPython's syntax at the start of a statement: its kind, "line-magic", "shell" or "help", what
    follows its % or !, or help's subject, and the assignment the line makes from it, if any."""

    kind: str
    rest: str
    assigned: re.Match[str] | None


def blank(source: str) -> Cell:
    """The Cell for a code cell's source."""
    lines = clean_up(source.split("\n"))
    magics: list[dict[str, Any]] = []
    packages: list[dict[str, Any]] = []
    start, unsupported = blank_cell_magics(lines, magics)
    if unsupported is not None:
        return Cell("", magics, packages, unsupported)
    scanner = Scanner()
    i = start
    while i < len(lines):
        syntax = line_syntax(lines[i], scanner)
        if syntax is None:
            scanner.scan(lines[i])
            i += 1
        else:
            i = blank_line_syntax(lines, i, syntax, scanner, magics, packages)
    return Cell("\n".join(lines), magics, packages, None)


def blank_cell_magics(lines: list[str], magics: list[dict[str, Any]]) -> tuple[int, str | None]:
    """Blanks the cell magics on the cell's first lines, after any blank ones, and adds each to
    magics. Returns the line its Python starts on, and the name of the cell magic that makes the
    cell unsupported, or None when every one runs the rest of the cell as Python."""
    start = 0
    while True:
        while start < len(lines) and not lines[start].strip():
            start += 1
        if start == len(lines) or not lines[start].lstrip().startswith("%%"):
            return start, None
        text = lines[start].strip()
        words = text[2:].split()
        name = words[0] if words else ""
        magics.append(magic(start + 1, "cell-magic", name, text))
        if name not in PYTHON_CELL_MAGICS:
            return start, name
        # %%capture [--no-stderr] [--no-stdout] [--no-display] [name]
        target = words[-1] if name == "capture" and len(words) > 1 and not words[-1].startswith("-") else None
        lines[start] = f"{target} = ..." if target and target.isidentifier() else ""
        start += 1


def line_syntax(line: str, scanner: Scanner) -> LineSyntax | None:
    """The IPython syntax the line starts with, or None for Python, or for a line that doesn't start
    a statement, where IPython doesn't read its own syntax."""
    if not scanner.at_statement_start():
        return None
    stripped = line.lstrip()
    code_part = scanner.code_part(line).rstrip()
    assigned = ASSIGNED.match(stripped)
    if stripped.startswith("%"):
        return LineSyntax("line-magic", stripped.lstrip("%"), assigned)
    if stripped.startswith("!"):
        return LineSyntax("shell", stripped.lstrip("!"), assigned)
    if assigned:
        kind = "line-magic" if assigned.group(2) == "%" else "shell"
        return LineSyntax(kind, stripped[assigned.end() :].lstrip("%!"), assigned)
    if code_part.lstrip().startswith("?") or (code_part.endswith("?") and code_part.strip()):
        return LineSyntax("help", code_part.strip().strip("?").strip(), assigned)
    return None


def blank_line_syntax(
    lines: list[str],
    i: int,
    syntax: LineSyntax,
    scanner: Scanner,
    magics: list[dict[str, Any]],
    packages: list[dict[str, Any]],
) -> int:
    """Blanks the IPython syntax that line i starts with, and the lines a backslash continues it on,
    as IPython joins them, adding it to magics and what it installs to packages. Returns the line
    after it. `%time <statement>` keeps its statement, which IPython runs, and the scanner moves
    past it."""
    line = lines[i]
    stripped = line.lstrip()
    indent = line[: len(line) - len(stripped)]
    last = i
    while lines[last].rstrip().endswith("\\") and last + 1 < len(lines):
        last += 1
    text = " ".join(lines[n].strip().removesuffix("\\").strip() for n in range(i, last + 1))
    kind, rest, assigned = syntax
    rest = " ".join(part.strip().removesuffix("\\").strip() for part in [rest, *lines[i + 1 : last + 1]])
    words = rest.split()
    name = rest if kind == "help" else (words[0] if words else "")
    magics.append(magic(i + 1, kind, name, text))
    if kind in ("line-magic", "shell"):
        packages += installs(i + 1, rest)

    if kind == "line-magic" and name == "time" and not assigned and len(words) > 1:
        # %time <statement>: keep the statement, at the line's indent
        lines[i] = indent + stripped.lstrip("%").removeprefix("time").lstrip()
        scanner.scan(lines[i])
        return i + 1
    if assigned:
        lines[i] = f"{indent}{assigned.group(1)} = ..."
    else:
        lines[i] = f"{indent}pass" if indent else ""
    for n in range(i + 1, last + 1):
        lines[n] = ""
    return last + 1


def clean_up(lines: list[str]) -> list[str]:
    """A cell's lines as IPython cleans them up before it reads its own syntax, one for each: without
    the indent that all its lines that aren't blank share, then without the prompts of code pasted
    from Python's console, when its first line has one, or from IPython's, when its first or
    second line has one. A blank line becomes empty when the indent is removed."""
    text = [line for line in lines if line.strip()]
    if not text:
        return lines
    shared = INDENT.match(text[0]).group(0)
    for line in text[1:]:
        indent = INDENT.match(line).group(0)
        while not indent.startswith(shared):
            shared = shared[:-1]
    if shared:
        lines = [line[len(shared) :] if line.strip() else "" for line in lines]
    first = [line for line in lines if line][:2]
    if PYTHON_PROMPT.match(first[0]):
        lines = [PYTHON_PROMPTS.sub("", line, count=1) for line in lines]
    elif any(IPYTHON_PROMPTS.match(line) for line in first):
        lines = [IPYTHON_PROMPTS.sub("", line, count=1) for line in lines]
    return lines


def magic(line: int, kind: str, name: str, text: str) -> dict[str, Any]:
    """A magic's entry: its line from 1, its kind, its name and its text as written."""
    return {"line": line, "kind": kind, "name": name, "text": text}


def installs(line: int, command: str) -> list[dict[str, Any]]:
    """The packages that a %pip or %conda magic, or a shell escape running pip or conda, installs:
    `command` is what follows the % or !."""
    try:
        words = shlex.split(command)
    except ValueError:
        words = command.split()
    packages = []
    for at, word in enumerate(words[:-1]):
        tool = word.replace("\\", "/").rsplit("/", 1)[-1]
        if tool not in INSTALLERS or words[at + 1] != "install":
            continue
        manager = "pip" if tool.startswith("pip") else tool
        skip = False
        for spec in words[at + 2 :]:
            if spec in SHELL_OPERATORS:
                break
            if skip:
                skip = False
            elif spec.startswith("-"):
                skip = spec in VALUE_OPTIONS
            elif "/" not in spec and ":" not in spec and (match := PACKAGE_NAME.match(spec)):
                packages.append({"name": match.group(0), "spec": spec, "manager": manager, "line": line})
        break
    return packages


class Scanner:
    """Follows strings, brackets and backslash continuations line by line, to tell whether a line
    starts a statement, which is where IPython reads its own syntax."""

    def __init__(self) -> None:
        self.quote: str | None = None  # the open string's quote, ''' or \"\"\" across lines
        self.depth = 0
        self.continued = False

    def at_statement_start(self) -> bool:
        """Whether the next line starts a statement: it isn't inside a string or brackets, or continued."""
        return self.quote is None and self.depth == 0 and not self.continued

    def code_part(self, line: str) -> str:
        """The line up to its comment, for a line that starts a statement."""
        end = self._walk(line, dry=True)
        return line if end is None else line[:end]

    def scan(self, line: str) -> None:
        """Moves past a line, following the strings, brackets and continuations it opens and closes."""
        comment = self._walk(line)
        if self.quote in ("'", '"'):
            # A one-quote string ends at the line's end, unless a backslash continues it
            if not line.endswith("\\"):
                self.quote = None
        self.continued = self.quote is None and comment is None and line.endswith("\\")

    def _walk(self, line: str, dry: bool = False) -> int | None:
        """Moves through the line, and returns where its comment starts, or None."""
        quote, depth = self.quote, self.depth
        i, n, comment = 0, len(line), None
        while i < n:
            c = line[i]
            if quote:
                if c == "\\":
                    i += 2
                    continue
                if line.startswith(quote, i):
                    i += len(quote)
                    quote = None
                    continue
                i += 1
                continue
            if c == "#":
                comment = i
                break
            if c in "\"'":
                quote = c * 3 if line.startswith(c * 3, i) else c
                i += len(quote)
                continue
            if c in "([{":
                depth += 1
            elif c in ")]}":
                depth = max(0, depth - 1)
            i += 1
        if not dry:
            self.quote, self.depth = quote, depth
        return comment


def automagic(source: str, shadowed: Container[str]) -> str:
    """A code cell's source with a `%` before its line when IPython runs it as a line magic by name:
    a cell of one line, after any blank ones, whose first word is a line magic, which the rest
    doesn't assign to, and which isn't a keyword or in `shadowed`, the names that hide a magic."""
    lines = source.split("\n")
    text = [n for n, line in enumerate(lines) if line.strip()]
    if len(text) != 1 or text[0] < len(lines) - 2 or (text[0] == len(lines) - 2 and lines[-1]):
        return source
    line = lines[text[0]].strip()
    word, rest = FIRST_WORD.fullmatch(line).groups()
    if word not in LINE_MAGICS or rest[:1] in ("=", ",") or keyword.iskeyword(word) or word in shadowed:
        return source
    lines[text[0]] = "%" + line
    return "\n".join(lines)
