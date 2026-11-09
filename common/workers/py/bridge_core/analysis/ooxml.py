"""How the workbook reader reads a part's XML: elements and attributes by their local names,
whatever their namespace, which strict OOXML changes; the text of a string, with its escapes
decoded; and parsing that refuses a document type, which OOXML never has."""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET

from bridge_core.analysis.workbook import WorkbookError

# A character OOXML writes as an escape in its text (ST_Xstring), such as _x000a_ for a line break
# in a table's column name; _x005F_ is an underscore, which keeps a literal _x0041_ as written
ESCAPE = re.compile(r"_x([0-9A-Fa-f]{4})_")


def local(tag: str) -> str:
    """An element's or attribute's name without its namespace, which strict OOXML changes."""
    return tag.rpartition("}")[2]


def attr(element: ET.Element, name: str, default: str | None = None) -> str | None:
    """An attribute by its local name, whatever its namespace."""
    value = element.get(name)
    if value is not None:
        return value
    for key, value in element.attrib.items():
        if local(key) == name:
            return value
    return default


def children(element: ET.Element, name: str) -> list[ET.Element]:
    """The element's children with this local name."""
    return [child for child in element if local(child.tag) == name]


def child(element: ET.Element, name: str) -> ET.Element | None:
    """The element's first child with this local name, or None."""
    return next((c for c in element if local(c.tag) == name), None)


def descendants(element: ET.Element, name: str) -> list[ET.Element]:
    """The element and the elements under it with this local name, in document order."""
    return [e for e in element.iter() if local(e.tag) == name]


def unescape(text: str) -> str:
    """Text with its _xHHHH_ escapes decoded, two that make a surrogate pair as their one character."""
    if "_x" not in text:
        return text
    decoded = ESCAPE.sub(lambda m: chr(int(m.group(1), 16)), text)
    return decoded.encode("utf-16", "surrogatepass").decode("utf-16", "replace")


def text_of(element: ET.Element | None) -> str:
    """The text of a string item or an inline string: its t, or its runs' t, without phonetic runs."""
    if element is None:
        return ""
    direct = child(element, "t")
    if direct is not None:
        return unescape(direct.text or "")
    return unescape("".join((child(run, "t").text or "") for run in children(element, "r") if child(run, "t") is not None))


class BytesReader:
    """A seekable read-only file over bytes, as zipfile needs, without copying them."""

    def __init__(self, data: bytes):
        self.data = memoryview(data)
        self.at = 0

    def read(self, n: int | None = -1) -> bytes:
        """Up to n bytes from where it's at, or all the rest for None or a negative n."""
        end = len(self.data) if n is None or n < 0 else min(len(self.data), self.at + n)
        chunk = bytes(self.data[self.at : end])
        self.at = end
        return chunk

    def seek(self, offset: int, whence: int = 0) -> int:
        """Moves to the offset from the start, where it's at or the end, by `whence`; returns where it's at."""
        self.at = offset if whence == 0 else self.at + offset if whence == 1 else len(self.data) + offset
        return self.at

    def tell(self) -> int:
        """Where it's at, from the start."""
        return self.at

    def seekable(self) -> bool:
        """Whether it can seek, which it always can."""
        return True


def check_xml(filename: str, part: str, data: bytes) -> None:
    """Raises WorkbookError for a part whose XML declares a document type or an entity."""
    if b"<!DOCTYPE" in data[:4096] or b"<!ENTITY" in data:
        raise WorkbookError(f"{filename}'s part {part} declares a document type, which a workbook never has")


def parse_xml(filename: str, part: str, data: bytes) -> ET.Element:
    """The part's XML as an element tree. Raises WorkbookError for XML that declares a document
    type or isn't well-formed."""
    check_xml(filename, part, data)
    try:
        return ET.fromstring(data)
    except ET.ParseError as err:
        raise WorkbookError(f"{filename}'s part {part} isn't well-formed XML: {err}") from None
