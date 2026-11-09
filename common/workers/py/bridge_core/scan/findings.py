"""A finding, as code-scan.json has it, the order findings sort in, and the unreadable finding of
code that doesn't parse or nests too deeply."""

from __future__ import annotations

import ast
from collections.abc import Iterable
from typing import Any

from bridge_core.analysis import TOO_DEEP, nesting_too_deep, too_deep


def finding(
    rule: str,
    name: str | None,
    line: int | None,
    column: int | None,
    message: str,
    hosts: Iterable[str] = (),
) -> dict[str, Any]:
    """A finding, as code-scan.json has it: its rule, the name it's about, where it is, from 1,
    its message and the hosts it names."""
    return {"rule": rule, "name": name, "line": line, "column": column, "message": message, "hosts": list(hosts)}


def place(found: dict[str, Any]) -> tuple[int, int]:
    """Where a finding is, to sort by: findings at one place keep the order they were found in."""
    return found["line"] or 0, found["column"] or 0


def parse(text: str) -> tuple[ast.Module | None, dict[str, Any] | None]:
    """The text's syntax tree, or the unreadable finding that says why there's none."""
    deep = nesting_too_deep(text)
    if not deep:
        try:
            tree = ast.parse(text)
        except SyntaxError as err:
            return None, finding("unreadable", None, err.lineno, err.offset, f"It doesn't parse, so it wasn't checked: {type(err).__name__}: {err.msg}")
        except (ValueError, UnicodeEncodeError) as err:
            return None, finding("unreadable", None, None, None, f"It doesn't parse, so it wasn't checked: {err}")
        except (RecursionError, MemoryError):
            deep = None, None
        else:
            deep = too_deep(tree, text)
            if not deep:
                return tree, None
    line, column = deep
    return None, finding("unreadable", None, line, column, f"{TOO_DEEP}, so it wasn't checked")
