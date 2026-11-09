"""How the spreadsheet analysis links a workbook's parts: what each formula group reads and what
reads it, which parts each chart draws, and the issues of the functions groups call and of what a
sheet holds that isn't read."""

from __future__ import annotations

from typing import TYPE_CHECKING

from bridge_core.analysis import formula
from bridge_core.analysis.cells import json_value
from bridge_core.analysis.references import MAX_SCAN

if TYPE_CHECKING:
    from bridge_core.analysis.parts import Entity
    from bridge_core.analysis.workbook import Sheet


class LinksMixin:
    """The model's links between its parts, once they're all found. It fills each part's reads and
    read_by, and the model's chart_entries, and notes issues with the model's issue."""

    def link(self) -> None:
        """Links each group to the parts it reads, and each part to the groups that read it, and
        notes the functions each group calls, with an issue for the volatile ones."""
        for group in [e for e in self.entities if e.kind == "group"]:
            for sheet_index, area in group.fields["areas"]:
                for entity, columns in self.reached(sheet_index, area):
                    group.reads.setdefault(entity.index, set()).update(columns)
                    if entity is not group:
                        entity.read_by.add(group.id)
            for name in group.fields["names"]:
                entry = self.name(name.upper(), self.book.sheets[group.sheet].name)
                if entry and entry[1] == "constant":
                    scope = entry[0].sheet.upper() if entry[0].sheet else None
                    index = self.name_inputs.get((scope, name.upper()))
                    if index is not None:
                        group.reads.setdefault(index, set())
                        self.entities[index].read_by.add(group.id)
            functions = formula.functions(group.tokens)
            group.fields["functions"] = functions
            volatile = [f for f in functions if f in formula.VOLATILE]
            if volatile:
                self.issue("volatile", f"{group.id} calls {', '.join(volatile)}, whose values change on their own, so it can't be checked against the sheet", group.id)

    def reached(self, sheet_index: int, area: tuple[int, int, int, int]) -> list[tuple[Entity, set[str]]]:
        """The entities an area reaches, each with the table columns it reaches, by name."""
        owner = self.owner[sheet_index]
        r1, c1, r2, c2 = area
        found: dict[int, set[str]] = {}
        if (r2 - r1 + 1) * (c2 - c1 + 1) <= MAX_SCAN:
            places = ((r, c) for r in range(r1, r2 + 1) for c in range(c1, c2 + 1))
            for place in places:
                index = owner.get(place)
                if index is not None:
                    entity = self.entities[index]
                    columns = found.setdefault(index, set())
                    if entity.kind == "table" and entity.header != place[0]:
                        columns.update(n for c, n in entity.columns if c == place[1])
        else:
            for entity in self.entities:
                if entity.sheet != sheet_index or entity.area is None:
                    continue
                er1, ec1, er2, ec2 = entity.area
                if er1 <= r2 and r1 <= er2 and ec1 <= c2 and c1 <= ec2:
                    columns = found.setdefault(entity.index, set())
                    if entity.kind == "table":
                        columns.update(n for c, n in entity.columns if c1 <= c <= c2)
        return [(self.entities[index], columns) for index, columns in found.items()]

    def charts(self) -> None:
        """Lists each sheet's charts, with the parts their series draw, and notes the parts of a
        sheet that aren't read: newer kinds of chart, pivot tables and tables a query fills."""
        for sheet in self.book.sheets:
            for n, chart in enumerate(sheet.charts, start=1):
                series = []
                for s in chart.series:
                    reads = set()
                    for text in (s.categories, s.values):
                        for sheet_index, area in self.ref_areas(text, sheet):
                            for entity, _ in self.reached(sheet_index, area):
                                reads.add(entity.id)
                                entity.fields.setdefault("charts", []).append(f"{sheet.name}/chart{n}")
                    series.append({
                        "name": s.name if s.name is not None else self.ref_text(s.name_ref, sheet),
                        "categories": s.categories, "values": s.values, "reads": sorted(reads),
                    })
                self.chart_entries.append({
                    "id": f"{sheet.name}/chart{n}", "sheet": sheet.name,
                    "anchor": None if chart.anchor is None else formula.cell_name(*chart.anchor),
                    "type": chart.kind, "title": chart.title, "series": series,
                })
            for kind in sheet.unread:
                if kind == "chartEx":
                    self.issue("unsupported-chart", f"{sheet.name} has a chart of a newer kind, such as a histogram or a waterfall, which isn't read", None)
                elif kind == "pivotTable":
                    self.issue("pivot-table", f"{sheet.name} has a pivot table, which isn't read: its cells are read as values", None)
                elif kind == "queryTable":
                    self.issue("query", f"{sheet.name} has a table that a query fills, which isn't read: its cells are read as values", None)

    def ref_text(self, text: str | None, sheet: Sheet) -> str | None:
        """The text a series' name refers to, as the sheet saved it."""
        for sheet_index, area in self.ref_areas(text, sheet):
            cell = self.book.sheets[sheet_index].cells.get(area[:2])
            if cell is not None and cell.value is not None:
                return str(json_value(cell.value))
        return None
