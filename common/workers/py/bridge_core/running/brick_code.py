"""A temporary brick's code, which has no file: the file name its stack trace and its warnings show
for it, and the code objects compiled from it, which tell its own frames from those of other code
compiled as "<string>"."""

from __future__ import annotations

import types

from bridge_core.importer import compile_code


def brick_path(fn_name: str) -> str:
    """The file name a temporary brick's stack trace and warnings show, as the brick has no file."""
    return "/" + fn_name.replace(".", "/") + ".py"


def brick_code_objects(code: str) -> frozenset[types.CodeType]:
    """The code objects compiled from a temporary brick's code: its module's, and those of every function, class and
    lambda in it, at any depth. Code objects compare by what they hold, so a new compile of the same code matches."""
    found = set()
    pending = [compile_code(code)]
    while pending:
        current = pending.pop()
        found.add(current)
        pending.extend(const for const in current.co_consts if isinstance(const, types.CodeType))
    return frozenset(found)
