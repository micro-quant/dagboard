"""Reads an Excel workbook's package, .xlsx or .xlsm, transitional or strict (ECMA-376), with the
standard library only and without evaluating anything: its sheets' cells with the values
Excel saved and their formulas, shared formulas moved to each cell, dates, merged cells, defined
names, tables, list validations and charts with their series' ranges. It bounds what it unpacks,
and refuses XML with a document type, which OOXML never has.

read() gives the workbook, and has_formulas() whether a worksheet's cell holds a formula, without
reading the cells' values. This module opens the package, reads the workbook's part and each
worksheet's rows as they're parsed, and holds the limits on a file's size and its cells, which
csvbook and the spreadsheet analysis apply too. The rest of the reader is beside it, and each
module imports only those above it in this list:

- workbook: what the reader gives, the workbook, its sheets, cells, tables, list validations,
  charts and defined names, and WorkbookError;
- ooxml: a part's XML, read by local names whatever its namespace, a string's text with its
  escapes decoded, and parsing that refuses a document type;
- package: the zip, read part by part within bounds, and the relationships between its parts;
- numformats: what a cell's number format shows, and the date and time of a serial number;
- worksheet: a cell's value from its XML, a list validation, and an Excel table's part;
- charts: the charts that a worksheet's or a chart sheet's drawings hold, and their series.

Callers import every name from here, so this module re-exports the names of those modules too.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from collections.abc import Iterator

from bridge_core.analysis import formula
from bridge_core.analysis.charts import read_chart, read_chartsheet, read_drawing, read_series
from bridge_core.analysis.numformats import (
    BUILTIN_DATES,
    BUILTIN_DATETIMES,
    BUILTIN_PERCENTS,
    BUILTIN_TIMES,
    FORMAT_NOISE,
    LAST_DAY,
    format_meaning,
    iso_value,
    number_value,
    read_formats,
    serial_date,
)
from bridge_core.analysis.ooxml import (
    ESCAPE,
    BytesReader,
    attr,
    check_xml,
    child,
    children,
    descendants,
    local,
    parse_xml,
    text_of,
    unescape,
)
from bridge_core.analysis.package import MAX_PART, MAX_UNPACKED, Package
from bridge_core.analysis.workbook import (
    Cell,
    Chart,
    Name,
    Series,
    Sheet,
    Table,
    Validation,
    Workbook,
    WorkbookError,
)
from bridge_core.analysis.worksheet import read_cell, read_table, read_validation

# What callers import from here: the names of the modules above, and this module's own.
__all__ = [
    "BUILTIN_DATES",
    "BUILTIN_DATETIMES",
    "BUILTIN_PERCENTS",
    "BUILTIN_TIMES",
    "BytesReader",
    "CELL_REF",
    "Cell",
    "Chart",
    "ESCAPE",
    "FORMAT_NOISE",
    "LAST_DAY",
    "MAX_CELLS",
    "MAX_PART",
    "MAX_SIZE",
    "MAX_UNPACKED",
    "Name",
    "OLE",
    "Package",
    "Series",
    "Sheet",
    "Table",
    "Validation",
    "Workbook",
    "WorkbookError",
    "attr",
    "check_xml",
    "child",
    "children",
    "column_of",
    "descendants",
    "fill_shared_formulas",
    "format_meaning",
    "formula",
    "has_formulas",
    "iso_value",
    "local",
    "note_formula",
    "number_value",
    "open_book",
    "parse_xml",
    "read",
    "read_cell",
    "read_chart",
    "read_chartsheet",
    "read_defined_names",
    "read_drawing",
    "read_formats",
    "read_linked_parts",
    "read_row",
    "read_series",
    "read_sheet",
    "read_strings",
    "read_table",
    "read_validation",
    "serial_date",
    "text_of",
    "unescape",
    "worksheets",
]

MAX_SIZE = 20 * 1024 * 1024
MAX_CELLS = 500_000
# The first bytes of an OLE compound file, which an .xls or a password-protected workbook is
OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"


def open_book(filename: str, data: bytes) -> tuple[Package, ET.Element, dict[str | None, tuple[str, str | None]]]:
    """The workbook's package, its main part's XML and that part's relationships. Raises
    WorkbookError for a file that isn't an Excel workbook that can be read."""
    data = bytes(data)
    if len(data) > MAX_SIZE:
        raise WorkbookError(f"{filename} is {len(data) / 2**20:.1f} MB, over the {MAX_SIZE // 2**20} MB a file can be")
    if data.startswith(OLE):
        raise WorkbookError(
            f"{filename} is an Excel 97-2003 workbook (.xls) or a password-protected one, which can't be read: "
            "save it from Excel as an Excel Workbook (.xlsx), without a password"
        )
    package = Package(filename, data)
    root_rels = package.rels("")
    main = next((target for kind, target in root_rels.values() if kind == "officeDocument" and target), None)
    if main is None or not package.has(main):
        if package.has("content.xml") or package.has("mimetype"):
            raise WorkbookError(f"{filename} is an OpenDocument spreadsheet, which can't be read: save it as .xlsx")
        raise WorkbookError(f"{filename} isn't an Excel workbook (.xlsx): its package has no workbook")
    if main.endswith(".bin"):
        raise WorkbookError(f"{filename} is a binary workbook (.xlsb), which can't be read: save it as .xlsx")
    workbook_xml = package.xml(main)
    if local(workbook_xml.tag) != "workbook":
        raise WorkbookError(f"{filename} isn't an Excel workbook (.xlsx): its main part isn't a workbook")
    return package, workbook_xml, package.rels(main)


def worksheets(
    package: Package,
    workbook_xml: ET.Element,
    rels: dict[str | None, tuple[str, str | None]],
) -> Iterator[tuple[ET.Element, str | None, str | None]]:
    """Each of the workbook's sheets, in order, as (its entry, its kind, its part or None)."""
    sheets = child(workbook_xml, "sheets")
    for entry in [] if sheets is None else children(sheets, "sheet"):
        kind, part = rels.get(attr(entry, "id"), (None, None))
        yield entry, kind, part if part is not None and package.has(part) else None


def read(filename: str, data: bytes) -> Workbook:
    """The workbook, from its name and bytes. Raises WorkbookError for a file it can't read."""
    package, workbook_xml, rels = open_book(filename, data)
    book = Workbook()
    properties = child(workbook_xml, "workbookPr")
    book.date1904 = properties is not None and attr(properties, "date1904", "0").lower() in ("1", "true")
    book.macros = any(kind == "vbaProject" for kind, _ in rels.values()) or any(p.endswith("vbaProject.bin") for p in package.parts)
    book.external_links = sum(1 for kind, _ in rels.values() if kind == "externalLink")
    strings = read_strings(package, next((t for k, t in rels.values() if k == "sharedStrings" and t), None))
    formats = read_formats(package, next((t for k, t in rels.values() if k == "styles" and t), None))
    entries = list(worksheets(package, workbook_xml, rels))
    if not entries:
        raise WorkbookError(f"{filename} has no sheets")
    count = 0
    for index, (entry, kind, part) in enumerate(entries):
        sheet = Sheet(entry.get("name") or f"Sheet{index + 1}", index, "chartsheet" if kind == "chartsheet" else "worksheet",
                      (entry.get("state") or "visible") == "visible")
        book.sheets.append(sheet)
        if part is None:
            continue
        if kind == "chartsheet":
            read_chartsheet(package, part, sheet)
        elif kind == "worksheet":
            count = read_sheet(package, part, sheet, strings, formats, book.date1904, count)
    read_defined_names(workbook_xml, book)
    return book


def read_defined_names(workbook_xml: ET.Element, book: Workbook) -> None:
    """Reads the workbook's defined names into the book, each local to its sheet or to none."""
    names = child(workbook_xml, "definedNames")
    for entry in [] if names is None else children(names, "definedName"):
        scope = entry.get("localSheetId")
        sheet = book.sheets[int(scope)].name if scope and scope.isdigit() and int(scope) < len(book.sheets) else None
        book.names.append(Name(entry.get("name") or "", sheet, (entry.text or "").strip(), entry.get("hidden") in ("1", "true")))


def read_strings(package: Package, part: str | None) -> list[str]:
    """The workbook's shared strings, which its cells refer to by index."""
    root = None if part is None else package.xml(part)
    return [] if root is None else [text_of(item) for item in children(root, "si")]


def has_formulas(filename: str, data: bytes) -> bool:
    """Whether a cell of one of the workbook's worksheets holds a formula, found without reading
    the cells' values, as a project's overview asks of a workbook it holds. Its rows are dropped
    once parsed, as read_sheet drops them. Raises WorkbookError for a file read() refuses too."""
    package, workbook_xml, rels = open_book(filename, data)
    for _, kind, part in worksheets(package, workbook_xml, rels):
        if kind != "worksheet" or part is None:
            continue
        xml = package.read(part)
        check_xml(filename, part, xml)
        open_: list[str] = []
        sheet_data = None
        try:
            for event, element in ET.iterparse(BytesReader(xml), events=("start", "end")):
                name = local(element.tag)
                if event == "start":
                    if name == "f" and open_[-1:] == ["c"]:
                        return True
                    if name == "sheetData":
                        sheet_data = element
                    open_.append(name)
                    continue
                open_.pop()
                if name == "row" and sheet_data is not None:
                    sheet_data.clear()
        except ET.ParseError as err:
            raise WorkbookError(f"{filename}'s part {part} isn't well-formed XML: {err}") from None
    return False


def read_sheet(
    package: Package,
    part: str,
    sheet: Sheet,
    strings: list[str],
    formats: list[str | None],
    date1904: bool,
    count: int,
) -> int:
    """Reads a worksheet's cells and what it links to; returns the workbook's cell count so far.
    Its rows are read as they're parsed, and dropped once read, so a large sheet's tree is never
    held whole."""
    data = package.read(part)
    if data is None:
        return count
    check_xml(package.filename, part, data)
    shared: dict[int, tuple[int, int, str]] = {}
    pending: list[tuple[int, int, int]] = []
    links = []
    sheet_data = None
    row_number = 0
    try:
        for event, element in ET.iterparse(BytesReader(data), events=("start", "end")):
            name = local(element.tag)
            if event == "start":
                if name == "sheetData":
                    sheet_data = element
                continue
            if name == "row":
                row_number = int(element.get("r")) if (element.get("r") or "").isdigit() else row_number + 1
                count = read_row(package.filename, element, row_number, sheet, strings, formats, date1904, count, shared, pending)
                if sheet_data is not None:
                    sheet_data.clear()
            elif name == "mergeCell":
                area = formula.parse_area(element.get("ref") or "")
                if area:
                    sheet.merged.append(area)
            elif name == "dataValidation":
                validation = read_validation(element)
                if validation:
                    sheet.validations.append(validation)
            elif name in ("tablePart", "drawing"):
                links.append((name, attr(element, "id")))
    except ET.ParseError as err:
        raise WorkbookError(f"{package.filename}'s part {part} isn't well-formed XML: {err}") from None
    fill_shared_formulas(sheet, shared, pending)
    read_linked_parts(package, part, sheet, links)
    return count


def fill_shared_formulas(sheet: Sheet, shared: dict[int, tuple[int, int, str]], pending: list[tuple[int, int, int]]) -> None:
    """Gives each cell that shares a formula, but holds none of its own, the formula of the cell
    that holds it, moved to the cell. It runs once the sheet's rows are read, since that cell may
    come after those that share its formula."""
    for row_number, col_number, index in pending:
        master = shared.get(index)
        cell = sheet.cells[(row_number, col_number)]
        if master is None:
            continue
        r0, c0, text = master
        cell.formula = formula.moved(text, row_number - r0, col_number - c0)
        cell.shared = (r0, c0, index)


def read_linked_parts(package: Package, part: str, sheet: Sheet, links: list[tuple[str, str | None]]) -> None:
    """Reads the tables and drawings the worksheet links to into the sheet, and notes its pivot
    tables and query tables, which the reader doesn't read."""
    rels = package.rels(part)
    for name, id in links:
        kind, target = rels.get(id, (None, None))
        if name == "tablePart" and kind == "table" and target:
            table = read_table(package, target)
            if table:
                sheet.tables.append(table)
        elif name == "drawing" and target:
            read_drawing(package, target, sheet)
    sheet.unread += [kind for kind, _ in rels.values() if kind in ("pivotTable", "queryTable")]


# A cell's own reference, and each column's number by its letters, as rows are read
CELL_REF = re.compile(r"([A-Za-z]{1,3})([0-9]{1,7})")
_columns = {}


def column_of(letters: str) -> int:
    """A column's number by its letters, such as 28 for AB, worked out once for each."""
    found = _columns.get(letters)
    if found is None:
        found = _columns[letters] = formula.column_number(letters)
    return found


def read_row(
    filename: str,
    row: ET.Element,
    row_number: int,
    sheet: Sheet,
    strings: list[str],
    formats: list[str | None],
    date1904: bool,
    count: int,
    shared: dict[int, tuple[int, int, str]],
    pending: list[tuple[int, int, int]],
) -> int:
    """Reads a row element's cells into the sheet; returns the workbook's cell count so far.
    Raises WorkbookError once the workbook has more than MAX_CELLS cells."""
    ns = row.tag[: row.tag.find("}") + 1]
    tags = (ns + "c", ns + "f", ns + "v", ns + "is")
    col_number = 0
    for c in row:
        if c.tag != tags[0]:
            continue
        ref = c.get("r")
        place = CELL_REF.fullmatch(ref) if ref else None
        if place is not None:
            row_number, col_number = int(place[2]), column_of(place[1])
        else:
            col_number += 1
        f = v = inline = None
        for part in c:
            if part.tag == tags[1]:
                f = part
            elif part.tag == tags[2]:
                v = part
            elif part.tag == tags[3]:
                inline = part
        cell = read_cell(c, f, v, inline, strings, formats, date1904)
        if cell is None:
            continue
        count += 1
        if count > MAX_CELLS:
            raise WorkbookError(f"{filename} has more than {MAX_CELLS:,} cells, which is more than can be read")
        sheet.cells[(row_number, col_number)] = cell
        if f is None:
            continue
        note_formula(f, cell, row_number, col_number, shared, pending)
    return count


def note_formula(
    f: ET.Element,
    cell: Cell,
    row_number: int,
    col_number: int,
    shared: dict[int, tuple[int, int, str]],
    pending: list[tuple[int, int, int]],
) -> None:
    """Notes a cell's formula when it reaches past the cell: the first cell of a shared formula in
    `shared`, by the formula's index, a cell that shares one in `pending`, and an array formula's
    area in the cell."""
    kind = f.get("t") or "normal"
    if kind == "shared" and (f.get("si") or "").isdigit():
        index = int(f.get("si"))
        if f.text:
            shared[index] = (row_number, col_number, f.text)
            cell.shared = (row_number, col_number, index)
        else:
            pending.append((row_number, col_number, index))
    elif kind == "array":
        cell.array = formula.parse_area(f.get("ref") or "") or (row_number, col_number, row_number, col_number)
