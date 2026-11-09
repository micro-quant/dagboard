"""The outputs of a Python step: the charts it draws, what it prints and displays, the files it
writes, and the value its last expression shows."""

from __future__ import annotations

import ast
from collections.abc import Container, Sequence
from typing import Any

from bridge_core.analysis.names import root
from bridge_core.analysis.vocabulary import (
    CHART_METHODS,
    CHART_MODULES,
    PANDAS_KINDS,
    PATH_KEYWORDS,
    PLOTLY_FIGURES,
    PLOTLY_TRACES,
    PLOTTING,
    READER_FUNCTIONS,
    WRITER_FUNCTIONS,
    WRITER_METHODS,
)


class OutputsMixin:
    """The Walker's reading of outputs, which it adds to the Walker's program. A call read as an
    output goes in the Walker's `shown`, so it isn't read as a change or as another output."""

    def suppressed(self, statement: ast.Expr) -> bool:
        """Whether a semicolon after the cell's last expression hides its result, as IPython does."""
        line = self.lines[statement.end_lineno - 1]
        rest = line.encode("utf-8")[statement.end_col_offset :].decode("utf-8", "ignore")
        return rest.lstrip().startswith(";")

    def displays(self, value: ast.expr) -> bool:
        """Whether a cell's last expression shows a value: not a literal, an await or a yield, a call
        already read as an output or a parameter, or an expression on a plotting module, ipywidgets, a
        figure or a widget."""
        if isinstance(value, (ast.Constant, ast.Await, ast.Yield, ast.YieldFrom)) or id(value) in self.shown:
            return False
        if id(value) in self.handled:
            return False
        name = root(value)
        if name is None:
            return True
        module = self.alias(name)
        if module is not None and module.split(".")[0] in PLOTTING + ("ipywidgets",):
            return False
        return name not in self.p.figures and name not in self.p.widgets

    def output(
        self,
        node: ast.expr,
        kind: str,
        call: str | None,
        names: list[str],
        chart: str | None = None,
        path: str | None = None,
    ) -> None:
        """Adds an output of the step, at the node's line."""
        self.p.outputs.append({
            "step": self.step.id, "line": self.line(node), "kind": kind, "call": call, "names": names, "chart": chart,
            "path": path, "_index": self.step.index, "_seq": self.p.next(),
        })

    def names_in(self, nodes: Sequence[ast.expr], skip: Container[int] = ()) -> list[str]:
        """The variables that expressions show: the names they read, but for modules, functions,
        figures, builtins and their own comprehensions' and lambdas' names."""
        own, found = set(), []
        for node in nodes:
            for child in ast.walk(node):
                if isinstance(child, ast.Name) and not isinstance(child.ctx, ast.Load):
                    own.add(child.id)
                elif isinstance(child, ast.arg):
                    own.add(child.arg)
        for node in nodes:
            for child in ast.walk(node):
                if not isinstance(child, ast.Name) or not isinstance(child.ctx, ast.Load) or id(child) in skip:
                    continue
                name = child.id
                if (
                    name in own or name in found or self.alias(name) is not None or self.is_builtin(name)
                    or name in self.p.functions or name in self.p.figures
                ):
                    continue
                found.append(name)
        return found

    def chart(self, node: ast.Call) -> bool:
        """Reads a call that draws a chart as an output, and says whether it is one: a plotting module's
        function, a plotly trace, or a plotting method of an object, not of a module or of an instance
        of a class the code defines."""
        func = node.func
        kind, resolved = self.chart_kind(node, func)
        if not kind:
            return False
        names = self.chart_names(node, func, resolved)
        self.output(node, "chart", self.text(func), names, chart=kind)
        self.shown.add(id(node))
        self.charts.add(id(node))
        return True

    def chart_kind(self, node: ast.Call, func: ast.expr) -> tuple[str | None, str | None]:
        """The kind of chart a call draws, such as line or bar, or None, and what its function
        resolves to: by the plotting module's function, the plotly trace, or the plotting method."""
        kind = None
        resolved = self.resolve(func)
        if resolved:
            module, _, name = resolved.rpartition(".")
            table = CHART_MODULES.get(module)
            if table and name in table:
                kind = table[name]
                if isinstance(kind, dict):
                    kind = kind.get(self.keyword_literal(node, "kind"), "other")
            elif module in ("plotly.graph_objects", "plotly.graph_objs") and name[:1].isupper() and name not in PLOTLY_FIGURES:
                kind = self.plotly_trace(node, name)
        elif isinstance(func, ast.Attribute) and (root(func) is None or self.alias(root(func)) is None) and root(func) not in self.p.instances:
            # A method of an object, but for one of a class the code defines
            owner = func.value
            if isinstance(owner, ast.Attribute) and owner.attr == "plot" and func.attr in PANDAS_KINDS:
                kind = PANDAS_KINDS[func.attr]
            elif func.attr == "plot":
                given = self.keyword_literal(node, "kind")
                kind = PANDAS_KINDS.get(given, "other") if given else "line"
            elif func.attr in CHART_METHODS:
                kind = CHART_METHODS[func.attr]
        return kind, resolved

    def plotly_trace(self, node: ast.Call, name: str) -> str | None:
        """The kind of chart a plotly trace draws, by its class `name`. A Scatter draws a line unless
        its literal mode leaves out lines."""
        kind = PLOTLY_TRACES.get(name, "other")
        if name in ("Scatter", "Scattergl"):
            mode = self.keyword_literal(node, "mode")
            kind = "scatter" if isinstance(mode, str) and "lines" not in mode else "line"
        return kind

    def chart_names(self, node: ast.Call, func: ast.expr, resolved: str | None) -> list[str]:
        """The variables a chart shows: those its arguments read, and, for a method of an object,
        those its object reads."""
        receiver = []
        if isinstance(func, ast.Attribute) and not resolved:
            receiver = [func.value]
        names = self.names_in([*receiver, *node.args, *(k.value for k in node.keywords)])
        return names

    def keyword_literal(self, node: ast.Call, name: str) -> Any:
        """The constant value of a call's keyword argument `name`, or None."""
        for keyword in node.keywords:
            if keyword.arg == name and isinstance(keyword.value, ast.Constant):
                return keyword.value.value
        return None

    def printed(self, node: ast.Call) -> bool:
        """Reads a call of print or display as an output, and says whether it is one. A display of
        only figures and widgets adds no output."""
        func = node.func
        if isinstance(func, ast.Name) and func.id == "print" and self.is_builtin("print"):
            self.output(node, "print", "print", self.names_in([*node.args, *(k.value for k in node.keywords)]))
        elif (isinstance(func, ast.Name) and func.id == "display" and self.is_builtin("display")) or self.resolve(func) in (
            "IPython.display.display", "IPython.core.display.display",
        ):
            shown = [a for a in node.args if not (isinstance(a, ast.Name) and (a.id in self.p.figures or a.id in self.p.widgets))]
            if shown:
                table = any(self.frame_valued(a) for a in shown)
                self.output(node, "table" if table else "value", self.text(func), self.names_in(shown))
        else:
            return False
        self.shown.add(id(node))
        return True

    def written(self, node: ast.Call) -> bool:
        """Reads a call that writes a file as an output, with its path when that's a literal, and says
        whether it is one: open in a mode that writes, a writer function, or a writer method such as
        to_csv or write_text."""
        func = node.func
        resolved = self.resolve(func)
        path = None
        if isinstance(func, ast.Name) and func.id == "open" and self.is_builtin("open"):
            mode = node.args[1] if len(node.args) > 1 else next((k.value for k in node.keywords if k.arg == "mode"), None)
            if not (isinstance(mode, ast.Constant) and isinstance(mode.value, str) and set(mode.value) & set("wax+")):
                return False
            path = self.path_argument(node)
            names = []
        elif resolved in WRITER_FUNCTIONS:
            path = self.path_argument(node)
            names = self.names_in([*node.args[1:], *(k.value for k in node.keywords)], skip={id(path)})
        elif isinstance(func, ast.Attribute) and not resolved and func.attr in (*WRITER_METHODS, "write_text", "write_bytes"):
            if func.attr in ("write_text", "write_bytes"):
                owner = func.value
                path = owner.args[0] if isinstance(owner, ast.Call) and owner.args and self.resolve(owner.func) in READER_FUNCTIONS else None
            else:
                path = self.path_argument(node)
                if path is None:
                    return False
            names = self.names_in([func.value, *(a for a in node.args if a is not path)])
        else:
            return False
        literal = path.value if isinstance(path, ast.Constant) and isinstance(path.value, str) else None
        if path is not None:
            self.handled.add(id(path))
        self.output(node, "file", self.text(func), names, path=literal)
        self.shown.add(id(node))
        return True

    def path_argument(self, node: ast.Call) -> ast.expr | None:
        """The argument a reader or writer takes as its path: its first positional argument, else
        the value of a keyword that names a path, or None."""
        if node.args:
            return node.args[0]
        return next((k.value for k in node.keywords if k.arg in PATH_KEYWORDS), None)
