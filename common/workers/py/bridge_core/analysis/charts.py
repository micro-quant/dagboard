"""How the workbook reader reads a sheet's charts: the drawings a worksheet or a chart sheet links
to, each chart's kind, title and anchor, and its series' references. A modern chart (chartEx) is
noted as a part it doesn't read."""

from __future__ import annotations

from typing import TYPE_CHECKING

from bridge_core.analysis.ooxml import attr, child, children, descendants, local
from bridge_core.analysis.workbook import Chart, Series

if TYPE_CHECKING:
    import xml.etree.ElementTree as ET

    from bridge_core.analysis.package import Package
    from bridge_core.analysis.workbook import Sheet


def read_chartsheet(package: Package, part: str, sheet: Sheet) -> None:
    """Reads the charts of a chart sheet's drawings into the sheet, with no anchor."""
    root = package.xml(part)
    if root is None:
        return
    rels = package.rels(part)
    for element in children(root, "drawing"):
        kind, target = rels.get(attr(element, "id"), (None, None))
        if target:
            read_drawing(package, target, sheet, anchored=False)


def read_drawing(package: Package, part: str, sheet: Sheet, anchored: bool = True) -> None:
    """Reads the charts of a drawing part into the sheet, each anchored at the cell of its top
    left corner when `anchored`, and notes its modern charts in the sheet's unread parts."""
    root = package.xml(part)
    if root is None:
        return
    rels = package.rels(part)
    for anchor in root:
        start = child(anchor, "from")
        place = None
        if anchored and start is not None:
            col, row = child(start, "col"), child(start, "row")
            if col is not None and row is not None and (col.text or "").isdigit() and (row.text or "").isdigit():
                place = (int(row.text) + 1, int(col.text) + 1)
        for element in anchor.iter():
            if local(element.tag) != "chart":
                continue
            kind, target = rels.get(attr(element, "id"), (None, None))
            if kind == "chart" and target:
                chart = read_chart(package, target, place)
                if chart:
                    sheet.charts.append(chart)
            elif kind == "chartEx":
                sheet.unread.append("chartEx")


def read_chart(package: Package, part: str, anchor: tuple[int, int] | None) -> Chart | None:
    """The chart in a chart part, or None when it has no plot: its kind, combo when its plots
    differ, its title, and its series."""
    root = package.xml(part)
    if root is None:
        return None
    chart = child(root, "chart")
    if chart is None:
        return None
    title = child(chart, "title")
    title_text = None
    if title is not None:
        title_text = "".join(t.text or "" for t in descendants(title, "t")).strip() or None
    plot = child(chart, "plotArea")
    kinds, series = [], []
    for element in [] if plot is None else plot:
        name = local(element.tag)
        if not name.endswith("Chart"):
            continue
        kind = name[: -len("Chart")].replace("3D", "").lower()
        if kind == "bar":
            direction = child(element, "barDir")
            kind = "column" if direction is None or direction.get("val") != "bar" else "bar"
        kinds.append(kind)
        for ser in children(element, "ser"):
            series.append(read_series(ser))
    if not kinds:
        return None
    return Chart(kinds[0] if len(set(kinds)) == 1 else "combo", title_text, series, anchor)


def read_series(ser: ET.Element) -> Series:
    """A ser element's series: its saved name, and the references of its name, categories (or a
    scatter chart's x values) and values (or its y values)."""
    def reference(name: str) -> str | None:
        found = child(ser, name)
        if found is None:
            return None
        f = next(iter(descendants(found, "f")), None)
        return None if f is None else (f.text or "").strip() or None

    tx = child(ser, "tx")
    name = None
    if tx is not None:
        value = child(tx, "v")
        name = None if value is None else value.text
    return Series(name, reference("tx"), reference("cat") or reference("xVal"), reference("val") or reference("yVal"))
