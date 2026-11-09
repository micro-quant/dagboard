"""How the spreadsheet analysis finds a workbook's inputs: the constant cells that formulas read,
with their labels and a list validation's choices, and the defined names that hold a constant."""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING

from bridge_core.analysis import formula, xlsx
from bridge_core.analysis.cells import json_value, label_of
from bridge_core.analysis.parts import Entity, entity_id
from bridge_core.analysis.references import MAX_SCAN

if TYPE_CHECKING:
    from bridge_core.analysis.workbook import Sheet


class InputsMixin:
    """The model's finding of inputs, once the tables and the groups' areas are found. It adds each
    input with the model's add and makes it the owner of its cell, and keeps those of defined names
    in the model's name_inputs."""

    def inputs(
        self,
        per_sheet: Sequence[tuple[dict[tuple[int, int], str], set[tuple[int, int]], dict[tuple[int, int], str]]],
    ) -> None:
        """Adds an input for each constant cell that groups read, outside the tables and groups,
        with its label, a list validation's choices and the defined names that refer to it alone,
        and then one for each defined name that holds a constant."""
        read: dict[tuple[int, tuple[int, int]], set[int]] = {}
        for group in [e for e in self.entities if e.kind == "group"]:
            for sheet_index, area in group.fields["areas"]:
                sheet = self.book.sheets[sheet_index]
                formulas, filled, _ = per_sheet[sheet_index]
                owner = self.owner[sheet_index]
                for place in self.cells_in(sheet, area):
                    if place in owner or place in formulas or place in filled or sheet.cells[place].value is None:
                        continue
                    read.setdefault((sheet_index, place), set()).add(group.index)
        names_of: dict[tuple[int, tuple[int, int]], list[str]] = {}
        for (scope, _), (name, kind, value, found) in self.names.items():
            if kind == "range":
                ref = next(t for t in found if t.kind == "ref").value
                target = self.sheet_of(ref.sheet or name.sheet, self.book.sheets[0])
                area = ref.area()
                if target is not None and area[0] == area[2] and area[1] == area[3]:
                    names_of.setdefault((target, (area[0], area[1])), []).append(name.name)
        # Inputs side by side aren't each other's labels
        candidates = [set(self.owner[i]) for i in range(len(self.book.sheets))]
        for sheet_index, place in read:
            candidates[sheet_index].add(place)
        for (sheet_index, place), readers in sorted(read.items()):
            sheet = self.book.sheets[sheet_index]
            cell = sheet.cells[place]
            entity = self.add(Entity("input", entity_id(sheet.name, place + place), sheet_index, place + place))
            self.owner[sheet_index][place] = entity.index
            options = None
            for validation in sheet.validations:
                if any(a[0] <= place[0] <= a[2] and a[1] <= place[1] <= a[3] for a in validation.areas):
                    options = validation.options if validation.options is not None else self.options_from(validation.source, sheet)
            label, label_at = label_of(sheet, place, candidates[sheet_index])
            entity.fields.update(
                cell=formula.cell_name(*place), label=label, label_at=label_at and (sheet_index, label_at), cell_value=cell,
                options=options, names=sorted(names_of.get((sheet_index, place), [])),
            )
        # A name that holds a constant is an input too
        for (scope, upper), (name, kind, value, _) in sorted(self.names.items(), key=lambda item: (item[0][0] or "", item[0][1])):
            if kind != "constant":
                continue
            entity = self.add(Entity("input", name.name if scope is None else f"{formula.sheet_prefix(name.sheet)}{name.name}", None, None))
            kind_of = "boolean" if isinstance(value, bool) else "text" if isinstance(value, str) else "number"
            entity.fields.update(cell=None, label=name.name, label_at=None, cell_value=xlsx.Cell(value, kind_of), options=None, names=[name.name])
            self.name_inputs[(scope, upper)] = entity.index

    def options_from(self, source: str | None, sheet: Sheet) -> list[str] | None:
        """A list validation's choices from the cells it names, as text."""
        if not source:
            return None
        areas = []
        for token in self.tokens_of(source):
            if token.kind == "ref" and not token.value.external:
                target = self.sheet_of(token.value.sheet, sheet)
                if target is not None:
                    areas.append((target, token.value.area()))
            elif token.kind == "name":
                entry = self.name(token.value, sheet.name)
                if entry:
                    areas += self.name_areas(entry, sheet)
        options = []
        for target, area in areas:
            if (area[2] - area[0] + 1) * (area[3] - area[1] + 1) > MAX_SCAN:
                return None
            target_sheet = self.book.sheets[target]
            for place in self.cells_in(target_sheet, area):
                value = target_sheet.cells[place].value
                if value is not None:
                    options.append(str(json_value(value)))
        return options or None
