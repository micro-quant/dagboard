"""The file an analysis reads, the file itself or a member of a project's zip, and the error that
refuses a file the analysis can't read."""

from __future__ import annotations

from bridge_core.analysis import project


class AnalysisError(Exception):
    """The file can't be analysed. The message says why, for the user."""


def member_of(filename: str, data: bytes, member: str | None) -> tuple[str, bytes]:
    """The file to read, its name and bytes: the file itself, or the one at `member` in its zip."""
    if member is None:
        return filename, bytes(data)
    if not filename.lower().endswith(".zip"):
        raise AnalysisError(f"{filename} isn't a zip (.zip), so it has no file {member}")
    try:
        return project.member(filename, data, member)
    except project.ProjectError as err:
        raise AnalysisError(str(err)) from None
