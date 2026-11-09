"""What the workbook reader gives: the workbook, its sheets, their cells, tables, list validations
and charts, and its defined names, and the error it raises for a file it can't read. An area is
(first row, first column, last row, last column), from 1."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any


class WorkbookError(ValueError):
    """The file can't be read as a workbook. The message says why, for the user."""


class Cell:
    """A cell: its value as Excel saved it, its kind (number, text, boolean, date, datetime, time
    or error), its formula without the =, or None, and its number format's meaning (percent, or
    None). An array formula's first cell holds the array's area in `array`."""

    __slots__ = ("value", "kind", "formula", "shared", "array", "format")

    def __init__(self, value: Any, kind: str | None, formula: str | None = None, format: str | None = None):
        self.value = value
        self.kind = kind
        self.formula = formula
        # A shared formula's (first row, first column, index), whose cells hold the same formula moved
        self.shared: tuple[int, int, int] | None = None
        self.array: tuple[int, int, int, int] | None = None
        self.format = format


class Table:
    """An Excel table: its name, area (r1, c1, r2, c2), header and totals rows, and its columns'
    names with their calculated formulas, or None."""

    def __init__(
        self,
        name: str,
        area: tuple[int, int, int, int],
        header_rows: int,
        totals_rows: int,
        columns: Sequence[tuple[str, str | None]],
    ):
        self.name = name
        self.area = area
        self.header_rows = header_rows
        self.totals_rows = totals_rows
        self.columns = columns


class Validation:
    """A list validation: the areas it covers, and its choices as text, or the reference they're in."""

    def __init__(self, areas: list[tuple[int, int, int, int]], options: list[str] | None, source: str | None):
        self.areas = areas
        self.options = options
        self.source = source


class Series:
    """A chart's series: its name as saved, or None, and the references of its name, its
    categories and its values, as their formulas' text, or None."""

    def __init__(self, name: str | None, name_ref: str | None, categories: str | None, values: str | None):
        self.name = name
        self.name_ref = name_ref
        self.categories = categories
        self.values = values


class Chart:
    """A chart: its kind, such as line or bar, its title, its series' ranges, and the cell its top
    left corner is on, or None for a chart sheet's."""

    def __init__(self, kind: str, title: str | None, series: list[Series], anchor: tuple[int, int] | None):
        self.kind = kind
        self.title = title
        self.series = series
        self.anchor = anchor


class Sheet:
    """A sheet: its name, its place among the sheets from 0, its kind (worksheet or chartsheet),
    whether it's visible, and what it holds: its cells by (row, column), merged areas, tables, list
    validations and charts."""

    def __init__(self, name: str, index: int, kind: str, visible: bool):
        self.name = name
        self.index = index
        self.kind = kind
        self.visible = visible
        self.cells: dict[tuple[int, int], Cell] = {}
        self.merged: list[tuple[int, int, int, int]] = []
        self.tables: list[Table] = []
        self.validations: list[Validation] = []
        self.charts: list[Chart] = []
        # Parts the reader doesn't read, such as pivot tables and modern charts, by kind
        self.unread: list[str] = []


class Name:
    """A defined name: its name, the name of the sheet it's local to, or None for the workbook's,
    the text of what it refers to, and whether it's hidden."""

    def __init__(self, name: str, sheet: str | None, text: str, hidden: bool):
        self.name = name
        self.sheet = sheet
        self.text = text
        self.hidden = hidden


class Workbook:
    """A workbook: its sheets in order, its defined names, whether its dates count from 1904,
    whether it holds macros, and how many other workbooks it links to."""

    def __init__(self) -> None:
        self.sheets: list[Sheet] = []
        self.names: list[Name] = []
        self.date1904 = False
        self.macros = False
        self.external_links = 0
