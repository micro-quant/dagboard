"""How the workbook reader reads what a worksheet holds: a cell's value and kind from its XML, a
list validation, and an Excel table's part."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from bridge_core.analysis import formula
from bridge_core.analysis.numformats import iso_value, number_value
from bridge_core.analysis.ooxml import child, children, local, text_of, unescape
from bridge_core.analysis.workbook import Cell, Table, Validation

if TYPE_CHECKING:
    import xml.etree.ElementTree as ET

    from bridge_core.analysis.package import Package


def read_cell(
    c: ET.Element,
    f: ET.Element | None,
    v: ET.Element | None,
    inline: ET.Element | None,
    strings: list[str],
    formats: list[str | None],
    date1904: bool,
) -> Cell | None:
    """The cell of a c element, from its f, v and is children, or None for one with neither a value
    nor a formula. Its style's number format, from `formats`, tells a date or a percent."""
    kind: str | None = c.get("t") or "n"
    style = c.get("s")
    meaning = None
    if style is not None and style.isdigit():
        index = int(style)
        meaning = formats[index] if index < len(formats) else None
    formula_text = f.text if f is not None and f.text else None
    value: Any
    if kind == "inlineStr":
        value, kind = text_of(inline), "text"
    elif v is None or v.text is None:
        if f is None:
            return None
        value, kind = None, None
    else:
        text = v.text
        if kind == "s":
            index = int(text) if text.strip().isdigit() else -1
            value, kind = (strings[index] if 0 <= index < len(strings) else ""), "text"
        elif kind == "str":
            value, kind = unescape(text), "text"
        elif kind == "b":
            value, kind = text.strip() in ("1", "true"), "boolean"
        elif kind == "e":
            value, kind = text.strip(), "error"
        elif kind == "d":
            value, kind = iso_value(text.strip())
        else:
            value, kind, meaning = number_value(text.strip(), meaning, date1904)
    return Cell(value, kind, formula_text, meaning if kind == "number" else None)


def read_validation(element: ET.Element) -> Validation | None:
    """A dataValidation element's list validation, or None for another kind or one with no areas
    or no choices."""
    if (element.get("type") or "") != "list":
        return None
    sqref = element.get("sqref")
    if sqref is None:
        found = child(element, "sqref")
        sqref = "" if found is None else found.text or ""
    areas = [a for a in (formula.parse_area(part) for part in sqref.split()) if a]
    first = child(element, "formula1")
    if first is None or not areas:
        return None
    inner = child(first, "f")
    text = ((inner.text if inner is not None else first.text) or "").strip()
    if text.startswith('"') and text.endswith('"') and len(text) >= 2:
        return Validation(areas, [option.strip() for option in text[1:-1].split(",")], None)
    return Validation(areas, None, text)


def read_table(package: Package, part: str) -> Table | None:
    """The Excel table in a table part, or None when the part isn't one or has no area."""
    root = package.xml(part)
    if root is None or local(root.tag) != "table":
        return None
    area = formula.parse_area(root.get("ref") or "")
    if area is None:
        return None
    columns = []
    found = child(root, "tableColumns")
    for column in [] if found is None else children(found, "tableColumn"):
        calculated = child(column, "calculatedColumnFormula")
        columns.append((unescape(column.get("name") or ""), None if calculated is None else (calculated.text or "").strip() or None))
    header = int(root.get("headerRowCount") or 1) if (root.get("headerRowCount") or "1").isdigit() else 1
    totals = int(root.get("totalsRowCount") or 0) if (root.get("totalsRowCount") or "0").isdigit() else 0
    return Table(root.get("displayName") or root.get("name") or "", area, header, totals, columns)
