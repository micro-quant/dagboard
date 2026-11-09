"""What a Python expression's value is, as far as the code tells without running it: a literal's
value, and whether an expression gives a data frame or series, or a figure."""

from __future__ import annotations

import ast
import datetime
import json
import math
from typing import Any

from bridge_core.analysis.candidates import is_date
from bridge_core.analysis.names import root
from bridge_core.analysis.vocabulary import (
    CHART_METHODS,
    DATE_CALLS,
    DATE_PARSERS,
    FIGURE_FUNCTIONS,
    FRAME_FUNCTIONS,
    FRAME_INDEXERS,
    GROUPERS,
    ISO_DATE,
    REDUCERS,
    VALUE_ATTRIBUTES,
    VALUE_METHODS,
)

# The longest literal read as a value, in characters of its JSON

MAX_VALUE = 2048


class ValuesMixin:
    """The Walker's reading of values. It reads the names the code has bound so far, from the
    Walker's program, and resolves imports with the Walker's resolve."""

    def literal(self, node: ast.expr) -> tuple[Any, str] | None:
        """A literal's value as JSON and its type's name, or None for code that isn't one. Dates
        built from literals are ISO strings."""
        try:
            value, value_type = self._literal(node)
        except (ValueError, TypeError, OverflowError, RecursionError):
            return None
        if len(json.dumps(value, ensure_ascii=False)) > MAX_VALUE:
            return None
        return value, value_type

    def _literal(self, node: ast.expr) -> tuple[Any, str]:
        if isinstance(node, ast.Constant):
            value = node.value
            if isinstance(value, bool):
                return value, "bool"
            if isinstance(value, float) and not math.isfinite(value):
                raise ValueError("not JSON")
            if value is None or isinstance(value, (int, float, str)):
                return value, type(value).__name__
            raise ValueError("not JSON")
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)) and isinstance(node.operand, ast.Constant):
            value, value_type = self._literal(node.operand)
            if value_type not in ("int", "float"):
                raise ValueError("not a number")
            return (-value if isinstance(node.op, ast.USub) else value), value_type
        if isinstance(node, (ast.List, ast.Tuple, ast.Set)):
            values = [self._literal(e)[0] for e in node.elts]
            if isinstance(node, ast.Set):
                values = sorted(values, key=lambda v: json.dumps(v, sort_keys=True))
            return values, {ast.List: "list", ast.Tuple: "tuple", ast.Set: "set"}[type(node)]
        if isinstance(node, ast.Dict):
            if not all(isinstance(k, ast.Constant) and isinstance(k.value, str) for k in node.keys):
                raise ValueError("not JSON")
            return {k.value: self._literal(v)[0] for k, v in zip(node.keys, node.values)}, "dict"
        if isinstance(node, ast.Call):
            resolved = self.resolve(node.func)
            if resolved in DATE_CALLS and not node.keywords:
                numbers = [self._literal(a)[0] for a in node.args]
                if not all(isinstance(n, int) and not isinstance(n, bool) for n in numbers):
                    raise ValueError("not a date")
                kind = DATE_CALLS[resolved]
                made = datetime.date(*numbers) if kind == "date" else datetime.datetime(*numbers)
                return made.isoformat(), kind
            if resolved in DATE_PARSERS and len(node.args) == 1 and not node.keywords:
                text = self._literal(node.args[0])[0]
                if isinstance(text, str) and is_date(text):
                    return text, "date" if ISO_DATE.match(text) else "datetime"
        raise ValueError("not a literal")

    def frame_valued(self, node: ast.expr) -> bool:
        """Whether an expression gives a pandas data frame or series, as far as can be told."""
        if isinstance(node, ast.Name):
            return node.id in self.p.frames
        if isinstance(node, ast.Subscript):
            indexer = node.value
            if isinstance(indexer, ast.Attribute) and indexer.attr in FRAME_INDEXERS:
                # df.loc[...] and df.iloc[...] select a frame or series, as df[...] does
                return self.frame_valued(indexer.value)
            return self.frame_valued(indexer)
        if isinstance(node, ast.Attribute):
            return node.attr == "T" and self.frame_valued(node.value)
        if not isinstance(node, ast.Call):
            return False
        resolved = self.resolve(node.func)
        if resolved:
            return (
                resolved in FRAME_FUNCTIONS or resolved.startswith("pandas.read_")
                or resolved.startswith("plotly.express.data.")
            )
        func = node.func
        if not isinstance(func, ast.Attribute) or func.attr in VALUE_ATTRIBUTES:
            return False
        if func.attr in REDUCERS:
            return self.grouped(func.value)
        if func.attr in VALUE_METHODS or func.attr.startswith("to_") or func.attr in CHART_METHODS:
            return False
        return self.frame_valued(func.value)

    def grouped(self, node: ast.expr) -> bool:
        """Whether a reduction's receiver is a frame grouped, resampled or windowed first, as in
        df.groupby("k").sum(), which gives a frame."""
        while isinstance(node, (ast.Attribute, ast.Subscript, ast.Call)):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in GROUPERS:
                return self.frame_valued(node.func.value)
            node = node.func if isinstance(node, ast.Call) else node.value
        return False

    def figure_valued(self, node: ast.expr) -> bool:
        """Whether an expression gives a figure, axes or chart: a figure's, a chart's or an axes'
        call, or a method of one."""
        if not isinstance(node, ast.Call):
            return False
        if self.resolve(node.func) in FIGURE_FUNCTIONS or id(node) in self.charts:
            return True
        func = node.func
        return isinstance(func, ast.Attribute) and root(func) in self.p.figures and not self.resolve(func)
