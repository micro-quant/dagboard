"""Reads an Excel formula's tokens without evaluating it: its references to cells, ranges,
whole columns and rows, other sheets and other workbooks, its defined names, tables' columns,
functions and other tokens. A formula can then be moved to another cell, as Excel moves a shared
formula, and compared with its neighbours' in relative form, as R1C1 notation writes it."""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any

MAX_COL = 16384
MAX_ROW = 1048576

ERRORS = (
    "#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#GETTING_DATA", "#SPILL!", "#CALC!", "#FIELD!",
    "#BLOCKED!", "#CONNECT!", "#BUSY!", "#UNKNOWN!",
)
# The functions whose results change without their inputs changing, so the sheet's values can't be checked
VOLATILE = {"NOW", "TODAY", "RAND", "RANDBETWEEN", "RANDARRAY", "OFFSET", "INDIRECT", "CELL", "INFO"}

AREA = re.compile(r"(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7})(?::(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7}))?")
COLS = re.compile(r"(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})")
ROWS = re.compile(r"(\$?)([0-9]{1,7}):(\$?)([0-9]{1,7})")
NUMBER = re.compile(r"(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[Ee][+-]?[0-9]+)?")
# A defined name's or a function's: a letter, _ or \, then letters, digits, _, ., \ and ?
WORD = re.compile(r"[^\W\d][\w.\\?]*|\\[\w.\\?]*")
# An unquoted sheet name before !, maybe a 3D range of sheets, or an external workbook's [n]
SHEET = re.compile(r"(\[[^\]]*\])?([\w.]+(?::[\w.]+)?)!")
# What can't follow a reference: more of a word, a call, a sheet's !, or a table's [
AFTER_WORD = re.compile(r"[\w.(!\[\\?$]")
OPERATORS = ("<=", ">=", "<>")


class Ref:
    """A reference to an area of cells, with rows and columns from 1, and whether each is absolute.
    `kind` is cell, area, columns (A:C) or rows (1:3), whose other bounds span the sheet."""

    __slots__ = ("sheet", "external", "kind", "c1", "r1", "c2", "r2", "ac1", "ar1", "ac2", "ar2", "spill")

    def __init__(
        self,
        sheet: str | None,
        external: str | None,
        kind: str,
        c1: int,
        r1: int,
        c2: int,
        r2: int,
        ac1: bool,
        ar1: bool,
        ac2: bool,
        ar2: bool,
        spill: bool = False,
    ):
        self.sheet = sheet
        self.external = external
        self.kind = kind
        self.c1, self.r1, self.c2, self.r2 = c1, r1, c2, r2
        self.ac1, self.ar1, self.ac2, self.ar2 = ac1, ar1, ac2, ar2
        self.spill = spill

    def area(self) -> tuple[int, int, int, int]:
        """(r1, c1, r2, c2), ordered."""
        return min(self.r1, self.r2), min(self.c1, self.c2), max(self.r1, self.r2), max(self.c1, self.c2)

    def moved(self, rows: int, cols: int) -> Ref | None:
        """The reference as a formula moved by `rows` and `cols` has it, or None where it leaves the sheet."""
        c1 = self.c1 if self.ac1 or self.kind == "rows" else self.c1 + cols
        c2 = self.c2 if self.ac2 or self.kind == "rows" else self.c2 + cols
        r1 = self.r1 if self.ar1 or self.kind == "columns" else self.r1 + rows
        r2 = self.r2 if self.ar2 or self.kind == "columns" else self.r2 + rows
        if not (1 <= c1 <= MAX_COL and 1 <= c2 <= MAX_COL and 1 <= r1 <= MAX_ROW and 1 <= r2 <= MAX_ROW):
            return None
        return Ref(self.sheet, self.external, self.kind, c1, r1, c2, r2, self.ac1, self.ar1, self.ac2, self.ar2, self.spill)

    def text(self) -> str:
        """The reference in A1 notation, as the formula writes it."""
        def col(c: int, absolute: bool) -> str:
            return ("$" if absolute else "") + column_name(c)

        def row(r: int, absolute: bool) -> str:
            return ("$" if absolute else "") + str(r)

        if self.kind == "columns":
            body = f"{col(self.c1, self.ac1)}:{col(self.c2, self.ac2)}"
        elif self.kind == "rows":
            body = f"{row(self.r1, self.ar1)}:{row(self.r2, self.ar2)}"
        else:
            body = col(self.c1, self.ac1) + row(self.r1, self.ar1)
            if self.kind == "area":
                body += ":" + col(self.c2, self.ac2) + row(self.r2, self.ar2)
        return sheet_prefix(self.sheet, self.external) + body + ("#" if self.spill else "")

    def relative(self, row: int, col: int) -> str:
        """The reference relative to the cell at `row` and `col`, as R1C1 notation writes it."""
        def part(letter: str, value: int, absolute: bool, origin: int) -> str:
            return f"{letter}{value}" if absolute else f"{letter}[{value - origin}]"

        rows = (part("R", self.r1, self.ar1, row), part("R", self.r2, self.ar2, row))
        cols = (part("C", self.c1, self.ac1, col), part("C", self.c2, self.ac2, col))
        if self.kind == "columns":
            body = f"{cols[0]}:{cols[1]}"
        elif self.kind == "rows":
            body = f"{rows[0]}:{rows[1]}"
        elif self.kind == "cell":
            body = rows[0] + cols[0]
        else:
            body = f"{rows[0]}{cols[0]}:{rows[1]}{cols[1]}"
        prefix = "" if self.sheet is None else f"{(self.external or '').upper()}{self.sheet.upper()}!"
        return prefix + body + ("#" if self.spill else "")


class Token:
    """A token of a formula: its kind, its text as written, and for some kinds what it names.
    Kinds: string, number, bool, error, array, ref, name, function, table, space and op. A ref's
    value is a Ref; a name's or a function's is its name in capitals, without a function's _xlfn.
    prefix; a table's is (table or None for the formula's own table, what's in its brackets)."""

    __slots__ = ("kind", "text", "value")

    def __init__(self, kind: str, text: str, value: Any = None):
        self.kind = kind
        self.text = text
        self.value = value


def column_name(col: int) -> str:
    """A column's letters, from 1: A, ..., Z, AA, ..."""
    name = ""
    while col:
        col, rest = divmod(col - 1, 26)
        name = chr(65 + rest) + name
    return name


def column_number(letters: str) -> int:
    """A column's number from its letters, from 1."""
    col = 0
    for letter in letters.upper():
        col = col * 26 + ord(letter) - 64
    return col


def cell_name(row: int, col: int) -> str:
    """A cell in A1 notation, from its row and column, from 1."""
    return f"{column_name(col)}{row}"


def area_name(r1: int, c1: int, r2: int, c2: int) -> str:
    """An area in A1 notation: a cell, or its corners."""
    return cell_name(r1, c1) if (r1, c1) == (r2, c2) else f"{cell_name(r1, c1)}:{cell_name(r2, c2)}"


def parse_area(text: str) -> tuple[int, int, int, int] | None:
    """(r1, c1, r2, c2) from A1 notation without $, sheet or spill, such as B2 or A1:D20; None for
    anything else."""
    found = AREA.fullmatch(text.replace("$", ""))
    if not found:
        return None
    c1, r1 = column_number(found[2]), int(found[4])
    c2, r2 = (column_number(found[6]), int(found[8])) if found[6] else (c1, r1)
    if not (1 <= c1 <= MAX_COL and 1 <= c2 <= MAX_COL and 1 <= r1 <= MAX_ROW and 1 <= r2 <= MAX_ROW):
        return None
    return min(r1, r2), min(c1, c2), max(r1, r2), max(c1, c2)


def sheet_prefix(sheet: str | None, external: str | None = None) -> str:
    """`Sheet!`, quoted when the name needs it, or nothing for no sheet."""
    if sheet is None:
        return ""
    name = (external or "") + sheet
    if re.fullmatch(r"[^\W\d][\w.]*", sheet) and not AREA.fullmatch(sheet) and sheet.upper() not in ("TRUE", "FALSE"):
        return name + "!"
    return "'" + name.replace("'", "''") + "'!"


def tokens(formula: str) -> list[Token]:
    """The formula's tokens, in order, whose texts join back into it. It never fails: what it can't
    read becomes op tokens of a character each."""
    found, i, n = [], 0, len(formula)
    while i < n:
        token = read_token(formula, i)
        found.append(token)
        i += len(token.text)
    return found


def read_token(f: str, i: int) -> Token:
    """The token of formula `f` that starts at index `i`, of one character or more."""
    ch = f[i]
    if ch == '"':
        j = i + 1
        while j < len(f):
            if f[j] == '"':
                if f.startswith('"', j + 1):
                    j += 2
                    continue
                break
            j += 1
        return Token("string", f[i : j + 1], f[i + 1 : j].replace('""', '"'))
    if ch.isspace():
        j = i
        while j < len(f) and f[j].isspace():
            j += 1
        return Token("space", f[i:j])
    if ch == "#":
        upper = f[i : i + 14].upper()
        error = next((e for e in ERRORS if upper.startswith(e)), None)
        if error:
            return Token("error", f[i : i + len(error)], error)
        return Token("op", ch)
    if ch == "{":
        j = closing(f, i, "{", "}")
        return Token("array", f[i:j])
    if ch == "'":
        # A quoted sheet name, maybe an external workbook's: 'Sheet 1'!A1 or '[1]Sheet 1'!A1
        j = i + 1
        while j < len(f):
            if f[j] == "'":
                if f.startswith("'", j + 1):
                    j += 2
                    continue
                break
            j += 1
        if f.startswith("!", j + 1):
            quoted = f[i + 1 : j].replace("''", "'")
            external, sheet = split_external(quoted)
            return after_sheet(f, i, j + 2, sheet, external)
        return Token("op", ch)
    if ch == "[":
        sheet = SHEET.match(f, i)
        if sheet and sheet[1]:
            return after_sheet(f, i, sheet.end(), sheet[2], sheet[1])
        j = closing(f, i, "[", "]")
        return Token("table", f[i:j], (None, f[i + 1 : j - 1]))
    if ch.isdigit() or ch in "$." or ch.isalpha() or ch in "_\\":
        return word_token(f, i)
    for op in OPERATORS:
        if f.startswith(op, i):
            return Token("op", op)
    return Token("op", ch)


def word_token(f: str, i: int) -> Token:
    """The token at index `i` that starts with a letter, a digit, $, ., _ or \\: a reference, maybe
    after a sheet's name, a function, a table's column, a boolean, a name, a number, or else an op."""
    sheet = SHEET.match(f, i)
    if sheet and not f[i].isdigit():
        return after_sheet(f, i, sheet.end(), sheet[2], None)
    ref = reference(f, i, None, None)
    if ref:
        return Token("ref", f[i : i + ref[1]], ref[0])
    word = WORD.match(f, i)
    if word:
        end = word.end()
        name = word[0]
        if f.startswith("(", end):
            upper = name.upper()
            for prefix in ("_XLFN._XLWS.", "_XLFN.", "_XLWS."):
                if upper.startswith(prefix):
                    upper = upper[len(prefix) :]
            return Token("function", f[i : end + 1], upper)
        if f.startswith("[", end):
            j = closing(f, end, "[", "]")
            return Token("table", f[i:j], (name, f[end + 1 : j - 1]))
        if name.upper() in ("TRUE", "FALSE"):
            return Token("bool", name, name.upper() == "TRUE")
        return Token("name", name, name.upper())
    number = NUMBER.match(f, i)
    if number:
        return Token("number", number[0], float(number[0]))
    return Token("op", f[i])


def after_sheet(f: str, start: int, i: int, sheet: str, external: str | None) -> Token:
    """The token that a sheet's prefix, from `start` to `i`, starts: a reference, a name scoped to
    the sheet, or #REF!."""
    ref = reference(f, i, sheet, external)
    if ref:
        return Token("ref", f[start : i + ref[1]], ref[0])
    if f[i : i + 5].upper() == "#REF!":
        return Token("error", f[start : i + 5], "#REF!")
    word = WORD.match(f, i)
    if word:
        return Token("name", f[start : word.end()], word[0].upper())
    return Token("op", f[start:i])


def reference(f: str, i: int, sheet: str | None, external: str | None) -> tuple[Ref, int] | None:
    """(Ref, its length) of a reference starting at i, or None."""
    for pattern, kind in ((ROWS, "rows"), (COLS, "columns"), (AREA, None)):
        found = pattern.match(f, i)
        if not found or AFTER_WORD.match(f, found.end()):
            continue
        end = found.end()
        if kind == "rows":
            r1, r2 = int(found[2]), int(found[4])
            if not (1 <= r1 <= MAX_ROW and 1 <= r2 <= MAX_ROW):
                continue
            ref = Ref(sheet, external, "rows", 1, r1, MAX_COL, r2, True, bool(found[1]), True, bool(found[3]))
        elif kind == "columns":
            c1, c2 = column_number(found[2]), column_number(found[4])
            if not (c1 <= MAX_COL and c2 <= MAX_COL):
                continue
            ref = Ref(sheet, external, "columns", c1, 1, c2, MAX_ROW, bool(found[1]), True, bool(found[3]), True)
        else:
            c1, r1 = column_number(found[2]), int(found[4])
            if not (c1 <= MAX_COL and 1 <= r1 <= MAX_ROW):
                continue
            if found[6]:
                c2, r2 = column_number(found[6]), int(found[8])
                if not (c2 <= MAX_COL and 1 <= r2 <= MAX_ROW):
                    continue
                ref = Ref(sheet, external, "area", c1, r1, c2, r2, bool(found[1]), bool(found[3]), bool(found[5]), bool(found[7]))
            else:
                ref = Ref(sheet, external, "cell", c1, r1, c1, r1, bool(found[1]), bool(found[3]), bool(found[1]), bool(found[3]))
            if f.startswith("#", end) and not f[end : end + 14].upper().startswith(ERRORS):
                ref.spill = True
                end += 1
        return ref, end - i
    return None


def split_external(quoted: str) -> tuple[str | None, str]:
    """(the external workbook's [n] or None, the sheet's name) of a quoted sheet name."""
    if quoted.startswith("["):
        end = quoted.find("]")
        if end > 0:
            return quoted[: end + 1], quoted[end + 1 :]
    return None, quoted


def closing(f: str, i: int, opening: str, close: str) -> int:
    """The index just past the bracket that closes the one at i, past strings, or the formula's end."""
    depth, j = 0, i
    while j < len(f):
        ch = f[j]
        if ch == '"':
            j = f.find('"', j + 1)
            if j < 0:
                return len(f)
        elif ch == opening:
            depth += 1
        elif ch == close:
            depth -= 1
            if depth == 0:
                return j + 1
        elif ch == "'" and opening == "[" and f.startswith(("'[", "'#", "']", "''"), j):
            # A table's column name escapes a bracket, a # or a quote with '
            j += 1
        j += 1
    return len(f)


def moved(formula: str, rows: int, cols: int) -> str:
    """The formula moved by `rows` and `cols`, as Excel fills a shared formula: its relative
    references shift, and those that leave the sheet become #REF!."""
    if not rows and not cols:
        return formula
    out = []
    for token in tokens(formula):
        if token.kind == "ref":
            shifted = token.value.moved(rows, cols)
            out.append("#REF!" if shifted is None else shifted.text())
        else:
            out.append(token.text)
    return "".join(out)


def template(found: Iterable[Token], row: int, col: int) -> str:
    """The formula's tokens in relative form, for the cell at `row` and `col`: two cells whose
    templates are equal hold the same formula filled from one to the other. Names, functions and
    sheets are in capitals, and spaces are left out."""
    out = []
    for token in found:
        if token.kind == "ref":
            out.append(token.value.relative(row, col))
        elif token.kind in ("name", "function"):
            out.append(token.text.upper())
        elif token.kind == "table":
            table, spec = token.value
            out.append(f"{(table or '').upper()}[{spec.upper()}]")
        elif token.kind != "space":
            out.append(token.text)
    return "".join(out)


def functions(found: Iterable[Token]) -> list[str]:
    """The functions the formula calls, by name, in order, each once."""
    return list(dict.fromkeys(token.value for token in found if token.kind == "function"))
