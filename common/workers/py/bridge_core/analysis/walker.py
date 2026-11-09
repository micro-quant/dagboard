"""Walks one Python step's syntax tree in order, for the names it binds, uses and changes, and its
candidate parameters and outputs. The Walker reads names, expression statements and calls itself,
and the rest through its mixins: assignments.py for the statements that bind names, scopes.py for
imports and the bodies with their own scope, outputs.py for outputs, parameters.py for parameters
and values.py for values."""

from __future__ import annotations

import ast
from typing import TYPE_CHECKING, Any

from bridge_core.analysis import magics
from bridge_core.analysis.assignments import AssignmentsMixin
from bridge_core.analysis.names import dotted, root
from bridge_core.analysis.outputs import OutputsMixin
from bridge_core.analysis.parameters import ParametersMixin
from bridge_core.analysis.scopes import ScopesMixin
from bridge_core.analysis.values import ValuesMixin
from bridge_core.analysis.vocabulary import (
    BUILTINS,
    MUTATORS,
    PURE_METHODS,
    SHOW_METHODS,
    WRITER_METHODS,
)

if TYPE_CHECKING:
    from bridge_core.analysis.python import Program, Step

# The calls that install packages in Pyodide, as JupyterLite's notebooks do, given a requirement
# or a list of them
PYODIDE_INSTALLS = {"micropip.install", "piplite.install"}
# get_ipython()'s methods that run a shell command, as a script exported from a notebook writes `!`
SHELL_METHODS = {"system", "getoutput"}


class Walker(AssignmentsMixin, ScopesMixin, OutputsMixin, ParametersMixin, ValuesMixin, ast.NodeVisitor):
    """Walks one step's code in order, for the names it binds, uses and changes and the candidates it
    holds. Inside a function, class or lambda body (depth > 0), names belong to that body, so only
    candidates are read there."""

    def __init__(self, program: Program, step: Step, code: str, shows_table: bool, displays: bool, first: int = 1):
        self.p = program
        self.step = step
        self.code = code
        self.lines = code.split("\n")
        self.offset = first - 1
        self.shows_table = shows_table
        self.displays_result = displays
        self.local: set[str] = set()
        self.depth = 0
        self.scoped_aliases: list[dict[str, str]] = []
        self.handled: set[int] = set()  # ids of nodes already read as a parameter
        self.shown: set[int] = set()  # ids of calls already read as an output, or that show one
        self.charts: set[int] = set()  # ids of chart calls
        self.argv: dict[int, tuple[str, ast.expr | None]] = {}  # ids of the sys.argv[n] an assignment binds: the name, and the conversion
        self.type_parameters: set[int] = set()  # ids of the names in a generic class's bases that read its type parameters
        self.top: ast.stmt | None = None

    def run(self, tree: ast.Module) -> None:
        """Reads the step's statements in order, but for IPython's: its last statement, when it's an
        expression, may show its value."""
        for i, statement in enumerate(tree.body):
            self.top = statement
            if self.kernel_call(statement):
                continue
            if isinstance(statement, ast.Expr):
                self.expression_statement(statement, i == len(tree.body) - 1)
            else:
                self.visit(statement)

    # Names

    def load(self, name: str, node: ast.expr | ast.stmt) -> None:
        """Reads a name at the step's top level: a use of it and, for a function or class, a use of
        each global name it reads and a binding of each it binds, through the functions it names."""
        if self.depth:
            return
        reads, writes = self.p.closure(name) if name in self.p.functions else ((), ())
        self.use(name, node)
        for read in reads:
            self.use(read, node, via=name)
        for write in writes:
            self.store(write, node)

    def use(self, name: str, node: ast.expr | ast.stmt, via: str | None = None) -> None:
        """Records the step's first use of a name it hasn't bound itself."""
        if name not in self.local and name not in self.step.uses:
            self.step.uses[name] = (self.line(node), self.column(node), via)

    def store(self, name: str, node: ast.stmt | ast.expr | ast.excepthandler | ast.pattern) -> None:
        """Records a binding of a name at the step's top level, which forgets what the name was
        bound to before."""
        if self.depth:
            return
        self.local.add(name)
        self.step.defines.setdefault(name, self.line(node))
        self.p.bindings[name] = self.p.bindings.get(name, 0) + 1
        self.p.bound.add(name)
        self.p.aliases.pop(name, None)
        self.p.functions.pop(name, None)
        self.p.frames.discard(name)
        self.p.figures.discard(name)
        self.p.widgets.discard(name)
        self.p.classes.discard(name)
        self.p.instances.discard(name)

    def mutate(self, name: str | None, node: ast.expr) -> None:
        """Records a change to a name at the step's top level, unless it names an import or a
        builtin. A change to a name the step didn't bind is a use of it too."""
        if self.depth or name is None or self.alias(name) is not None or self.is_builtin(name):
            return
        self.p.mutated.add(name)
        if name in self.local:
            return
        self.use(name, node)
        self.step.mutates.setdefault(name, self.line(node))
        self.local.add(name)

    def alias(self, name: str) -> str | None:
        """The dotted path an imported name stands for, from the innermost scope that imports it, or
        None."""
        for aliases in reversed(self.scoped_aliases):
            if name in aliases:
                return aliases[name]
        return self.p.aliases.get(name)

    def is_builtin(self, name: str) -> bool:
        """Whether a name is a builtin's that no step has bound."""
        return name in BUILTINS and name not in self.local and name not in self.p.bound

    def resolve(self, node: ast.expr | None) -> str | None:
        """The dotted path a name or attribute chain names through an import, such as pandas.read_csv
        for pd.read_csv, or None."""
        path = dotted(node)
        if path is None:
            return None
        head, _, rest = path.partition(".")
        module = self.alias(head)
        if module is None:
            return None
        return f"{module}.{rest}" if rest else module

    def line(self, node: ast.stmt | ast.expr | ast.excepthandler | ast.pattern) -> int:
        """A node's line in its file, from 1."""
        return node.lineno + self.offset

    def column(self, node: ast.expr | ast.stmt) -> int:
        """A node's column from 1, in characters: the AST counts UTF-8 bytes from 0."""
        line = self.lines[node.lineno - 1] if node.lineno <= len(self.lines) else ""
        return len(line.encode("utf-8")[: node.col_offset].decode("utf-8", "ignore")) + 1

    def text(self, node: ast.expr) -> str:
        """A node's source on one line, cut to 200 characters, as an entry's call."""
        segment = ast.get_source_segment(self.code, node) or ast.unparse(node)
        segment = " ".join(segment.split())
        return segment if len(segment) <= 200 else segment[:199] + "…"

    # Statements

    def kernel_call(self, statement: ast.stmt) -> bool:
        """A statement that calls get_ipython() is IPython's, as a magic is: it's listed and not
        read, but the names it assigns are bound."""
        if self.is_builtin("get_ipython") and any(
            isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "get_ipython"
            for n in ast.walk(statement)
        ):
            text = " ".join(self.lines[statement.lineno - 1 : statement.end_lineno]).strip()
            self.step.magics.append({"line": self.line(statement), "kind": "kernel", "name": "get_ipython", "text": text})
            for node in ast.walk(statement):
                self.kernel_installs(node)
            if isinstance(statement, ast.Assign):
                for target in statement.targets:
                    for name in ast.walk(target):
                        if isinstance(name, ast.Name):
                            self.store(name.id, name)
            return True
        return False

    def kernel_installs(self, node: ast.AST) -> None:
        """Adds the packages that a call of get_ipython() installs, as a script exported from a
        notebook writes `!pip install a` and `%pip install a`: get_ipython().system("pip install a")
        and get_ipython().run_line_magic("pip", "install a")."""
        if not (
            isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
            and isinstance(node.func.value, ast.Call) and isinstance(node.func.value.func, ast.Name)
            and node.func.value.func.id == "get_ipython"
            and all(isinstance(a, ast.Constant) and isinstance(a.value, str) for a in node.args)
        ):
            return
        words = [a.value for a in node.args]
        if node.func.attr in SHELL_METHODS and len(words) == 1:
            command = words[0]
        elif node.func.attr == "run_line_magic" and len(words) == 2:
            command = " ".join(words)
        else:
            return
        self.add_packages(magics.installs(self.line(node), command))

    def pyodide_installs(self, node: ast.Call) -> None:
        """Adds the packages that micropip.install or piplite.install installs, given as a string
        or a list of strings, but not as a wheel's URL or path."""
        if self.resolve(node.func) not in PYODIDE_INSTALLS:
            return
        given = node.args[0] if node.args else next((k.value for k in node.keywords if k.arg == "requirements"), None)
        items = given.elts if isinstance(given, (ast.List, ast.Tuple)) else [given]
        packages = []
        for item in items:
            if not isinstance(item, ast.Constant) or not isinstance(item.value, str):
                continue
            spec = item.value.strip()
            if "/" not in spec and ":" not in spec and (match := magics.PACKAGE_NAME.match(spec)):
                packages.append({"name": match.group(0), "spec": spec, "manager": "pip", "line": self.line(node)})
        self.add_packages(packages)

    def add_packages(self, packages: list[dict[str, Any]]) -> None:
        """Adds packages the step installs to the program's, in the order found."""
        for package in packages:
            self.p.packages.append({**package, "step": self.step.id, "_index": self.step.index, "_seq": self.p.next()})

    def expression_statement(self, statement: ast.Expr, last: bool) -> None:
        """Reads an expression statement: a method call whose result is dropped changes its
        object, and a cell's last expression is an output when its value is shown."""
        value = statement.value
        self.visit(value)
        if isinstance(value, ast.Call) and self.drops_a_change(value, last and self.displays_result):
            self.mutate(root(value.func), value)
        elif last and self.displays_result and not self.suppressed(statement) and self.displays(value):
            kind = "table" if self.shows_table or self.frame_valued(value) else "value"
            self.output(value, kind, None, self.names_in([value]))

    def drops_a_change(self, call: ast.Call, last: bool) -> bool:
        """Whether a call, as a statement, changes the object whose method it calls. `last` says the
        step shows its value."""
        if not isinstance(call.func, ast.Attribute) or id(call) in self.shown:
            return False
        name = root(call.func)
        if name is None or self.alias(name) is not None or self.is_builtin(name):
            return False
        method = call.func.attr
        if method in SHOW_METHODS or method in WRITER_METHODS or method in PURE_METHODS:
            return False
        return method in MUTATORS or not last

    def visit_Name(self, node: ast.Name) -> None:
        """Reads a name, unless it reads a generic class's type parameter: a use of it, a binding of
        it, or, in a del, a use of it at the step's top level."""
        if id(node) in self.type_parameters:
            return
        if isinstance(node.ctx, ast.Load):
            self.load(node.id, node)
        elif isinstance(node.ctx, ast.Store):
            self.store(node.id, node)
        elif not self.depth:
            self.use(node.id, node)

    # Calls

    def visit_Call(self, node: ast.Call) -> None:
        """Reads a call: code it runs that the analysis can't follow, the output it is, the
        parameters it makes, and the change it makes to its object with inplace=True."""
        func = node.func
        if isinstance(func, ast.Name) and func.id in ("exec", "eval", "globals") and self.is_builtin(func.id):
            what = "globals() can read and bind any name" if func.id == "globals" else f"{func.id} runs code given as text"
            self.p.issue("dynamic-code", f"{what}, which the analysis can't follow", self.step.id, self.line(node), self.column(node))
        if not self.chart(node) and not self.printed(node) and not self.written(node):
            if isinstance(func, ast.Attribute) and func.attr in SHOW_METHODS:
                self.shown.add(id(node))
        self.reader(node)
        self.pyodide_installs(node)
        self.argument(node)
        self.urls(node)
        self.env_call(node)
        if id(node) not in self.handled and self.widget_class(node):
            self.widget(node, None)
        self.interact_call(node)
        if isinstance(func, ast.Attribute) and any(
            k.arg == "inplace" and isinstance(k.value, ast.Constant) and k.value.value is True for k in node.keywords
        ):
            self.mutate(root(func.value), node)
        self.generic_visit(node)
