"""One Python module as a dagboard's bricks and its layout, read without running any of it, and
written back: build_from_module's module format.

A module holds imports, constants, helper functions and classes, and functions marked `@brick`,
then the dagboard, a call a line: each call of a brick is a function node, each call of a widget
imported from `dagboard` is a widget node, and `tab(...)` groups widgets in a tab. A name the calls
assign stands for its node's value, a brick's name alone for its call with no arguments, and
`x.key` for the output `key` of a brick that returns a TypedDict.

split_module gives each brick's code as a brick module, whose entry point is `handle`, with the
imports, constants and helpers it reads and its parameters' defaults as its input_fixtures; and the
dagboard's plan: its nodes, each with its line in the module, and its tabs. It refuses a module with
a line that can't become a node, such as a loop, or a call of a function that is neither a brick
nor a widget, naming each such line and what the module may hold. Which widgets there are, and
what their arguments mean, is the plan's reader's: it only reads that they come from `dagboard`.

join_module writes a module back from bricks' code and a plan of the same shape, so a dagboard
built from a module can be changed as one: the bricks' imports and definitions once, each brick as
a function marked `@brick`, then a call a line, a node used once written where it's used.
"""

from __future__ import annotations

import ast
import json
import math
import re
from keyword import iskeyword
from typing import Any

from bridge_core.analysis.files import AnalysisError
from bridge_core.analysis.names import summarize
from bridge_core.analysis.nesting import TOO_DEEP, nesting_too_deep
from bridge_core.analysis.readcode import decode

# The module the format's names come from, and the two that aren't widgets
DAGBOARD = "dagboard"
BRICK = "brick"
TAB = "tab"

# What a module may hold, which every refusal ends with
ACCEPTS = (
    "build_from_module takes a module of imports, constants, helper functions and classes, and "
    "functions marked @brick, then the dagboard, a call a line: calls of the bricks, of the inputs "
    "and outputs imported from dagboard, and tab(...), each assigned to a name or not. Anything "
    "else, such as a loop or a call of another function, goes inside a brick."
)

# What a top-level statement is, for a refusal
STATEMENTS = {
    ast.For: "a for loop",
    ast.AsyncFor: "a for loop",
    ast.While: "a while loop",
    ast.If: "an if statement",
    ast.With: "a with block",
    ast.AsyncWith: "a with block",
    ast.Try: "a try statement",
    ast.TryStar: "a try statement",
    ast.Match: "a match statement",
    ast.Delete: "a del statement",
    ast.Global: "a global statement",
    ast.Nonlocal: "a nonlocal statement",
    ast.Assert: "an assert",
    ast.Raise: "a raise statement",
    ast.Return: "a return statement",
}

# A line break as Python's tokenizer reads one, so that line numbers match the syntax tree's
LINE_BREAK = re.compile(r"\r\n|\r|\n")
# The longest line of the dagboard's calls that join_module writes on one line
MAX_LINE = 100


class _Failed:
    """A value that failed to read, whose failure is already reported."""


FAILED = _Failed()


class _Definition:
    """A top-level statement that a brick may need: an import, a constant, a helper, or a brick
    itself, with the names it binds and those it reads."""

    def __init__(self, stmt: ast.stmt, binds: set[str], reads: set[str], kind: str):
        self.stmt = stmt
        self.binds = binds
        self.reads = reads
        self.kind = kind


class _Brick:
    """A function marked @brick: its definition, parameters and outputs."""

    def __init__(self, definition: _Definition, node: ast.FunctionDef):
        self.definition = definition
        self.node = node
        self.name = node.name


def split_module(filename: str, data: bytes) -> dict[str, Any]:
    """The bricks and the dagboard's plan of a module, from its name and bytes: {bricks, nodes,
    tabs}. Raises AnalysisError for a module that can't be split, naming each line that can't
    become a node, and what a module may hold."""
    text = decode(filename, data)
    if nesting_too_deep(text):
        raise AnalysisError(f"{TOO_DEEP}: {filename}")
    try:
        tree = ast.parse(text)
    except SyntaxError as err:
        raise AnalysisError(f"{filename} isn't valid Python: line {err.lineno}: {err.msg}") from None
    except (ValueError, RecursionError, MemoryError) as err:
        raise AnalysisError(f"{filename} isn't valid Python: {err}") from None
    return _Splitter(text, tree).split()


class _Splitter:
    """Reads a module's statements in order: the definitions and bricks, then the dagboard's calls."""

    def __init__(self, text: str, tree: ast.Module):
        self.lines = LINE_BREAK.split(text)
        self.tree = tree
        self.errors: list[tuple[int, str]] = []
        # The names imported from dagboard, by the name the module uses, and the names of the module
        self.vocabulary: dict[str, str] = {}
        self.modules: set[str] = set()
        self.futures: list[ast.ImportFrom] = []
        self.definitions: list[_Definition] = []
        self.bricks: dict[str, _Brick] = {}
        # The constants whose value is a literal, and those whose value isn't
        self.literals: dict[str, Any] = {}
        self.constants: set[str] = set()
        # The values the dagboard's names stand for, the nodes and the tabs
        self.env: dict[str, Any] = {}
        self.nodes: list[dict[str, Any]] = []
        self.bare: dict[str, int] = {}
        self.tabs: list[dict[str, Any]] = []

    def split(self) -> dict[str, Any]:
        """The module's bricks and plan, or AnalysisError with every line that failed."""
        body = self.tree.body
        if body and _is_docstring(body[0]):
            body = body[1:]
        for stmt in body:
            self._read_dagboard_import(stmt)
        rest = [stmt for stmt in body if not self._read_definition(stmt)]
        for stmt in rest:
            self._read_statement(stmt)
        bricks = [self._brick_entry(brick) for brick in self.bricks.values()]
        if not self.bricks and not self.errors:
            self.errors.append((1, "the module has no function marked @brick, imported from dagboard as `from dagboard import brick`"))
        if self.errors:
            lines = [f"- line {line}: {message}" for line, message in sorted(self.errors, key=lambda error: error[0])]
            raise AnalysisError("The module can't become a dagboard:\n" + "\n".join(lines) + f"\n{ACCEPTS}")
        return {"bricks": bricks, "nodes": self.nodes, "tabs": self.tabs}

    # The definitions: imports, functions, classes and bricks, read first, since a brick may come after a call of it

    def _read_dagboard_import(self, stmt: ast.stmt) -> None:
        """Reads the names a module imports from dagboard, which the rest reads wherever it is."""
        if isinstance(stmt, ast.ImportFrom) and stmt.module == DAGBOARD and stmt.level == 0:
            for alias in stmt.names:
                if alias.name == "*":
                    self.errors.append((stmt.lineno, "import the names you use from dagboard by name, not with *"))
                else:
                    self.vocabulary[alias.asname or alias.name] = alias.name
        elif isinstance(stmt, ast.Import):
            self.modules |= {alias.asname or alias.name for alias in stmt.names if alias.name == DAGBOARD}

    def _read_definition(self, stmt: ast.stmt) -> bool:
        """Reads stmt when it's an import or a definition, and says whether it was."""
        if isinstance(stmt, ast.ImportFrom) and stmt.module == "__future__":
            self.futures.append(stmt)
        elif isinstance(stmt, ast.ImportFrom) and stmt.module == DAGBOARD and stmt.level == 0:
            pass
        elif isinstance(stmt, ast.Import) and any(alias.name == DAGBOARD for alias in stmt.names):
            others = [alias for alias in stmt.names if alias.name != DAGBOARD]
            if others:
                self.definitions.append(_import_definition(ast.Import(names=others, lineno=stmt.lineno, end_lineno=stmt.end_lineno)))
        elif isinstance(stmt, (ast.Import, ast.ImportFrom)):
            self.definitions.append(_import_definition(stmt))
        elif isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)) and any(self._is_brick(d) for d in stmt.decorator_list):
            self._read_brick(stmt)
        elif isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.TypeAlias)):
            self.definitions.append(_Definition(stmt, {_bound_name(stmt)}, _reads(stmt), "definition"))
        else:
            return False
        return True

    def _read_brick(self, stmt: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        if isinstance(stmt, ast.AsyncFunctionDef):
            self.errors.append((stmt.lineno, f"the brick {stmt.name} is async: a brick is a plain def"))
            return
        args = stmt.args
        if args.vararg or args.kwarg:
            self.errors.append((stmt.lineno, f"the brick {stmt.name} takes *args or **kwargs: name each parameter"))
            return
        if any(isinstance(d, ast.Call) for d in stmt.decorator_list if self._is_brick(d)):
            self.errors.append((stmt.lineno, f"write @brick alone above {stmt.name}, with no arguments"))
            return
        if stmt.name in self.bricks:
            self.errors.append((stmt.lineno, f"two bricks are named {stmt.name}: give each brick a name of its own"))
            return
        definition = _Definition(stmt, {stmt.name}, _reads(stmt), "brick")
        self.definitions.append(definition)
        self.bricks[stmt.name] = _Brick(definition, stmt)

    # The rest, in order: constants, and the dagboard's calls

    def _read_statement(self, stmt: ast.stmt) -> None:
        if isinstance(stmt, ast.Pass):
            return
        if isinstance(stmt, ast.Expr):
            if isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str):
                return
            if isinstance(stmt.value, ast.Call):
                self._read_call_statement(stmt.value, None)
                return
            self.errors.append((stmt.lineno, f"`{self._segment(stmt)}` isn't a call, so it can't become a node"))
            return
        if isinstance(stmt, (ast.Assign, ast.AnnAssign)):
            self._read_assignment(stmt)
            return
        if isinstance(stmt, ast.AugAssign):
            if self._reads_dagboard(stmt):
                self.errors.append((stmt.lineno, f"`{self._segment(stmt)}` changes a node's value, which only a brick can do"))
            else:
                name = stmt.target.id if isinstance(stmt.target, ast.Name) else None
                self._add_constant(stmt, {name} if name else set(), None)
            return
        kind = STATEMENTS.get(type(stmt), "this statement")
        self.errors.append((stmt.lineno, f"{kind} can't become a node: put it inside a @brick function"))

    def _read_assignment(self, stmt: ast.Assign | ast.AnnAssign) -> None:
        targets = stmt.targets if isinstance(stmt, ast.Assign) else [stmt.target]
        value = stmt.value
        if value is None or not self._reads_dagboard(stmt):
            names = {n.id for target in targets for n in ast.walk(target) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}
            single = targets[0].id if len(targets) == 1 and isinstance(targets[0], ast.Name) else None
            self._add_constant(stmt, names, value if single is not None else None)
            return
        if len(targets) != 1 or not isinstance(targets[0], ast.Name):
            self.errors.append((stmt.lineno, "assign a node's value to one name, such as `t = totals(sales)`"))
            return
        name = targets[0].id
        if name in self.vocabulary or name in self.literals or any(name in d.binds for d in self.definitions):
            self.errors.append((stmt.lineno, f"{name} names a brick, a widget, an import or a constant already: give the value another name"))
            return
        if isinstance(value, ast.Call):
            self.env[name] = self._read_call_statement(value, name)
        else:
            self.env[name] = self._value(value)

    def _add_constant(self, stmt: ast.stmt, names: set[str], value: ast.expr | None) -> None:
        """A constant, which a brick that reads it takes with it, and the dagboard's calls read when its value is a literal."""
        for name in names:
            if name in self.env or name in self.bricks:
                self.errors.append((stmt.lineno, f"{name} names a brick or a node's value already: give the constant another name"))
                return
        self.definitions.append(_Definition(stmt, names, _reads(stmt), "constant"))
        for name in names:
            self.literals.pop(name, None)
            self.constants.add(name)
        if value is not None and len(names) == 1:
            literal = _literal(value)
            if literal is not FAILED:
                [name] = names
                self.literals[name] = literal
                self.constants.discard(name)

    def _reads_dagboard(self, stmt: ast.stmt) -> bool:
        """Whether a statement reads a brick, a name from dagboard or a node's value, which makes it one of the dagboard's calls."""
        if isinstance(stmt, ast.AugAssign):
            values = [stmt.target, stmt.value]
        else:
            values = [stmt.value] if isinstance(stmt, (ast.Assign, ast.AnnAssign)) and stmt.value is not None else [stmt]
        return any(
            isinstance(n, ast.Name) and (n.id in self.bricks or n.id in self.vocabulary or n.id in self.modules or n.id in self.env)
            for value in values for n in ast.walk(value)
        )

    def _read_call_statement(self, call: ast.Call, var: str | None) -> Any:
        """A call on a line of its own, assigned to `var` or not: a tab, or a node."""
        if self._callee(call.func) == ("dagboard", TAB):
            if var is not None:
                self.errors.append((call.lineno, "tab(...) gives no value: write it on a line of its own"))
                return FAILED
            self._read_tab(call)
            return FAILED
        value = self._call(call)
        if var is not None and isinstance(value, dict) and "node" in value:
            node = self.nodes[value["node"] - 1]
            node.setdefault("var", var)
        return value

    def _read_tab(self, call: ast.Call) -> None:
        if call.keywords or any(isinstance(arg, ast.Starred) for arg in call.args):
            self.errors.append((call.lineno, 'tab takes its name, then the widgets it holds: tab("Sales", number(...), ...)'))
            return
        if not call.args or not (isinstance(call.args[0], ast.Constant) and isinstance(call.args[0].value, str)):
            self.errors.append((call.lineno, 'tab\'s first argument is its name, a string: tab("Sales", ...)'))
            return
        items = []
        for arg in call.args[1:]:
            value = self._value(arg)
            if value is FAILED:
                continue
            if "node" not in value or value.get("output") is not None or "widget" not in self.nodes[value["node"] - 1]:
                self.errors.append((arg.lineno, f"tab holds widgets, and `{self._segment(arg)}` isn't one"))
                continue
            items.append(value["node"])
        self.tabs.append({"name": call.args[0].value, "line": call.lineno, "items": items})

    # The values of the dagboard's calls

    def _value(self, expr: ast.expr) -> Any:
        """What an argument stands for: {node, output}, a node's output, or {literal}; FAILED once reported."""
        if isinstance(expr, ast.Call):
            return self._call(expr)
        if isinstance(expr, ast.Name):
            return self._name(expr)
        if isinstance(expr, ast.Attribute) and self._callee(expr) is None:
            return self._output(expr, expr.value, expr.attr)
        if isinstance(expr, ast.Subscript) and isinstance(expr.slice, ast.Constant) and isinstance(expr.slice.value, str):
            return self._output(expr, expr.value, expr.slice.value)
        literal = _literal(expr)
        if literal is not FAILED:
            return {"literal": literal}
        self.errors.append((expr.lineno, f"`{self._segment(expr)}` can't be part of the dagboard: compute it in a @brick, and pass a node's value or a literal"))
        return FAILED

    def _name(self, expr: ast.Name) -> Any:
        name = expr.id
        if name in self.env:
            return self.env[name]
        if name in self.bricks:
            return self._bare(name, expr.lineno)
        if name in self.vocabulary or name in self.modules:
            self.errors.append((expr.lineno, f"{name} is from dagboard: call it, as {name}(...)"))
            return FAILED
        if name in self.literals:
            return {"literal": self.literals[name]}
        if name in self.constants:
            self.errors.append((expr.lineno, f"{name}'s value isn't a literal, so the dagboard can't hold it: compute it in a @brick"))
            return FAILED
        if any(name in d.binds for d in self.definitions):
            self.errors.append((expr.lineno, f"{name} isn't a brick, a node's value or a literal, which are what the dagboard's calls take"))
            return FAILED
        self.errors.append((expr.lineno, f"{name} isn't defined before this line"))
        return FAILED

    def _bare(self, name: str, line: int) -> Any:
        """A brick named alone: its call with no arguments, one node however often it's named."""
        if name not in self.bare:
            missing = [arg for arg, default in _parameters(self.bricks[name].node) if default is None]
            if missing:
                self.errors.append((line, f"{name} needs {', '.join(missing)}: call it, as {name}(...)"))
                return FAILED
            self.bare[name] = self._add_node({"line": line, "brick": name, "args": {}})
        return {"node": self.bare[name], "output": None}

    def _output(self, expr: ast.expr, base: ast.expr, key: str) -> Any:
        value = self._value(base)
        if value is FAILED:
            return FAILED
        if "node" not in value or value["output"] is not None:
            self.errors.append((expr.lineno, f"`{self._segment(expr)}` reads a key of what isn't a node's value"))
            return FAILED
        node = self.nodes[value["node"] - 1]
        outputs = _outputs(self.bricks[node["brick"]].node, self.tree) if "brick" in node else None
        if outputs is not None and key not in outputs:
            self.errors.append((expr.lineno, f"{node['brick']} has no output {key}: its outputs are {', '.join(outputs)}"))
            return FAILED
        return {"node": value["node"], "output": key}

    def _call(self, call: ast.Call) -> Any:
        callee = self._callee(call.func)
        if callee is None:
            self.errors.append((call.lineno, f"`{self._segment(call.func)}(...)` is neither a @brick function nor a widget imported from dagboard"))
            return FAILED
        kind, name = callee
        if kind == "dagboard" and name in (TAB, BRICK):
            self.errors.append((call.lineno, f"{name}(...) can't be a value: write tab(...) on a line of its own, and @brick above a function"))
            return FAILED
        if any(isinstance(arg, ast.Starred) for arg in call.args) or any(keyword.arg is None for keyword in call.keywords):
            self.errors.append((call.lineno, f"name each argument of {name}(...): *args and **kwargs can't become arcs"))
            return FAILED
        if kind == "brick":
            return self._brick_call(call, name)
        args = [self._argument(arg) for arg in call.args]
        kwargs = {keyword.arg: self._argument(keyword.value) for keyword in call.keywords if keyword.arg is not None}
        if FAILED in args or FAILED in kwargs.values():
            return FAILED
        return {"node": self._add_node({"line": call.lineno, "widget": name, "args": args, "kwargs": kwargs}), "output": None}

    def _brick_call(self, call: ast.Call, name: str) -> Any:
        brick = self.bricks[name].node
        positional = [arg.arg for arg in [*brick.args.posonlyargs, *brick.args.args]]
        parameters = dict(_parameters(brick))
        if len(call.args) > len(positional):
            self.errors.append((call.lineno, f"{name} takes {len(positional)} positional arguments, not {len(call.args)}"))
            return FAILED
        given: dict[str, ast.expr] = dict(zip(positional, call.args, strict=False))
        for keyword in call.keywords:
            if keyword.arg not in parameters:
                self.errors.append((call.lineno, f"{name} has no parameter {keyword.arg}"))
                return FAILED
            if keyword.arg in given or keyword.arg in [arg.arg for arg in brick.args.posonlyargs]:
                self.errors.append((call.lineno, f"{name} gets {keyword.arg} twice, or by name where it's positional only"))
                return FAILED
            given[keyword.arg] = keyword.value
        missing = [arg for arg, default in parameters.items() if default is None and arg not in given]
        if missing:
            self.errors.append((call.lineno, f"{name} needs {', '.join(missing)}"))
            return FAILED
        args = {arg: self._argument(expr) for arg, expr in given.items()}
        if FAILED in args.values():
            return FAILED
        ordered = {arg: args[arg] for arg in parameters if arg in args}
        return {"node": self._add_node({"line": call.lineno, "brick": name, "args": ordered}), "output": None}

    def _argument(self, expr: ast.expr) -> Any:
        """A call's argument: a value, but not the whole of a brick's named outputs, which an arc can't take."""
        value = self._value(expr)
        if isinstance(value, dict) and "node" in value and value["output"] is None:
            node = self.nodes[value["node"] - 1]
            outputs = _outputs(self.bricks[node["brick"]].node, self.tree) if "brick" in node else None
            if outputs:
                self.errors.append((expr.lineno, f"`{self._segment(expr)}` has the outputs {', '.join(outputs)}: pass one, such as `{self._segment(expr)}.{outputs[0]}`"))
                return FAILED
        return value

    def _add_node(self, node: dict[str, Any]) -> int:
        node = {"id": len(self.nodes) + 1, **node}
        self.nodes.append(node)
        return node["id"]

    def _callee(self, func: ast.expr) -> tuple[str, str] | None:
        """What a call calls: ("brick", name) or ("dagboard", the name dagboard gives it), or None."""
        name = self._names(func)
        if name is not None:
            return "dagboard", name
        if isinstance(func, ast.Name) and func.id in self.bricks:
            return "brick", func.id
        return None

    def _names(self, expr: ast.expr) -> str | None:
        """The name dagboard gives what expr names, as `select` or `dagboard.select`, or None."""
        if isinstance(expr, ast.Name):
            return self.vocabulary.get(expr.id)
        if isinstance(expr, ast.Attribute) and isinstance(expr.value, ast.Name) and expr.value.id in self.modules:
            return expr.attr
        return None

    def _is_brick(self, decorator: ast.expr) -> bool:
        """Whether a decorator is @brick, or @brick(...), which is refused."""
        return self._names(decorator.func if isinstance(decorator, ast.Call) else decorator) == BRICK

    def _segment(self, node: ast.AST) -> str:
        """The source of a node on its first line, cut at 60 characters."""
        line = self.lines[node.lineno - 1] if 0 < getattr(node, "lineno", 0) <= len(self.lines) else ""
        end = node.end_col_offset if node.end_lineno == node.lineno else len(line)
        text = line[node.col_offset:end].strip()
        return text if len(text) <= 60 else text[:57] + "..."

    # The bricks' code

    def _brick_entry(self, brick: _Brick) -> dict[str, Any]:
        node = brick.node
        parameters = []
        for arg, default in _parameters(node):
            annotation = next(a.annotation for a in [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs] if a.arg == arg)
            entry: dict[str, Any] = {"name": arg, "annotation": ast.unparse(annotation) if annotation else None}
            if default is not None:
                literal = _literal(default)
                if literal is not FAILED:
                    entry["default"] = literal
            parameters.append(entry)
        outputs = _outputs(node, self.tree)
        return {
            "name": brick.name,
            "line": node.lineno,
            "code": self._brick_code(brick),
            "parameters": parameters,
            "outputs": outputs,
        }

    def _brick_code(self, brick: _Brick) -> str:
        """The brick's module: the future imports, the imports, constants and helpers it reads, then
        its function as `handle`, then its parameters' defaults as its input_fixtures."""
        needed: set[str] = set()
        chosen: set[int] = set()
        stack = sorted(brick.definition.reads - {brick.name})
        while stack:
            name = stack.pop()
            if name in needed:
                continue
            needed.add(name)
            if name in self.env:
                self.errors.append((brick.node.lineno, f"the brick {brick.name} reads {name}, a node's value: take it as a parameter"))
            for index, definition in enumerate(self.definitions):
                if name in definition.binds and definition is not brick.definition:
                    chosen.add(index)
                    stack.extend(sorted(definition.reads - needed))
        blocks: list[tuple[str, str]] = []
        if self.futures:
            blocks.append(("future", "\n".join(_import_text(stmt, None) for stmt in self.futures)))
        imports = [_import_text(d.stmt, needed) for i, d in enumerate(self.definitions) if i in chosen and d.kind == "import"]
        if imports:
            blocks.append(("import", "\n".join(imports)))
        for index, definition in enumerate(self.definitions):
            if index in chosen and definition.kind != "import":
                blocks.append(("constant" if definition.kind == "constant" else "def", self._source(definition.stmt)))
        handle = self._source(brick.node, rename=True)
        if brick.name in brick.definition.reads:
            handle += f"\n\n\n{brick.name} = handle"
        blocks.append(("def", handle))
        fixtures = [
            f"{json.dumps(arg, ensure_ascii=False)}: {self._source(default)}"
            for arg, default in _parameters(brick.node)
            if default is not None and not (isinstance(default, ast.Constant) and default.value is None)
        ]
        if fixtures:
            blocks.append(("fixtures", "# Example Fixtures\ninput_fixtures = {" + ", ".join(fixtures) + "}"))
        return _joined(blocks)

    def _source(self, node: ast.AST, rename: bool = False) -> str:
        """A statement's or an expression's source, whole lines for a statement, without the @brick
        decorator, and with a brick's def named handle when `rename`."""
        if isinstance(node, ast.expr):
            return ast.get_source_segment("\n".join(self.lines), node) or ast.unparse(node)
        decorators = getattr(node, "decorator_list", [])
        lines: list[str] = []
        for decorator in decorators:
            if not self._is_brick(decorator):
                lines += self.lines[decorator.lineno - 1:decorator.end_lineno]
        body = self.lines[node.lineno - 1:node.end_lineno]
        if rename and isinstance(node, ast.FunctionDef):
            body[0] = re.sub(rf"^def\s+{re.escape(node.name)}\b", "def handle", body[0])
        return "\n".join(lines + body).rstrip()


def _joined(blocks: list[tuple[str, str]]) -> str:
    """A module's blocks, each a kind and its text, with two blank lines around a definition, none
    between two constants and one between any others, as PEP 8 lays them out."""
    text, previous = "", None
    for kind, block in blocks:
        if previous is not None:
            text += "\n" if kind == previous == "constant" else "\n\n\n" if "def" in (kind, previous) else "\n\n"
        text += block
        previous = kind
    return text + "\n"


def _is_docstring(stmt: ast.stmt) -> bool:
    return isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str)


def _bound_name(stmt: ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef | ast.TypeAlias) -> str:
    return stmt.name.id if isinstance(stmt, ast.TypeAlias) else stmt.name


def _import_definition(stmt: ast.Import | ast.ImportFrom) -> _Definition:
    binds = {(alias.asname or alias.name).split(".")[0] for alias in stmt.names if alias.name != "*"}
    return _Definition(stmt, binds, set(), "import")


def _import_text(stmt: ast.Import | ast.ImportFrom, needed: set[str] | None) -> str:
    """An import, with only the names in `needed`, or every name for None."""
    names = [alias for alias in stmt.names if needed is None or (alias.asname or alias.name).split(".")[0] in needed]
    listed = ", ".join(alias.name + (f" as {alias.asname}" if alias.asname else "") for alias in names)
    if isinstance(stmt, ast.ImportFrom):
        return f"from {'.' * stmt.level}{stmt.module or ''} import {listed}"
    return f"import {listed}"


def _reads(stmt: ast.stmt) -> set[str]:
    """The global names a top-level statement reads: a function's or a class's when it's defined
    and when it runs, with its annotations, which get_type_hints reads, and any other statement's."""
    if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.TypeAlias)):
        reads, _ = summarize(stmt)
        outer: list[ast.AST] = list(getattr(stmt, "decorator_list", []))
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
            args = stmt.args
            outer += [*args.defaults, *(d for d in args.kw_defaults if d)]
            outer += [a.annotation for a in [*args.posonlyargs, *args.args, *args.kwonlyargs, args.vararg, args.kwarg] if a and a.annotation]
            outer += [stmt.returns] if stmt.returns else []
        elif isinstance(stmt, ast.ClassDef):
            outer += [*stmt.bases, *(k.value for k in stmt.keywords)]
            outer += [n.annotation for n in ast.walk(stmt) if isinstance(n, ast.AnnAssign)]
            outer += [a.annotation for n in ast.walk(stmt) if isinstance(n, ast.arg) for a in [n] if a.annotation]
            outer += [n.returns for n in ast.walk(stmt) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.returns]
        return reads | {n.id for node in outer for n in ast.walk(node) if isinstance(n, ast.Name)} | _string_annotations(outer)
    return {n.id for n in ast.walk(stmt) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load)}


def _string_annotations(nodes: list[ast.AST]) -> set[str]:
    """The names in annotations written as strings, such as "pd.DataFrame"."""
    names: set[str] = set()
    for node in nodes:
        for n in ast.walk(node):
            if isinstance(n, ast.Constant) and isinstance(n.value, str):
                try:
                    names |= {m.id for m in ast.walk(ast.parse(n.value, mode="eval")) if isinstance(m, ast.Name)}
                except SyntaxError:
                    pass
    return names


def _parameters(node: ast.FunctionDef) -> list[tuple[str, ast.expr | None]]:
    """A function's parameters, in order, each with its default or None."""
    args = node.args
    positional = [*args.posonlyargs, *args.args]
    defaults: list[ast.expr | None] = [None] * (len(positional) - len(args.defaults)) + list(args.defaults)
    return [
        *((arg.arg, default) for arg, default in zip(positional, defaults, strict=True)),
        *((arg.arg, default) for arg, default in zip(args.kwonlyargs, args.kw_defaults, strict=True)),
    ]


def _outputs(node: ast.FunctionDef, tree: ast.Module) -> list[str] | None:
    """The keys of a brick's TypedDict, its named outputs, when its return annotation names one the
    module defines, or None."""
    if not isinstance(node.returns, ast.Name):
        return None
    name = node.returns.id
    for stmt in tree.body:
        if isinstance(stmt, ast.ClassDef) and stmt.name == name and any(_typed_dict(base) for base in stmt.bases):
            return [n.target.id for n in stmt.body if isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name)]
        if (
            isinstance(stmt, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name for t in stmt.targets)
            and isinstance(stmt.value, ast.Call) and _typed_dict(stmt.value.func) and len(stmt.value.args) > 1
            and isinstance(stmt.value.args[1], ast.Dict)
        ):
            keys = stmt.value.args[1].keys
            if all(isinstance(k, ast.Constant) and isinstance(k.value, str) for k in keys):
                return [k.value for k in keys if isinstance(k, ast.Constant)]
    return None


def _typed_dict(expr: ast.expr) -> bool:
    return (isinstance(expr, ast.Name) and expr.id == "TypedDict") or (isinstance(expr, ast.Attribute) and expr.attr == "TypedDict")


def _literal(expr: ast.expr) -> Any:
    """The value of a literal that JSON holds: a string, a number, a boolean, None, or a list or a
    dict of them, with a tuple or a set as a list; FAILED for any other expression."""
    try:
        value = ast.literal_eval(expr)
    except (ValueError, TypeError, SyntaxError, MemoryError, RecursionError):
        return FAILED
    return _json(value)


def _json(value: Any) -> Any:
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else FAILED
    if isinstance(value, (list, tuple, set, frozenset)):
        items = [_json(item) for item in (sorted(value, key=repr) if isinstance(value, (set, frozenset)) else value)]
        return FAILED if any(item is FAILED for item in items) else items
    if isinstance(value, dict) and all(isinstance(key, str) for key in value):
        items = {key: _json(item) for key, item in value.items()}
        return FAILED if any(item is FAILED for item in items.values()) else items
    return FAILED


# Joining bricks and a plan back into a module


def join_module(data: bytes) -> str:
    """The module of a dagboard's bricks and plan, from their JSON: {bricks: [{name, code}], nodes:
    [{id, brick, args} or {id, widget, args, kwargs}, each with its var or none], tabs: [{name,
    items}]}, the nodes in an order where each comes after those it reads. Raises AnalysisError for
    bricks one module can't hold together, such as two that define a name differently."""
    try:
        plan = json.loads(bytes(data).decode("utf-8"))
        bricks = [(str(b["name"]), str(b["code"])) for b in plan["bricks"]]
        nodes = {int(node["id"]): node for node in plan["nodes"]}
        tabs = [(str(t["name"]), [int(item) for item in t["items"]]) for t in plan["tabs"]]
    except (ValueError, KeyError, TypeError, AttributeError) as err:
        raise AnalysisError(f"the plan to write a module from isn't one: {err}") from None
    return _Joiner(bricks, nodes, tabs).join()


class _Joiner:
    """Writes the module of bricks' code and a plan."""

    def __init__(self, bricks: list[tuple[str, str]], nodes: dict[int, dict[str, Any]], tabs: list[tuple[str, list[int]]]):
        self.bricks = bricks
        self.brick_names = {name for name, _ in bricks}
        self.nodes = nodes
        self.tabs = tabs
        self.futures: dict[str, str] = {}
        self.imports: dict[tuple[str, str, int], list[tuple[str, str | None]]] = {}
        self.bound: dict[str, tuple[str, str]] = {}
        self.definitions: list[tuple[str, str]] = []
        self.functions: list[tuple[str, str]] = []
        self.signatures: dict[str, ast.FunctionDef] = {}
        self.names: dict[int, str] = {}
        self.bare_nodes: dict[str, int] = {}

    def join(self) -> str:
        for name, code in self.bricks:
            self._read_brick(name, code)
        widgets = sorted({str(node["widget"]) for node in self.nodes.values() if "widget" in node})
        dagboard_names = [BRICK, *widgets, *([TAB] if self.tabs else [])]
        for name in dagboard_names:
            self._bind(name, "dagboard", DAGBOARD)
        layout = self._layout()
        blocks: list[tuple[str, str]] = []
        if self.futures:
            blocks.append(("future", "\n".join(self.futures.values())))
        imports = sorted(self._import_lines(), key=lambda line: (line.split()[1].lstrip(".").lower(), line))
        blocks.append(("import", "\n".join([*imports, *([""] if imports else []), f"from {DAGBOARD} import {', '.join(dagboard_names)}"])))
        blocks += self.definitions + self.functions
        blocks.append(("layout", "\n".join(layout)))
        return _joined(blocks)

    def _read_brick(self, name: str, code: str) -> None:
        try:
            tree = ast.parse(code)
        except (SyntaxError, ValueError, RecursionError, MemoryError):
            raise AnalysisError(f"the brick {name}'s code isn't valid Python") from None
        lines = LINE_BREAK.split(code)
        handle = None
        body = tree.body[1:] if tree.body and _is_docstring(tree.body[0]) else tree.body
        for stmt in body:
            if isinstance(stmt, ast.ImportFrom) and stmt.module == "__future__":
                text = _import_text(stmt, None)
                self.futures[text] = text
            elif isinstance(stmt, (ast.Import, ast.ImportFrom)):
                self._read_import(name, stmt)
            elif isinstance(stmt, ast.FunctionDef) and stmt.name == "handle":
                handle = stmt
            elif _fixtures_or_main(stmt):
                continue
            elif isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)) and stmt.name in self.brick_names:
                # Another brick this one calls, which the module holds as that brick
                continue
            else:
                self._read_definition(name, stmt, lines)
        if handle is None:
            raise AnalysisError(f"the brick {name}'s code has no function handle")
        self.signatures[name] = handle
        self._bind(name, "brick", name)
        start = min([d.lineno for d in handle.decorator_list] + [handle.lineno])
        source = lines[start - 1:handle.end_lineno]
        source[handle.lineno - start] = re.sub(r"^def\s+handle\b", f"def {name}", source[handle.lineno - start])
        self.functions.append(("def", "\n".join([f"@{BRICK}", *source]).rstrip()))

    def _read_import(self, brick: str, stmt: ast.Import | ast.ImportFrom) -> None:
        for alias in stmt.names:
            if isinstance(stmt, ast.ImportFrom):
                key = ("from", stmt.module or "", stmt.level)
            else:
                key = ("import", alias.name, 0)
            bound = (alias.asname or alias.name).split(".")[0]
            self._bind(bound, "import", f"{key}{alias.name}{alias.asname}", brick)
            names = self.imports.setdefault(key, [])
            if (alias.name, alias.asname) not in names:
                names.append((alias.name, alias.asname))

    def _read_definition(self, brick: str, stmt: ast.stmt, lines: list[str]) -> None:
        start = min([d.lineno for d in getattr(stmt, "decorator_list", [])] + [stmt.lineno])
        source = "\n".join(lines[start - 1:stmt.end_lineno]).rstrip()
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.TypeAlias)):
            names, kind = {_bound_name(stmt)}, "def"
        else:
            names, kind = {n.id for n in ast.walk(stmt) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}, "constant"
        for bound in names:
            self._bind(bound, "definition", source, brick)
        if (kind, source) not in self.definitions:
            self.definitions.append((kind, source))

    def _bind(self, name: str, kind: str, what: str, brick: str | None = None) -> None:
        """Records that the module binds `name`, refusing two bricks that bind it differently."""
        had = self.bound.get(name)
        if had is not None and had != (kind, what):
            whose = f"the brick {brick}" if brick else "dagboard"
            raise AnalysisError(f"{whose} defines {name} differently from another brick, or names a brick or a widget, so one module can't hold both")
        self.bound[name] = (kind, what)

    def _import_lines(self) -> list[str]:
        lines = []
        for (kind, module, level), names in self.imports.items():
            listed = [name + (f" as {asname}" if asname else "") for name, asname in names]
            lines.append(f"from {'.' * level}{module} import {', '.join(listed)}" if kind == "from" else f"import {listed[0]}")
        return lines

    # The dagboard's calls

    def _layout(self) -> list[str]:
        uses: dict[int, int] = {}
        for node in self.nodes.values():
            for value in _node_values(node):
                if isinstance(value, dict) and "node" in value:
                    uses[int(value["node"])] = uses.get(int(value["node"]), 0) + 1
        for _, items in self.tabs:
            for item in items:
                uses[item] = uses.get(item, 0) + 1
        for node_id, node in self.nodes.items():
            var = node.get("var")
            needs = uses.get(node_id, 0) > 1 and not self._zero_arguments(node)
            if var or needs:
                self.names[node_id] = self._free(str(var) if var else f"{node.get('brick') or node.get('widget')}_{node_id}")
        for node_id, node in self.nodes.items():
            if self._zero_arguments(node) and node_id not in self.names and node["brick"] not in self.bare_nodes:
                self.bare_nodes[node["brick"]] = node_id
        statements = []
        for node_id, node in self.nodes.items():
            if node_id in self.names:
                statements.append(_wrapped(f"{self.names[node_id]} = ", self._call(node)))
            elif uses.get(node_id, 0) == 0:
                statements.append(_wrapped("", self._call(node)))
        for name, items in self.tabs:
            statements.append(_wrapped("", (TAB, [json.dumps(name, ensure_ascii=False), *(self._ref(item, None) for item in items)])))
        return statements

    def _zero_arguments(self, node: dict[str, Any]) -> bool:
        return "brick" in node and not node.get("args")

    def _free(self, name: str) -> str:
        """`name`, or with a number after it, where the module binds it already."""
        name = re.sub(r"\W", "_", name) or "value"
        name = f"_{name}" if name[0].isdigit() else name
        free, n = name, 2
        while free in self.bound or iskeyword(free):
            free, n = f"{name}_{n}", n + 1
        self.bound[free] = ("var", free)
        return free

    def _ref(self, node_id: int, output: str | None) -> str:
        node = self.nodes.get(node_id)
        if node is None:
            raise AnalysisError(f"the plan reads node {node_id}, which it doesn't have")
        if node_id in self.names:
            text = self.names[node_id]
        elif self.bare_nodes.get(node.get("brick", "")) == node_id:
            text = node["brick"]
        else:
            text = _flat(self._call(node))
        if output is None or output == "":
            return text
        return f"{text}.{output}" if output.isidentifier() else f"{text}[{json.dumps(output, ensure_ascii=False)}]"

    def _value(self, value: dict[str, Any]) -> str:
        if "node" in value:
            return self._ref(int(value["node"]), value.get("output"))
        return _python(value.get("literal"))

    def _call(self, node: dict[str, Any]) -> tuple[str, list[str]]:
        """A node's call, as its callee and its arguments' sources."""
        if "brick" in node:
            name = str(node["brick"])
            args: dict[str, Any] = node.get("args") or {}
            handle = self.signatures.get(name)
            if handle is None:
                raise AnalysisError(f"the plan calls the brick {name}, whose code it doesn't have")
            positional = [a.arg for a in [*handle.args.posonlyargs, *handle.args.args]]
            parts, keywords = [], False
            for param in [p for p, _ in _parameters(handle)] + [p for p in args if p not in dict(_parameters(handle))]:
                if param not in args:
                    keywords = True
                    continue
                keywords = keywords or param not in positional
                parts.append(f"{param}={self._value(args[param])}" if keywords else self._value(args[param]))
            return name, parts
        name = str(node["widget"])
        parts = [self._value(value) for value in node.get("args") or []]
        parts += [f"{key}={self._value(value)}" for key, value in (node.get("kwargs") or {}).items()]
        return name, parts


def _node_values(node: dict[str, Any]) -> list[dict[str, Any]]:
    args = node.get("args") or {}
    values = list(args.values()) if isinstance(args, dict) else list(args)
    return values + list((node.get("kwargs") or {}).values())


def _flat(call: tuple[str, list[str]]) -> str:
    return f"{call[0]}({', '.join(call[1])})"


def _wrapped(prefix: str, call: tuple[str, list[str]]) -> str:
    """A call on one line, or with an argument a line when the line would be too long."""
    line = prefix + _flat(call)
    if len(line) <= MAX_LINE or not call[1]:
        return line
    return prefix + call[0] + "(\n" + "".join(f"    {part},\n" for part in call[1]) + ")"


def _fixtures_or_main(stmt: ast.stmt) -> bool:
    """Whether a brick's statement is its input_fixtures, its `if __name__ == "__main__":` run, or
    an alias of handle, which a module's brick doesn't need."""
    if isinstance(stmt, (ast.Assign, ast.AnnAssign)):
        targets = stmt.targets if isinstance(stmt, ast.Assign) else [stmt.target]
        if any(isinstance(t, ast.Name) and t.id == "input_fixtures" for t in targets):
            return True
        return isinstance(stmt.value, ast.Name) and stmt.value.id == "handle"
    if isinstance(stmt, ast.If):
        test = stmt.test
        return (
            isinstance(test, ast.Compare) and isinstance(test.left, ast.Name) and test.left.id == "__name__"
            and len(test.comparators) == 1 and isinstance(test.comparators[0], ast.Constant) and test.comparators[0].value == "__main__"
        )
    return False


def _python(value: Any) -> str:
    """A JSON value as a Python literal."""
    if value is None or isinstance(value, bool):
        return repr(value)
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return "[" + ", ".join(_python(item) for item in value) + "]"
    if isinstance(value, dict):
        return "{" + ", ".join(f"{json.dumps(str(key), ensure_ascii=False)}: {_python(item)}" for key, item in value.items()) + "}"
    raise AnalysisError(f"the plan holds a value that isn't JSON: {value!r}")
