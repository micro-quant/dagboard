"""The parts the spreadsheet analysis splits a sheet into, tables, inputs and formula groups, and
their ids and areas. An area is (first row, first column, last row, last column), from 1."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from bridge_core.analysis import formula


class Entity:
    """A part of a sheet: a table, an input or a formula group."""

    __slots__ = ("kind", "id", "sheet", "area", "index", "reads", "read_by", "fields")

    def __init__(self, kind: str, id: str, sheet: int | None, area: tuple[int, int, int, int] | None):
        self.kind = kind
        self.id = id
        self.sheet = sheet
        self.area = area
        self.index = 0
        self.reads: dict[int, set[str]] = {}
        self.read_by: set[str] = set()
        self.fields: dict[str, Any] = {}


class Group(Entity):
    """A formula group: the cells of one formula, filled down, across, over a block or as an
    array, or one cell's own formula. `first` is the cell that holds the group's formula, and
    `table` the index of the table it's in, if any."""

    __slots__ = ("direction", "first", "tokens", "cells", "table")


class TableEntity(Entity):
    """A table: its header row, if any, its body's first and last rows, its data columns of
    constants, as [(col, name)], where it came from (an Excel table, a header row, or a range that
    formulas read), and its data file's path."""

    __slots__ = ("name", "header", "body", "columns", "origin", "path")


def entity_id(sheet_name: str, area: tuple[int, int, int, int]) -> str:
    """A part's id: its sheet's name, quoted when it must be, and its area."""
    return formula.sheet_prefix(sheet_name) + formula.area_name(*area)


def union(areas: Iterable[tuple[int, int, int, int]]) -> tuple[int, int, int, int]:
    """The smallest area that holds all the areas."""
    return min(a[0] for a in areas), min(a[1] for a in areas), max(a[2] for a in areas), max(a[3] for a in areas)
