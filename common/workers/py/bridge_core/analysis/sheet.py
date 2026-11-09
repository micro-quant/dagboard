"""Analyses an Excel workbook to convert into a dagboard, with no model and without
evaluating anything, from what xlsx.read gives.

analyze() splits each sheet into the parts a dagboard needs, and the analysis is what the AI reads:
- tables: constant cells under a header row, or an Excel table's, or that formulas read as a range,
  each kept as a CSV data file that the bricks read. The AI sees a table's columns and its first
  SAMPLE_ROWS rows only;
- inputs: the constant cells that formulas read, with their labels, a list validation's choices, and
  the defined names that hold a constant;
- formula groups: a formula filled down, across or over a block, as one group with its range, or a
  cell's own formula, with what each reads and what reads it;
- outputs: the groups nothing else reads, and what the charts draw;
- the values Excel saved for each group, as a sample with totals, to check the dagboard against;
- charts, defined names, each sheet's labels, and issues.

tables() gives each table's CSV, by the path of its data file, and read() a range's cells, with the
same withholding: past SAMPLE_ROWS, a table's rows and a group's values stay out.

This module holds the Model class, which splits the workbook into its parts and gives the
results, and the limits on what they hold. The code that finds the parts is beside it, and each
module imports only those above it in this list:

- cells: a cell's value as JSON and CSV write it, the text that labels a cell, and the type and
  summary of a run of values;
- parts: the parts, tables, inputs and formula groups, with their ids;
- references: the cells and areas that formulas, defined names and charts' series refer to;
- datatables: the tables: an Excel table's, those under a header row, and the ranges formulas read;
- groups: the formula groups, and the areas each reads;
- inputs: the constant cells that formulas read, and the defined names that hold a constant;
- links: what reads what, and what the charts draw;
- entries: each part's entry in the analysis, and a group's label.

Callers import every name from here, so this module re-exports the names of those modules too.
"""

from __future__ import annotations

import csv
import hashlib
import io
import posixpath
import re
from collections.abc import Iterable
from typing import TYPE_CHECKING, Any

from bridge_core.analysis import csvbook, formula, xlsx
from bridge_core.analysis.cells import (
    MAX_LABEL,
    SAMPLE_ROWS,
    above_label,
    clip,
    csv_value,
    heading_text,
    json_value,
    kind_of_values,
    label_of,
    left_label,
    summary,
    text_value,
    tidy,
)
from bridge_core.analysis.datatables import (
    MAX_RANGE_INPUTS,
    TablesMixin,
    components,
    period_heads,
    unique_columns,
)
from bridge_core.analysis.entries import MAX_LABELS, EntriesMixin
from bridge_core.analysis.groups import GroupsMixin
from bridge_core.analysis.inputs import InputsMixin
from bridge_core.analysis.links import LinksMixin
from bridge_core.analysis.parts import Entity, Group, TableEntity, entity_id, union
from bridge_core.analysis.references import MAX_SCAN, ReferencesMixin

if TYPE_CHECKING:
    from bridge_core.analysis.workbook import Name

# What callers import from here: the names of the modules above, and this module's own.
__all__ = [
    "EXTENSIONS",
    "Entity",
    "EntriesMixin",
    "Group",
    "GroupsMixin",
    "InputsMixin",
    "LinksMixin",
    "MAX_CHARTS",
    "MAX_GROUPS",
    "MAX_INPUTS",
    "MAX_LABEL",
    "MAX_LABELS",
    "MAX_RANGE_INPUTS",
    "MAX_READ",
    "MAX_SCAN",
    "MAX_TABLES",
    "Model",
    "ReferencesMixin",
    "SAFE_NAME",
    "SAMPLE_ROWS",
    "SCHEMA_VERSION",
    "TableEntity",
    "TablesMixin",
    "above_label",
    "analyze",
    "clip",
    "components",
    "csv_value",
    "csvbook",
    "entity_id",
    "format_of",
    "formula",
    "heading_text",
    "is_sheet",
    "is_workbook",
    "json_value",
    "kind_of_values",
    "label_of",
    "left_label",
    "model",
    "period_heads",
    "read",
    "summary",
    "tables",
    "text_value",
    "tidy",
    "union",
    "unique_columns",
    "xlsx",
]

SCHEMA_VERSION = 1
EXTENSIONS = (".xlsx", ".xlsm")
MAX_GROUPS = 1000
MAX_INPUTS = 500
MAX_TABLES = 200
MAX_CHARTS = 200
# The most cells read() gives at once
MAX_READ = 2000
SAFE_NAME = re.compile(r"[^\w .-]+")


def is_workbook(filename: str) -> bool:
    """Whether the file is an Excel workbook, by its extension: .xlsx or .xlsm."""
    return filename.lower().endswith(EXTENSIONS)


def is_sheet(filename: str) -> bool:
    """Whether the file reads as a workbook: an Excel workbook, or a CSV file, as one table."""
    return is_workbook(filename) or csvbook.is_csv(filename)


def format_of(filename: str) -> str:
    """The workbook's format, by its name's extension: csv, xlsm or xlsx."""
    lower = filename.lower()
    return "csv" if csvbook.is_csv(lower) else "xlsm" if lower.endswith(".xlsm") else "xlsx"


_cache = {}


def model(filename: str, data: bytes) -> Model:
    """The workbook's model, kept for the last file, since the AI reads it several times."""
    key = (filename, hashlib.sha256(data).hexdigest())
    if key not in _cache:
        _cache.clear()
        _cache[key] = Model(filename, data, key[1])
    return _cache[key]


def analyze(filename: str, data: bytes) -> dict[str, Any]:
    """The workbook's analysis, a dict valid against common/contracts/ai/sheet-analysis.json.
    Raises xlsx.WorkbookError for a file it can't read."""
    return model(filename, data).analysis()


def tables(filename: str, data: bytes) -> list[dict[str, str]]:
    """Each table's data file: [{path, text}], its CSV, by the path the analysis names."""
    return model(filename, data).files()


def read(filename: str, data: bytes, ranges: Iterable[str] | None = None) -> dict[str, Any]:
    """The cells of ranges such as Orders!A1:D20, a sheet's name, a defined name or a table's, or of
    every sheet when `ranges` is None: {file, cells: [{cell, type, value, formula}], withheld,
    truncated}. A table's rows past SAMPLE_ROWS and a group's cells past its first SAMPLE_ROWS are
    withheld. Raises xlsx.WorkbookError for a range the workbook doesn't have."""
    return model(filename, data).read(ranges)


class Model(ReferencesMixin, TablesMixin, GroupsMixin, InputsMixin, LinksMixin, EntriesMixin):
    """A workbook split into its parts, from xlsx.read, or csvbook.read for a CSV file, which gives
    its analysis, its tables' data files and the cells of its ranges. The mixins find the parts;
    the model holds what they share."""

    def __init__(self, filename: str, data: bytes, digest: str):
        self.filename = filename
        self.size = len(data)
        self.digest = digest
        self.book = csvbook.read(filename, data) if csvbook.is_csv(filename) else xlsx.read(filename, data)
        self.issues: list[dict[str, Any]] = []
        self.entities: list[Entity] = []
        # Per sheet: (row, col) -> the entity that holds the cell
        self.owner: list[dict[tuple[int, int], int]] = [dict() for _ in self.book.sheets]
        self.sheet_index = {sheet.name.upper(): sheet.index for sheet in self.book.sheets}
        self.tokens: dict[str, list[formula.Token]] = {}
        self.names: dict[tuple[str | None, str], tuple[Name, str, Any, list[formula.Token]]] = {}
        # A name that holds a constant: its input, by (scope, name in capitals)
        self.name_inputs: dict[tuple[str | None, str], int] = {}
        # Per sheet: (column, first row) -> the header text above a formula column
        self.header_labels: dict[int, dict[tuple[int, int], str]] = {}
        # Per sheet: the cells formulas read one by one, and the areas they read as ranges
        self.cell_reads: list[set[tuple[int, int]]] = [set() for _ in self.book.sheets]
        self.range_reads: list[list[tuple[int, int, int, int]]] = [[] for _ in self.book.sheets]
        self.chart_entries: list[dict[str, Any]] = []
        # The tables the analysis lists, in its order, which have data files
        self.listed_tables: list[TableEntity] = []
        self.split()

    def split(self) -> None:
        """Splits the workbook into its parts, each kind after those it needs: the defined names,
        what formulas read, the tables, the formula groups and the areas they read, the tables and
        inputs those areas hold, the links between the parts, and the charts."""
        book = self.book
        self.read_names()
        per_sheet = []
        for sheet in book.sheets:
            formulas, filled = self.formulas(sheet)
            templates = {}
            shared_templates: dict[int, str] = {}
            for (r, c), text in formulas.items():
                cell = sheet.cells[(r, c)]
                key = cell.shared[2] if cell.shared else None
                # The cells of a shared formula share its first cell's template
                if key is not None and key in shared_templates and cell.shared[:2] != (r, c):
                    templates[(r, c)] = shared_templates[key]
                    continue
                template = formula.template(self.tokens_of(text), r, c)
                templates[(r, c)] = template
                if key is not None and cell.shared[:2] == (r, c):
                    shared_templates[key] = template
            per_sheet.append((formulas, filled, templates))
        self.find_reads(per_sheet)
        # Tables first, since their cells are neither inputs nor labels
        for sheet, (formulas, filled, _) in zip(book.sheets, per_sheet):
            self.excel_tables(sheet, formulas)
            self.header_tables(sheet, formulas, filled)
        for sheet, (formulas, filled, templates) in zip(book.sheets, per_sheet):
            self.groups(sheet, formulas, templates)
        for group in [e for e in self.entities if e.kind == "group"]:
            group.fields["areas"] = self.group_areas(group)
        self.range_tables(per_sheet)
        self.inputs(per_sheet)
        self.link()
        self.charts()

    def add(self, entity: Entity) -> Entity:
        """Adds a part to the model, at the next index."""
        entity.index = len(self.entities)
        self.entities.append(entity)
        return entity

    def issue(self, code: str, message: str, ref: str | None) -> None:
        """Notes an issue, once."""
        if not any(i["code"] == code and i["ref"] == ref and i["message"] == message for i in self.issues):
            self.issues.append({"code": code, "message": message, "ref": ref})

    def analysis(self) -> dict[str, Any]:
        """The analysis, made on the first call."""
        if hasattr(self, "_analysis"):
            return self._analysis
        book = self.book
        # In the workbook's order: by sheet, then row and column, with names' inputs last
        order = sorted(self.entities, key=lambda e: (e.sheet is None, e.sheet or 0, e.area or (0, 0), e.id))
        tables = [e for e in order if e.kind == "table"]
        inputs = [e for e in order if e.kind == "input"]
        groups = [e for e in order if e.kind == "group"]
        self.paths(tables)
        self.listed_tables = tables[:MAX_TABLES]
        issues = self.workbook_issues(tables, inputs, groups)
        labels_used = {e.fields["label_at"] for e in inputs if e.fields.get("label_at")}
        for group in groups[:MAX_GROUPS]:
            sheet = book.sheets[group.sheet]
            table = None if group.table is None else self.entities[group.table]
            group.fields["label"], at = self.group_label(group, sheet, table)
            if at:
                labels_used.add((group.sheet, at))
        self._analysis: dict[str, Any] = {
            "schemaVersion": SCHEMA_VERSION,
            "source": {
                "kind": "workbook", "name": self.filename, "size": self.size, "sha256": self.digest,
                "format": format_of(self.filename), "date1904": book.date1904,
            },
            "sheets": [self.sheet_entry(sheet, labels_used) for sheet in book.sheets],
            "names": [self.name_entry(name, kind) for (name, kind, _, _) in self.names.values()],
            "tables": [self.table_entry(t) for t in self.listed_tables],
            "inputs": [self.input_entry(i) for i in inputs[:MAX_INPUTS]],
            "groups": [self.group_entry(g) for g in groups[:MAX_GROUPS]],
            "charts": self.chart_entries[:MAX_CHARTS],
            "issues": issues,
        }
        return self._analysis

    def workbook_issues(
        self,
        tables: list[TableEntity],
        inputs: list[Entity],
        groups: list[Group],
    ) -> list[dict[str, Any]]:
        """The analysis's issues: those found while splitting, then the workbook's macros, links to
        other workbooks, cells that hold errors, formulas with no value saved, and the parts past
        the limits."""
        book = self.book
        issues = list(self.issues)
        if book.macros:
            issues.insert(0, {"code": "macros", "message": f"{self.filename} has macros, which aren't read or run", "ref": None})
        if book.external_links:
            issues.append({"code": "external-link", "message": f"{self.filename} links to {book.external_links} other workbooks, whose values the conversion can't reach", "ref": None})
        errors = 0
        uncached = 0
        for sheet in book.sheets:
            for cell in sheet.cells.values():
                if cell.kind == "error":
                    errors += 1
                if cell.formula and cell.kind is None:
                    uncached += 1
        if errors:
            issues.append({"code": "errors", "message": f"{errors} cells hold errors, such as #N/A or #DIV/0!", "ref": None})
        if uncached:
            issues.append({
                "code": "no-saved-values",
                "message": f"{uncached} formula cells have no value saved, as when another program than Excel wrote the file, so they can't be checked",
                "ref": None,
            })
        for entity, kept in ((tables, MAX_TABLES), (inputs, MAX_INPUTS), (groups, MAX_GROUPS)):
            if len(entity) > kept:
                issues.append({
                    "code": "truncated",
                    "message": f"The workbook has {len(entity)} {entity[0].kind}s, and the analysis lists the first {kept}: read_sheet reads the rest by range",
                    "ref": None,
                })
        return issues

    def paths(self, tables: list[TableEntity]) -> None:
        """Names each table's data file after the workbook and the table, or its sheet, as
        `<workbook>/<table>.csv`, unique whatever the case."""
        # Named after the workbook, without its folders when it's a file of a project's zip
        stem = SAFE_NAME.sub("_", posixpath.basename(self.filename).rsplit(".", 1)[0]).strip(" .") or "workbook"
        used = set()
        sheets_tables: dict[int | None, int] = {}
        for table in tables:
            sheets_tables[table.sheet] = sheets_tables.get(table.sheet, 0) + 1
        for table in tables:
            sheet = self.book.sheets[table.sheet]
            name = table.name or (sheet.name if sheets_tables[table.sheet] == 1 else f"{sheet.name} {formula.area_name(*table.area)}")
            base = SAFE_NAME.sub("_", name).strip(" .") or "table"
            path, n = f"{stem}/{base}.csv", 2
            while path.upper() in used:
                path, n = f"{stem}/{base}_{n}.csv", n + 1
            used.add(path.upper())
            table.path = path

    def files(self) -> list[dict[str, str]]:
        """Each listed table's CSV, by its data file's path: [{path, text}]."""
        self.analysis()
        found = []
        for table in self.listed_tables:
            sheet = self.book.sheets[table.sheet]
            out = io.StringIO()
            writer = csv.writer(out, lineterminator="\n")
            writer.writerow([name for _, name in table.columns])
            for r in range(table.body[0], table.body[1] + 1):
                writer.writerow([csv_value(sheet.cells.get((r, col))) for col, _ in table.columns])
            found.append({"path": table.path, "text": out.getvalue()})
        return found

    def read(self, ranges: Iterable[str] | None) -> dict[str, Any]:
        """The cells of the ranges, as the module's read() gives them."""
        self.analysis()
        if ranges is None:
            ranges = [sheet.name for sheet in self.book.sheets]
        cells: list[dict[str, Any]]
        cells, withheld, truncated = [], 0, False
        for text in ranges:
            for sheet_index, area in self.read_areas(text):
                sheet = self.book.sheets[sheet_index]
                owner = self.owner[sheet_index]
                for place in sorted(self.cells_in(sheet, area)):
                    entity = self.entities[owner[place]] if place in owner else None
                    if entity is not None and self.withheld(entity, place):
                        withheld += 1
                        continue
                    if len(cells) >= MAX_READ:
                        truncated = True
                        break
                    cell = sheet.cells[place]
                    cells.append({
                        "cell": formula.sheet_prefix(sheet.name) + formula.cell_name(*place), "type": cell.kind,
                        "value": json_value(cell.value), "formula": None if not cell.formula else "=" + cell.formula,
                    })
        return {"file": self.filename, "cells": cells, "withheld": withheld, "truncated": truncated}

    def withheld(self, entity: Entity, place: tuple[int, int]) -> bool:
        """Whether read() withholds the part's cell: a table's rows past its first SAMPLE_ROWS,
        and a group's cells past its first SAMPLE_ROWS, down, or across for a group across."""
        if entity.kind == "table":
            return place[0] >= entity.body[0] + SAMPLE_ROWS
        if entity.kind == "group":
            r1, c1, _, _ = entity.area
            return (place[1] - c1 if entity.direction == "across" else place[0] - r1) >= SAMPLE_ROWS
        return False

    def read_areas(self, text: str) -> list[tuple[int, tuple[int, int, int, int]]]:
        """The areas a range's text names, as (sheet index, area): a sheet, an Excel table, a
        reference, which names its sheet in a workbook of several, or a defined name. Raises
        xlsx.WorkbookError for any other text."""
        text = text.strip()
        if text.upper() in self.sheet_index:
            index = self.sheet_index[text.upper()]
            sheet = self.book.sheets[index]
            if not sheet.cells:
                return []
            rows = [r for r, _ in sheet.cells]
            cols = [c for _, c in sheet.cells]
            return [(index, (min(rows), min(cols), max(rows), max(cols)))]
        for entity in self.entities:
            if entity.kind == "table" and entity.name and entity.name.upper() == text.upper():
                return [(entity.sheet, entity.area)]
        found = [t for t in self.tokens_of(text) if t.kind != "space"]
        areas = []
        if len(found) == 1 and found[0].kind == "ref":
            target = self.sheet_of(found[0].value.sheet, self.book.sheets[0])
            if found[0].value.sheet is None and len(self.book.sheets) > 1:
                raise xlsx.WorkbookError(f"name the sheet of {text}, such as {formula.sheet_prefix(self.book.sheets[0].name)}{text}")
            if target is not None:
                areas.append((target, found[0].value.area()))
        elif len(found) == 1 and found[0].kind == "name":
            entry = self.name(found[0].value, self.book.sheets[0].name)
            if entry:
                areas = self.name_areas(entry, self.book.sheets[0])
        if not areas:
            sheets = ", ".join(s.name for s in self.book.sheets)
            raise xlsx.WorkbookError(f"{self.filename} has no range {text}; its sheets are {sheets}")
        return areas
