"""The workbook's package: its zip, read part by part, with each part's size and the whole
package's bounded, and the relationships that link its parts."""

from __future__ import annotations

import posixpath
import zipfile
from typing import TYPE_CHECKING

from bridge_core.analysis.ooxml import BytesReader, children, parse_xml
from bridge_core.analysis.workbook import WorkbookError

if TYPE_CHECKING:
    import xml.etree.ElementTree as ET

# The most the package unpacks to, and the most of one part
MAX_UNPACKED = 512 * 1024 * 1024
MAX_PART = 256 * 1024 * 1024


class Package:
    """The workbook's zip, read part by part within the bounds."""

    def __init__(self, filename: str, data: bytes):
        self.filename = filename
        try:
            self.zip = zipfile.ZipFile(BytesReader(data))
        except (zipfile.BadZipFile, ValueError, EOFError):
            raise WorkbookError(f"{filename} isn't an Excel workbook (.xlsx): it isn't a zip package") from None
        self.parts = {}
        total = 0
        for info in self.zip.infolist():
            if info.flag_bits & 0x1:
                raise WorkbookError(f"{filename} is encrypted, so it can't be read: save it without a password")
            total += info.file_size
            self.parts[info.filename.lstrip("/")] = info
        if total > MAX_UNPACKED:
            raise WorkbookError(f"{filename} unpacks to {total / 2**20:.0f} MB, over the {MAX_UNPACKED // 2**20} MB a workbook can")

    def has(self, part: str) -> bool:
        """Whether the package holds the part, by its path without a leading /."""
        return part in self.parts

    def read(self, part: str) -> bytes | None:
        """The part's bytes, or None when there's no such part. Raises WorkbookError for a part
        over MAX_PART, or one that can't be unpacked or unpacks to more than its zip says."""
        info = self.parts.get(part)
        if info is None:
            return None
        if info.file_size > MAX_PART:
            raise WorkbookError(f"{self.filename}'s part {part} is {info.file_size / 2**20:.0f} MB, over the {MAX_PART // 2**20} MB one can be")
        try:
            data = self.zip.read(info)
        except (zipfile.BadZipFile, RuntimeError, ValueError, EOFError, NotImplementedError) as err:
            raise WorkbookError(f"{self.filename}'s part {part} can't be unpacked: {err}") from None
        if len(data) > info.file_size:
            raise WorkbookError(f"{self.filename}'s part {part} unpacks to more than its zip says")
        return data

    def xml(self, part: str) -> ET.Element | None:
        """A part's XML as an element tree, or None when there's no such part."""
        data = self.read(part)
        if data is None:
            return None
        return parse_xml(self.filename, part, data)

    def rels(self, part: str) -> dict[str | None, tuple[str, str | None]]:
        """A part's relationships: {id: (type's last word, target part or None for an external one)}."""
        folder, name = posixpath.split(part)
        root = self.xml(posixpath.join(folder, "_rels", name + ".rels"))
        found: dict[str | None, tuple[str, str | None]] = {}
        if root is None:
            return found
        for rel in children(root, "Relationship"):
            kind = (rel.get("Type") or "").rpartition("/")[2]
            target = rel.get("Target") or ""
            if rel.get("TargetMode") == "External":
                found[rel.get("Id")] = (kind, None)
            elif target.startswith("/"):
                found[rel.get("Id")] = (kind, target.lstrip("/"))
            else:
                found[rel.get("Id")] = (kind, posixpath.normpath(posixpath.join(folder, target)))
        return found
