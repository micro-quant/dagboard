"""How the spreadsheet analysis reads formulas: their tokens, the sheets, cells and areas their
references reach, directly or through defined names, and the defined names themselves."""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

from bridge_core.analysis import formula, xlsx

if TYPE_CHECKING:
    from bridge_core.analysis.workbook import Name, Sheet

# The largest area whose cells are looked up one by one; larger ones are matched against each part
MAX_SCAN = 5000


class ReferencesMixin:
    """The model's reading of formulas and defined names. It reads the model's book, and fills its
    tokens, names, cell_reads and range_reads."""

    def tokens_of(self, text: str) -> list[formula.Token]:
        """The formula's tokens, read once for each text."""
        found = self.tokens.get(text)
        if found is None:
            found = self.tokens[text] = formula.tokens(text)
        return found

    def formulas(self, sheet: Sheet) -> tuple[dict[tuple[int, int], str], set[tuple[int, int]]]:
        """The sheet's formula cells, (row, col) -> its formula, with each array's first cell, and
        the cells an array fills, which hold its values only."""
        filled: set[tuple[int, int]]
        found, filled = {}, set()
        for place, cell in sheet.cells.items():
            if cell.formula:
                found[place] = cell.formula
            if cell.array:
                r1, c1, r2, c2 = cell.array
                if (r2 - r1 + 1) * (c2 - c1 + 1) <= xlsx.MAX_CELLS:
                    filled.update((r, c) for r in range(r1, r2 + 1) for c in range(c1, c2 + 1) if (r, c) != place)
        return found, filled

    def find_reads(
        self,
        per_sheet: Sequence[tuple[dict[tuple[int, int], str], set[tuple[int, int]], dict[tuple[int, int], str]]],
    ) -> None:
        """Notes, for each sheet, the cells that formulas read one by one and the areas they read as
        ranges, through references and defined names."""
        for sheet, (formulas, _, _) in zip(self.book.sheets, per_sheet):
            for text in set(formulas.values()):
                for token in self.tokens_of(text):
                    areas = []
                    if token.kind == "ref" and not token.value.external:
                        target = self.sheet_of(token.value.sheet, sheet)
                        if target is not None:
                            areas.append((target, token.value.area()))
                    elif token.kind == "name":
                        entry = self.name(token.value, sheet.name)
                        if entry is not None:
                            areas = self.name_areas(entry, sheet)
                    for target, (r1, c1, r2, c2) in areas:
                        if r1 == r2 and c1 == c2:
                            self.cell_reads[target].add((r1, c1))
                        else:
                            self.range_reads[target].append((r1, c1, r2, c2))

    def read_one_by_one(self, sheet_index: int, area: tuple[int, int, int, int]) -> bool:
        """Whether formulas read the area's cells one by one, and never as a range."""
        r1, c1, r2, c2 = area
        if any(a[0] <= r2 and r1 <= a[2] and a[1] <= c2 and c1 <= a[3] for a in self.range_reads[sheet_index]):
            return False
        return any(r1 <= r <= r2 and c1 <= c <= c2 for r, c in self.cell_reads[sheet_index])

    def read_names(self) -> None:
        """Reads the workbook's defined names, but hidden and built-in ones, as a range, a constant,
        an error or a formula, by (sheet in capitals, or None for the workbook's, name in capitals)."""
        for name in self.book.names:
            if name.hidden or name.name.upper().startswith("_XLNM."):
                continue
            found = self.tokens_of(name.text)
            meaningful = [t for t in found if t.kind != "space"]
            kind = "formula"
            value = None
            if len(meaningful) == 1 and meaningful[0].kind in ("ref",):
                kind = "range"
            elif len(meaningful) == 1 and meaningful[0].kind in ("number", "string", "bool"):
                kind, value = "constant", meaningful[0].value
            elif len(meaningful) == 2 and meaningful[0].text == "-" and meaningful[1].kind == "number":
                kind, value = "constant", -meaningful[1].value
            elif any(t.kind == "error" for t in meaningful) and len(meaningful) == 1:
                kind = "error"
            if isinstance(value, float) and value.is_integer():
                value = int(value)
            self.names[(name.sheet.upper() if name.sheet else None, name.name.upper())] = (name, kind, value, found)

    def name(self, upper: str, sheet: str) -> tuple[Name, str, Any, list[formula.Token]] | None:
        """The defined name `upper`, in capitals, as a formula on the sheet named `sheet` reads it:
        the sheet's own first, then the workbook's. None when there's neither."""
        return self.names.get((sheet.upper(), upper)) or self.names.get((None, upper))

    def sheet_of(self, name: str | None, sheet: Sheet) -> int | None:
        """The index of the sheet a reference names, or of the first of a range of sheets, or
        `sheet`'s own when it names none. None for a sheet the workbook doesn't have."""
        if name is None:
            return sheet.index
        if ":" in name:
            name = name.split(":")[0]
        return self.sheet_index.get(name.upper())

    def name_areas(
        self,
        entry: tuple[Name, str, Any, list[formula.Token]],
        sheet: Sheet,
        depth: int = 0,
    ) -> list[tuple[int, tuple[int, int, int, int]]]:
        """The areas a defined name refers to, through the names it reads, a few levels deep, as
        (sheet index, area). A constant or an error refers to none."""
        name, kind, _, found = entry
        if kind in ("constant", "error") or depth > 5:
            return []
        areas = []
        for token in found:
            if token.kind == "ref" and not token.value.external:
                target = self.sheet_of(token.value.sheet or name.sheet, sheet)
                if target is not None:
                    areas.append((target, token.value.area()))
            elif token.kind == "name":
                inner = self.name(token.value, name.sheet or sheet.name)
                if inner is not None:
                    areas += self.name_areas(inner, sheet, depth + 1)
        return areas

    def ref_areas(self, text: str | None, sheet: Sheet) -> list[tuple[int, tuple[int, int, int, int]]]:
        """The areas a chart's reference reaches, as (sheet index, area), with or without its
        parentheses, and through defined names."""
        if not text:
            return []
        areas = []
        for token in self.tokens_of(text.strip("()")):
            if token.kind == "ref" and not token.value.external:
                target = self.sheet_of(token.value.sheet, sheet)
                if target is not None:
                    areas.append((target, token.value.area()))
            elif token.kind == "name":
                entry = self.name(token.value, sheet.name)
                if entry:
                    areas += self.name_areas(entry, sheet)
        return areas

    def cells_in(self, sheet: Sheet, area: tuple[int, int, int, int]) -> list[tuple[int, int]]:
        """The sheet's cells inside an area, found the cheaper way."""
        r1, c1, r2, c2 = area
        if (r2 - r1 + 1) * (c2 - c1 + 1) <= MAX_SCAN:
            return [(r, c) for r in range(r1, r2 + 1) for c in range(c1, c2 + 1) if (r, c) in sheet.cells]
        return [(r, c) for (r, c) in sheet.cells if r1 <= r <= r2 and c1 <= c <= c2]
