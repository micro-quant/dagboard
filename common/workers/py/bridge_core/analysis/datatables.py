"""How the spreadsheet analysis finds a sheet's tables, which become the dagboard's data files: an
Excel table's columns of constants, constants under a header row, and constants that formulas read as
a range."""

from __future__ import annotations

import datetime
from collections.abc import Callable, Collection, Iterable, Iterator, Mapping, Sequence
from typing import TYPE_CHECKING

from bridge_core.analysis import formula
from bridge_core.analysis.cells import heading_text, left_label, text_value
from bridge_core.analysis.parts import TableEntity, entity_id
from bridge_core.analysis.references import MAX_SCAN

if TYPE_CHECKING:
    from bridge_core.analysis.workbook import Cell, Sheet

# At most this many labelled constants give inputs, not a table: those that formulas read as a range,
# and the rows of a list under a header, such as Assumption | Value, that they read one by one
MAX_RANGE_INPUTS = 20


class TablesMixin:
    """The model's finding of tables. It adds each with the model's add, and makes it the owner of
    its cells, in the model's owner, so they aren't read as inputs or labels. It reads what
    formulas read, as ReferencesMixin found it, and range_tables the areas the groups read."""

    def table(
        self,
        sheet: Sheet,
        area: tuple[int, int, int, int],
        header: int | None,
        body: tuple[int, int],
        columns: list[tuple[int, str]],
        origin: str,
        name: str | None,
    ) -> TableEntity:
        """A table entity. `columns`: [(col, name)], its data columns, each of constants."""
        r1, c1, r2, c2 = area
        entity = self.add(TableEntity("table", entity_id(sheet.name, area), sheet.index, area))
        entity.name = name
        entity.header = header
        entity.body = body
        entity.columns = unique_columns(columns)
        entity.origin = origin
        entity.path = None
        owner = self.owner[sheet.index]
        for col, _ in entity.columns:
            for row in range(body[0], body[1] + 1):
                if (row, col) in sheet.cells:
                    owner[(row, col)] = entity.index
        if header is not None:
            for col in range(c1, c2 + 1):
                if (header, col) in sheet.cells:
                    owner.setdefault((header, col), entity.index)
        return entity

    def excel_tables(self, sheet: Sheet, formulas: dict[tuple[int, int], str]) -> None:
        """Adds a table for each Excel table on the sheet, of its columns that hold constants,
        down to its last row that has a cell."""
        for table in sheet.tables:
            r1, c1, r2, c2 = table.area
            header = r1 if table.header_rows else None
            body = (r1 + table.header_rows, r2 - table.totals_rows)
            # Without the empty rows a table may end with
            last = max((r for (r, c) in sheet.cells if body[0] <= r <= body[1] and c1 <= c <= c2), default=None)
            if last is None:
                continue
            body = (body[0], last)
            columns = []
            for i, col in enumerate(range(c1, c2 + 1)):
                named, calculated = table.columns[i] if i < len(table.columns) else ("", None)
                if calculated or any((row, col) in formulas for row in range(body[0], body[1] + 1)):
                    continue
                if not named and header is not None:
                    named = text_value(sheet.cells.get((header, col)))
                columns.append((col, named or f"Column{i + 1}"))
            entity = self.table(sheet, table.area, header, body, columns, "table", table.name)
            entity.fields["calculated"] = {c1 + i: calc for i, (_, calc) in enumerate(table.columns) if calc}
            entity.fields["names"] = {c1 + i: named for i, (named, _) in enumerate(table.columns)}

    def header_tables(self, sheet: Sheet, formulas: dict[tuple[int, int], str], filled: set[tuple[int, int]]) -> None:
        """Adds a table for each block of touching cells outside the tables found so far, as
        header_table finds it. A merged area counts as filled."""
        owner = self.owner[sheet.index]
        occupied = {place for place in sheet.cells if place not in owner}
        for r1, c1, r2, c2 in sheet.merged:
            if (r2 - r1 + 1) * (c2 - c1 + 1) <= MAX_SCAN and (r1, c1) in occupied:
                occupied.update((r, c) for r in range(r1, r2 + 1) for c in range(c1, c2 + 1))
        for component in components(occupied):
            self.header_table(sheet, component, formulas, filled)

    def header_table(
        self,
        sheet: Sheet,
        component: list[tuple[int, int]],
        formulas: dict[tuple[int, int], str],
        filled: set[tuple[int, int]],
    ) -> None:
        """Adds the block's table, if it has one: a row of text headings, or of periods across,
        with constants below it, down to an empty row or one where a column's kind changes. A short
        list of labelled settings gives no table, since its values are inputs. The headings of the
        table's formula columns are kept as their groups' labels."""
        cells = sheet.cells
        rows = block_rows(component)
        order = sorted(rows)

        def constant(place: tuple[int, int]) -> bool:
            cell = cells.get(place)
            return cell is not None and place not in formulas and place not in filled and cell.value is not None

        def is_text(place: tuple[int, int]) -> bool:
            return constant(place) and cells[place].kind == "text"

        for at, r in enumerate(order[:-1]):
            heads = sorted(c for c in rows[r] if (r, c) in cells)
            if not heads:
                continue
            periods = period_heads(cells, r, heads, constant)
            if periods is None and not all(is_text((r, c)) for c in heads):
                continue
            below = [c for c in rows.get(r + 1, []) if c in heads and (r + 1, c) in cells and not is_text((r + 1, c))]
            if not below:
                continue
            heads = with_row_labels(cells, r, heads, periods, is_text)
            kinds, end = column_kinds(cells, formulas, filled, r, heads, order)
            data = [c for c in heads if kinds.get(c) == "constant"]
            if not data or end - r < (2 if len(heads) > 1 else 3):
                continue
            if self.is_settings_list(sheet, cells, r, end, heads, data, is_text):
                return
            self.add_header_table(sheet, cells, r, end, heads, data, kinds)
            return

    def is_settings_list(
        self,
        sheet: Sheet,
        cells: Mapping[tuple[int, int], Cell],
        r: int,
        end: int,
        heads: list[int],
        data: list[int],
        is_text: Callable[[tuple[int, int]], bool],
    ) -> bool:
        """Whether the rows under header row `r`, down to `end`, are a short list of labelled
        settings, such as Assumption | Value, which gives inputs, not a table: text labels in its
        first column, no formula column, at most one column of values that aren't all text, and
        formulas that read those values one by one."""
        first = min(heads)
        values = [c for c in data if c != first and not all(is_text((row, c)) for row in range(r + 1, end + 1) if (row, c) in cells)]
        return (len(data) == len(heads) and len(values) <= 1 and end - r <= MAX_RANGE_INPUTS
                and all(is_text((row, first)) for row in range(r + 1, end + 1))
                and self.read_one_by_one(sheet.index, (r + 1, first, end, max(heads))))

    def add_header_table(
        self,
        sheet: Sheet,
        cells: Mapping[tuple[int, int], Cell],
        r: int,
        end: int,
        heads: list[int],
        data: list[int],
        kinds: dict[int, str],
    ) -> None:
        """Adds the table under header row `r`, down to `end`, of its constant columns, `data`, named
        by their headings, and keeps the headings of its formula columns as their groups' labels."""
        columns = [(c, heading_text(cells.get((r, c)))) for c in data]
        area = (r, min(heads), end, max(heads))
        self.table(sheet, area, r, (r + 1, end), columns, "header", None)
        for c in heads:
            if kinds.get(c) == "formula":
                self.header_labels.setdefault(sheet.index, {})[c, r + 1] = heading_text(cells.get((r, c)))

    def range_tables(
        self,
        per_sheet: Sequence[tuple[dict[tuple[int, int], str], set[tuple[int, int]], dict[tuple[int, int], str]]],
    ) -> None:
        """Tables of the constants that formulas read as a range, outside any table, with the
        row above as their header when it's all text."""
        for group in [e for e in self.entities if e.kind == "group"]:
            for sheet_index, area in group.fields["areas"]:
                r1, c1, r2, c2 = area
                if r1 == r2 and c1 == c2:
                    continue
                sheet = self.book.sheets[sheet_index]
                formulas, filled, _ = per_sheet[sheet_index]
                owner = self.owner[sheet_index]
                found = [p for p in self.cells_in(sheet, area)
                         if p not in owner and p not in formulas and p not in filled and sheet.cells[p].value is not None]
                if len(found) < 2:
                    continue
                labelled = all(left_label(sheet, p, set(found))[0] for p in found)
                if labelled and len(found) <= MAX_RANGE_INPUTS:
                    continue
                rows = [p[0] for p in found]
                cols = [p[1] for p in found]
                box = (min(rows), min(cols), max(rows), max(cols))
                above = [sheet.cells.get((box[0] - 1, c)) for c in range(box[1], box[3] + 1)]
                header = None
                if box[0] > 1 and all(cell is not None and cell.kind == "text" and not cell.formula for cell in above):
                    header = box[0] - 1
                columns = sorted({c for _, c in found})
                named = [(c, text_value(sheet.cells[(header, c)]) if header else formula.column_name(c)) for c in columns]
                self.table(sheet, (header or box[0], box[1], box[2], box[3]), header, (box[0], box[2]), named, "range", None)


def components(occupied: Collection[tuple[int, int]]) -> Iterator[list[tuple[int, int]]]:
    """The groups of cells that touch, by side."""
    seen = set()
    for start in sorted(occupied):
        if start in seen:
            continue
        seen.add(start)
        group, todo = [], [start]
        while todo:
            r, c = todo.pop()
            group.append((r, c))
            for near in ((r - 1, c), (r + 1, c), (r, c - 1), (r, c + 1)):
                if near in occupied and near not in seen:
                    seen.add(near)
                    todo.append(near)
        yield group


def block_rows(component: Iterable[tuple[int, int]]) -> dict[int, list[int]]:
    """A block's columns in each row: {row: [col]}."""
    rows: dict[int, list[int]] = {}
    for r, c in component:
        rows.setdefault(r, []).append(c)
    return rows


def with_row_labels(
    cells: Mapping[tuple[int, int], Cell],
    r: int,
    heads: list[int],
    periods: list[int] | None,
    is_text: Callable[[tuple[int, int]], bool],
) -> list[int]:
    """Header row `r`'s columns, `heads`, with the row labels' column first when the row holds
    periods across and the labels, text below it, have no heading above them."""
    label = min(heads) - 1
    if periods == heads and label >= 1 and (r, label) not in cells and is_text((r + 1, label)):
        heads = [label] + heads
    return heads


def column_kinds(
    cells: Mapping[tuple[int, int], Cell],
    formulas: dict[tuple[int, int], str],
    filled: set[tuple[int, int]],
    r: int,
    heads: list[int],
    order: list[int],
) -> tuple[dict[int, str], int]:
    """Each of header row `r`'s columns' kind, constant or formula, from its first cell below the
    header, and the table's last row, before an empty row or one where a column's kind changes.
    `order`: the block's rows, in order."""
    kinds: dict[int, str] = {}
    end = r
    for row in range(r + 1, order[-1] + 1):
        present = [c for c in heads if (row, c) in cells or (row, c) in formulas]
        if not present:
            break
        broken = False
        for c in present:
            kind = "formula" if (row, c) in formulas or (row, c) in filled else "constant"
            if kinds.setdefault(c, kind) != kind:
                broken = True
        if broken:
            break
        end = row
    return kinds, end


def unique_columns(columns: Iterable[tuple[int, str | None]]) -> list[tuple[int, str]]:
    """Columns' names, each unique, with a line break in one, such as an Excel table's or a header
    row's Total⏎Sales, as a space."""
    used, found = set(), []
    for col, name in columns:
        name = " ".join((name or "").split()) or formula.column_name(col)
        base, n = name, 2
        while name.upper() in used:
            name, n = f"{base}_{n}", n + 1
        used.add(name.upper())
        found.append((col, name))
    return found


def period_heads(
    cells: Mapping[tuple[int, int], Cell],
    row: int,
    heads: list[int],
    constant: Callable[[tuple[int, int]], bool],
) -> list[int] | None:
    """The columns of a header row that hold periods across, such as Item | 2022 | 2023 | 2024, or
    None. Periods are 2 or more whole years, evenly spaced, or dates, each later than the one
    before, and may follow one text cell, the row labels' heading."""
    first = cells[(row, heads[0])]
    found = heads[1:] if constant((row, heads[0])) and first.kind == "text" else heads
    if len(found) < 2 or not all(constant((row, c)) for c in found):
        return None
    values = [cells[(row, c)].value for c in found]
    kinds = {cells[(row, c)].kind for c in found}
    if kinds <= {"date", "datetime"}:
        moments = [v if isinstance(v, datetime.datetime) else datetime.datetime.combine(v, datetime.time()) for v in values]
        increasing = all(a < b for a, b in zip(moments, moments[1:]))
    elif kinds == {"number"} and all(not isinstance(v, bool) and float(v).is_integer() and 1900 <= v <= 2100 for v in values):
        steps = {b - a for a, b in zip(values, values[1:])}
        increasing = len(steps) == 1 and steps.pop() > 0
    else:
        return None
    return found if increasing else None
