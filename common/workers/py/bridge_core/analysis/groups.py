"""How the spreadsheet analysis finds a sheet's formula groups, a formula filled down, across or over
a block, an array formula, or a cell's own, and the areas each group reads, through references,
defined names and structured references such as Orders[Qty]."""

from __future__ import annotations

import re
from collections.abc import Container
from typing import TYPE_CHECKING, Any

from bridge_core.analysis import xlsx
from bridge_core.analysis.parts import Group, entity_id, union

if TYPE_CHECKING:
    from bridge_core.analysis.workbook import Sheet


class GroupsMixin:
    """The model's finding of formula groups. It adds each with the model's add, makes it the owner
    of its cells, and notes an issue for a reference to another workbook. It reads names and sheets
    with ReferencesMixin's methods, and finds structured references in the tables that TablesMixin
    found."""

    def groups(self, sheet: Sheet, formulas: dict[tuple[int, int], str], templates: dict[tuple[int, int], str]) -> None:
        """Adds the sheet's formula groups: each array formula, then runs of one template down a
        column, as blocks when they stand side by side over the same rows, then what's left, in
        runs across a row, or as single cells."""
        arrays = array_formulas(sheet, formulas)
        in_array = self.array_groups(sheet, formulas, arrays)
        # Down: runs of one column with one template
        runs = runs_down(formulas, templates, in_array)
        tall = [run for run in runs if run[2] > run[1]]
        singles = [(run[1], run[0]) for run in runs if run[2] == run[1]]
        # Runs side by side, of one template and the same rows, make a block
        blocks = blocks_of(tall)
        for r1, c1, r2, c2, _ in blocks:
            self.group(sheet, (r1, c1, r2, c2), "block" if c2 > c1 else "down", (r1, c1), formulas[(r1, c1)])
        # Across: what's left, in runs of one row
        across = runs_across(templates, singles)
        for r, c1, c2, _ in across:
            self.group(sheet, (r, c1, r, c2), "across" if c2 > c1 else "single", (r, c1), formulas[(r, c1)])

    def array_groups(
        self,
        sheet: Sheet,
        formulas: dict[tuple[int, int], str],
        arrays: list[tuple[tuple[int, int], tuple[int, int, int, int]]],
    ) -> set[tuple[int, int]]:
        """Adds a group for each array formula, over its area, and gives the cells that hold them."""
        in_array = set()
        for place, area in arrays:
            self.group(sheet, area, "array", place, formulas[place])
            in_array.add(place)
        return in_array

    def group(
        self,
        sheet: Sheet,
        area: tuple[int, int, int, int],
        direction: str,
        first: tuple[int, int],
        text: str,
    ) -> Group:
        """Adds a formula group over `area`, of the formula in its `first` cell, in the table its
        first cell is in, if any, and makes it the owner of its cells."""
        group = self.add(Group("group", entity_id(sheet.name, area), sheet.index, area))
        group.direction = direction
        group.first = first
        group.tokens = self.tokens_of(text)
        r1, c1, r2, c2 = area
        group.table = next((
            e.index for e in self.entities
            if e.kind == "table" and e.sheet == sheet.index and e.area[0] <= r1 <= e.area[2] and e.area[1] <= c1 <= e.area[3]
        ), None)
        owner = self.owner[sheet.index]
        group.cells = 0
        for r in range(r1, r2 + 1):
            for c in range(c1, c2 + 1):
                if (r, c) in sheet.cells:
                    group.cells += 1
                    owner[(r, c)] = group.index
        return group

    def group_areas(self, group: Group) -> list[tuple[int, tuple[int, int, int, int]]]:
        """The areas a group's formulas read, over all its cells: (sheet index, area), with the
        names and tables' columns they reach."""
        sheet = self.book.sheets[group.sheet]
        r1, c1, r2, c2 = group.area
        fr, fc = group.first
        found = []
        names = []
        for token in group.tokens:
            if token.kind == "ref":
                if token.value.external:
                    self.issue("external-link", f"{group.id} reads another workbook, {token.text}, which the conversion can't reach", group.id)
                    continue
                target = self.sheet_of(token.value.sheet, sheet)
                if target is None:
                    continue
                # An array formula is one formula for all its cells, so its references don't move
                corners = [token.value] if group.direction == "array" else [
                    token.value.moved(r - fr, c - fc) for r, c in ((r1, c1), (r2, c2))
                ]
                areas = [ref.area() for ref in corners if ref is not None]
                if areas:
                    found.append((target, union(areas)))
            elif token.kind == "name":
                entry = self.name(token.value, sheet.name)
                if entry is not None:
                    names.append(entry[0].name)
                    found += self.name_areas(entry, sheet)
            elif token.kind == "table":
                found += self.table_areas(token.value, group, sheet)
        group.fields["names"] = list(dict.fromkeys(names))
        return found

    def table_areas(self, value: tuple[str | None, str], group: Group, sheet: Sheet) -> list[tuple[int, tuple[int, int, int, int]]]:
        """The areas a structured reference reaches, such as Orders[Qty] or [@Qty]."""
        table_name, spec = value
        table = None
        for entity in self.entities:
            if entity.kind != "table" or entity.origin != "table":
                continue
            if table_name is None:
                r1, c1, r2, c2 = entity.area
                if entity.sheet == group.sheet and r1 <= group.first[0] <= r2 and c1 <= group.first[1] <= c2:
                    table = entity
            elif entity.name.upper() == table_name.upper():
                table = entity
        if table is None:
            return []
        r1, c1, r2, c2 = table.area
        # Names with a line break match however the formula writes it: as one, or as _x000a_
        names = {c: " ".join(n.split()).upper() for c, n in table.fields.get("names", {}).items()}
        spec = " ".join(xlsx.unescape(spec).split())
        wanted = [c for c, n in names.items() if n and re.search(r"\[" + re.escape(n) + r"\]|@" + re.escape(n) + r"\b|^" + re.escape(n) + r"$", spec.upper())]
        if not wanted:
            wanted = list(range(c1, c2 + 1))
        upper = spec.upper()
        rows = table.body
        if "#ALL" in upper:
            rows = (r1, r2)
        elif "#HEADERS" in upper and table.header is not None:
            rows = (table.header, table.header)
        elif "#TOTALS" in upper:
            rows = (table.body[1] + 1, r2)
        elif "#THIS ROW" in upper or upper.startswith("@") or "[@" in upper:
            rows = (max(group.area[0], table.body[0]), min(group.area[2], table.body[1]))
        if rows[0] > rows[1]:
            return []
        return [(table.sheet, (rows[0], min(wanted), rows[1], max(wanted)))]


def array_formulas(sheet: Sheet, formulas: dict[tuple[int, int], str]) -> list[tuple[tuple[int, int], tuple[int, int, int, int]]]:
    """The sheet's array formulas over more than one cell: [(their cell, their area)]."""
    arrays = []
    for place in formulas:
        cell = sheet.cells[place]
        if cell.array and cell.array != (place[0], place[1], place[0], place[1]):
            arrays.append((place, cell.array))
    return arrays


def runs_down(formulas: dict[tuple[int, int], str], templates: dict[tuple[int, int], str], in_array: Container[tuple[int, int]]) -> list[list[Any]]:
    """The runs of one template down a column, of the formulas outside array formulas, column by
    column: [col, first row, last row, template]."""
    runs: list[list[Any]] = []
    for r, c in sorted((p for p in formulas if p not in in_array), key=lambda p: (p[1], p[0])):
        t = templates[(r, c)]
        last = runs[-1] if runs else None
        if last and last[0] == c and last[2] == r - 1 and last[3] == t:
            last[2] = r
        else:
            runs.append([c, r, r, t])
    return runs


def blocks_of(tall: list[list[Any]]) -> list[list[Any]]:
    """The blocks that `tall`, runs down a column of more than one cell, make: runs side by side,
    with one template over the same rows, join into one. [first row, first col, last row, last col,
    template]. It sorts `tall` by template, then rows, then column."""
    tall.sort(key=lambda run: (run[3], run[1], run[2], run[0]))
    blocks: list[list[Any]] = []
    for c, r1, r2, t in tall:
        last = blocks[-1] if blocks else None
        if last and last[4] == t and last[0] == r1 and last[2] == r2 and last[3] == c - 1:
            last[3] = c
        else:
            blocks.append([r1, c, r2, c, t])
    return blocks


def runs_across(templates: dict[tuple[int, int], str], singles: list[tuple[int, int]]) -> list[list[Any]]:
    """The runs of one template across a row, of the formulas in no run down a column, `singles`,
    row by row: [row, first col, last col, template]."""
    across: list[list[Any]] = []
    for r, c in sorted(singles):
        t = templates[(r, c)]
        last = across[-1] if across else None
        if last and last[0] == r and last[2] == c - 1 and last[3] == t:
            last[2] = c
        else:
            across.append([r, c, c, t])
    return across
