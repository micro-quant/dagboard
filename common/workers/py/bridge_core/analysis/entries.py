"""The entries of the spreadsheet analysis: a sheet's, a defined name's, a table's, an input's and a
formula group's, each as the schema has it, and a group's label."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from bridge_core.analysis import formula
from bridge_core.analysis.cells import (
    SAMPLE_ROWS,
    above_label,
    clip,
    json_value,
    kind_of_values,
    label_of,
    left_label,
    summary,
    text_value,
)

if TYPE_CHECKING:
    from bridge_core.analysis.parts import Entity, Group, TableEntity
    from bridge_core.analysis.workbook import Name, Sheet

MAX_LABELS = 200


class EntriesMixin:
    """The model's entries for its parts, once the links are made. They read the parts, their owner
    and the model's names."""

    def sheet_entry(self, sheet: Sheet, labels_used: set[tuple[int, tuple[int, int]]]) -> dict[str, Any]:
        """A sheet's entry in the analysis: its size, its parts, its merged areas, and the text
        cells that are neither in a part nor a part's label, at most MAX_LABELS of them."""
        owner = self.owner[sheet.index]
        formulas = sum(1 for cell in sheet.cells.values() if cell.formula)
        areas = sorted((e for e in self.entities if e.sheet == sheet.index), key=lambda e: (e.area[0], e.area[1]))
        labels = []
        for (r, c), cell in sorted(sheet.cells.items()):
            if cell.kind == "text" and not cell.formula and (r, c) not in owner and (sheet.index, (r, c)) not in labels_used:
                labels.append({"cell": formula.cell_name(r, c), "text": clip(cell.value)})
                if len(labels) >= MAX_LABELS:
                    break
        rows = [r for r, _ in sheet.cells]
        cols = [c for _, c in sheet.cells]
        return {
            "name": sheet.name, "index": sheet.index, "kind": sheet.kind, "visible": sheet.visible,
            "dimension": formula.area_name(min(rows), min(cols), max(rows), max(cols)) if rows else None,
            "cells": len(sheet.cells), "formulas": formulas, "parts": [e.id for e in areas],
            "labels": labels, "merged": [formula.area_name(*a) for a in sheet.merged[:MAX_LABELS]],
        }

    def name_entry(self, name: Name, kind: str) -> dict[str, Any]:
        """A defined name's entry in the analysis, with the part it refers to: a constant's
        input, or the one part that a range reaches."""
        target = None
        if kind == "constant":
            index = self.name_inputs.get((name.sheet.upper() if name.sheet else None, name.name.upper()))
            target = None if index is None else self.entities[index].id
        elif kind == "range":
            for sheet_index, area in self.name_areas((name, kind, None, self.tokens_of(name.text)), self.book.sheets[0]):
                found = self.reached(sheet_index, area)
                if len(found) == 1:
                    target = found[0][0].id
        return {"name": name.name, "sheet": name.sheet, "refersTo": name.text, "kind": kind, "target": target}

    def table_entry(self, table: TableEntity) -> dict[str, Any]:
        """A table's entry in the analysis: its columns, with their types, and its first
        SAMPLE_ROWS rows."""
        sheet = self.book.sheets[table.sheet]
        rows = table.body[1] - table.body[0] + 1
        columns = []
        for col, name in table.columns:
            values = [sheet.cells.get((r, col)) for r in range(table.body[0], table.body[1] + 1)]
            columns.append({
                "name": name, "column": formula.column_name(col), "type": kind_of_values(values),
                "empty": sum(1 for v in values if v is None or v.value is None),
            })
        sample = [
            [json_value(sheet.cells[(r, col)].value) if (r, col) in sheet.cells else None for col, _ in table.columns]
            for r in range(table.body[0], min(table.body[1], table.body[0] + SAMPLE_ROWS - 1) + 1)
        ]
        return {
            "id": table.id, "name": table.name, "sheet": sheet.name, "range": formula.area_name(*table.area),
            "header": None if table.header is None else formula.area_name(table.header, table.area[1], table.header, table.area[3]),
            "origin": table.origin, "rows": rows, "columns": columns, "dataFile": table.path, "sample": sample,
            "readBy": sorted(table.read_by), "charts": sorted(set(table.fields.get("charts", []))),
        }

    def input_entry(self, entity: Entity) -> dict[str, Any]:
        """An input's entry in the analysis."""
        cell = entity.fields["cell_value"]
        return {
            "id": entity.id, "sheet": None if entity.sheet is None else self.book.sheets[entity.sheet].name,
            "cell": entity.fields["cell"], "label": entity.fields["label"],
            "type": "choice" if entity.fields["options"] else cell.kind, "format": cell.format,
            "value": json_value(cell.value), "options": entity.fields["options"], "names": entity.fields["names"],
            "readBy": sorted(entity.read_by),
        }

    def group_entry(self, group: Group) -> dict[str, Any]:
        """A formula group's entry in the analysis: its formula, what it reads and what reads
        it, and its saved values, a single cell's value or a summary of its cells'."""
        sheet = self.book.sheets[group.sheet]
        r1, c1, r2, c2 = group.area
        values = [sheet.cells[(r, c)] for r in range(r1, r2 + 1) for c in range(c1, c2 + 1) if (r, c) in sheet.cells]
        reads = []
        for index, columns in sorted(group.reads.items()):
            entity = self.entities[index]
            reads.append({"id": entity.id, "kind": entity.kind, "columns": sorted(columns) if entity.kind == "table" else None})
        single = group.direction == "single"
        first = sheet.cells.get(group.first)
        table = None if group.table is None else self.entities[group.table]
        return {
            "id": group.id, "sheet": sheet.name, "range": formula.area_name(*group.area), "direction": group.direction,
            "cells": group.cells, "formula": "=" + "".join(t.text for t in group.tokens),
            "label": group.fields.get("label"), "table": None if table is None else table.id,
            "functions": group.fields["functions"], "names": group.fields["names"], "type": kind_of_values(values),
            "reads": reads, "readBy": sorted(group.read_by),
            "charts": sorted(set(group.fields.get("charts", []))),
            "output": not group.read_by or bool(group.fields.get("charts")),
            "value": json_value(first.value) if single and first is not None else None,
            "values": None if single else summary(values),
        }

    def group_label(
        self,
        group: Group,
        sheet: Sheet,
        table: TableEntity | None,
    ) -> tuple[str | None, tuple[int, int] | None]:
        """The group's label, and the cell it's in, or None for a table's column name."""
        r1, c1, r2, c2 = group.area
        if table is not None and table.header is not None:
            names = table.fields.get("names") or {}
            head = names.get(c1) or text_value(sheet.cells.get((table.header, c1)))
            if head:
                return clip(head), None
        header = self.header_labels.get(group.sheet, {}).get((c1, r1))
        if header:
            return clip(header), None
        taken = self.owner[group.sheet]
        if group.direction in ("down", "block"):
            found = above_label(sheet, (r1, c1), taken)
            return found if found[0] else left_label(sheet, (r1, c1), taken)
        return label_of(sheet, (r1, c1), taken)
