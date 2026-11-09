"""How the spreadsheet analysis reads a sheet's cells: a cell's value as JSON and as CSV writes it,
the text that labels a cell, and the type and summary of a run of values."""

from __future__ import annotations

import datetime
from collections.abc import Container, Iterable, Sequence
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from bridge_core.analysis.workbook import Cell, Sheet

# How many rows of a table, or values of a group, the AI sees
SAMPLE_ROWS = 10
MAX_LABEL = 200


def heading_text(cell: Cell | None) -> str:
    """A header cell's text, with a whole number as one, such as 2022."""
    if cell is not None and isinstance(cell.value, float) and cell.value.is_integer():
        return str(int(cell.value))
    return text_value(cell)


def text_value(cell: Cell | None) -> str:
    """A cell's value as text, without the spaces around it, or "" for an empty cell."""
    if cell is None or cell.value is None:
        return ""
    return str(cell.value).strip()


def clip(text: object) -> str:
    """The text on one line, cut to MAX_LABEL characters."""
    text = " ".join(str(text).split())
    return text if len(text) <= MAX_LABEL else text[: MAX_LABEL - 1] + "…"


def left_label(
    sheet: Sheet,
    place: tuple[int, int],
    taken: Container[tuple[int, int]] = (),
) -> tuple[str | None, tuple[int, int] | None]:
    """The text nearest to the cell's left in its row, within 4 cells and with nothing else
    between, and where it is: (text, (row, col)), or (None, None). Cells in `taken`, such as
    inputs' and tables', aren't labels."""
    r, c = place
    for col in range(c - 1, max(0, c - 5), -1):
        cell = sheet.cells.get((r, col))
        if cell is not None and cell.value is not None:
            if cell.kind == "text" and not cell.formula and (r, col) not in taken:
                return clip(cell.value), (r, col)
            break
    return None, None


def above_label(
    sheet: Sheet,
    place: tuple[int, int],
    taken: Container[tuple[int, int]] = (),
) -> tuple[str | None, tuple[int, int] | None]:
    """The text nearest above the cell, within 2 cells, as left_label gives it."""
    r, c = place
    for row in range(r - 1, max(0, r - 3), -1):
        cell = sheet.cells.get((row, c))
        if cell is not None and cell.value is not None:
            if cell.kind == "text" and not cell.formula and (row, c) not in taken:
                return clip(cell.value), (row, c)
            break
    return None, None


def label_of(
    sheet: Sheet,
    place: tuple[int, int],
    taken: Container[tuple[int, int]] = (),
) -> tuple[str | None, tuple[int, int] | None]:
    """The cell's label: the text to its left, or else above it, as left_label gives it."""
    found = left_label(sheet, place, taken)
    return found if found[0] else above_label(sheet, place, taken)


def kind_of_values(cells: Iterable[Cell | None]) -> str:
    """The type that cells' values share: their kind, or integer for whole numbers, "mixed" when
    they differ, errors aside, or "empty" when there are none."""
    kinds = set()
    whole = True
    for cell in cells:
        if cell is None or cell.value is None:
            continue
        kinds.add(cell.kind)
        if cell.kind == "number" and not isinstance(cell.value, int):
            whole = False
    if len(kinds) > 1:
        kinds.discard("error")
    if not kinds:
        return "empty"
    if len(kinds) > 1:
        return "mixed"
    kind = kinds.pop()
    return "integer" if kind == "number" and whole else kind


def summary(cells: Sequence[Cell | None]) -> dict[str, Any]:
    """A group's values: how many, the first SAMPLE_ROWS, and the numbers' sum, least and most."""
    values = [c.value for c in cells if c is not None and c.value is not None]
    numbers = [c.value for c in cells if c is not None and c.kind == "number" and c.value is not None]
    return {
        "count": len(values), "sample": [json_value(v) for v in values[:SAMPLE_ROWS]],
        "sum": tidy(sum(numbers)) if numbers else None, "min": tidy(min(numbers)) if numbers else None,
        "max": tidy(max(numbers)) if numbers else None,
    }


def tidy(number: float) -> float:
    """A sum, least or most for JSON: a float rounded to 12 places, and as an int when it's whole."""
    if isinstance(number, float):
        number = round(number, 12)
        if number.is_integer() and abs(number) < 2**53:
            return int(number)
    return number


def json_value(value: Any) -> Any:
    """A cell's value as JSON holds it: a date or time in ISO 8601, and a whole float as an int."""
    if isinstance(value, datetime.datetime):
        return value.isoformat(timespec="milliseconds" if value.microsecond else "seconds")
    if isinstance(value, (datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer() and abs(value) < 2**53:
        return int(value)
    return value


def csv_value(cell: Cell | None) -> str:
    """A cell's value as a data file's CSV writes it: TRUE or FALSE for a boolean, a float in full,
    and nothing for an empty cell or an error."""
    if cell is None or cell.value is None or cell.kind == "error":
        return ""
    value = cell.value
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float):
        return repr(value)
    return str(json_value(value))
