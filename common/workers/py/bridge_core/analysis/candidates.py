"""The candidate parameters of Python code: an entry for one, and the input a literal value could
become."""

from __future__ import annotations

import datetime
from typing import TYPE_CHECKING, Any

from bridge_core.analysis.vocabulary import ISO_DATE, ISO_DATETIME

if TYPE_CHECKING:
    from bridge_core.analysis.python import Step


def parameter(
    step: Step,
    kind: str,
    name: str | None,
    line: int,
    call: str | None,
    value: Any,
    value_type: str | None,
    candidate: str | None,
    options: dict[str, Any] | None,
    seq: int,
) -> dict[str, Any]:
    """A candidate parameter's entry: its name, step, line, kind, call, literal value and its type,
    the input it could become and its options, with the step's index and the order it was found in
    as private keys, for sorting, that strip takes out."""
    return {
        "name": name, "step": step.id, "line": line, "kind": kind, "call": call, "value": value,
        "valueType": value_type, "input": candidate, "options": options, "_index": step.index, "_seq": seq,
    }


def strip(entry: dict[str, Any]) -> dict[str, Any]:
    """An entry without its private keys, those that start with _."""
    return {k: v for k, v in entry.items() if not k.startswith("_")}


def input_for(value: Any, value_type: str | None) -> str | None:
    """The neutral input a literal could become, or None."""
    if value_type == "bool":
        return "boolean"
    if value_type == "int":
        return "integer"
    if value_type == "float":
        return "number"
    if value_type in ("date", "datetime"):
        return "date"
    if value_type == "str":
        return "date" if is_date(value) else "text"
    if value_type in ("list", "tuple", "set") and value:
        if len(value) == 2 and all(isinstance(v, str) and is_date(v) for v in value):
            return "date-range"
        if all(isinstance(v, str) for v in value):
            return "multi-choice"
    return None


def is_date(text: str) -> bool:
    """Whether text is an ISO date, or date and time, of a real day."""
    if not (ISO_DATE.match(text) or ISO_DATETIME.match(text)):
        return False
    try:
        datetime.date.fromisoformat(text[:10])
    except ValueError:
        return False
    return True
