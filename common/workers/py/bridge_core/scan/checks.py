"""Code, one file's or literal's code scanned: it reads the names the code binds, then checks each
node, with the mixins of the modules beside it."""

from __future__ import annotations

import ast
from collections.abc import Iterable
from typing import TYPE_CHECKING

from bridge_core.analysis.python import PATH_KEYWORDS, WRITER_METHODS
from bridge_core.scan.decoding import DecodingMixin
from bridge_core.scan.findings import finding, parse, place
from bridge_core.scan.imports import ImportsMixin
from bridge_core.scan.names import NamesMixin
from bridge_core.scan.network import NetworkMixin
from bridge_core.scan.nodes import argument, docstrings, label
from bridge_core.scan.paths import PathsMixin
from bridge_core.scan.vocabulary import (
    BROWSER_CALLS,
    CODE_BUILTINS,
    CODE_CALLS,
    HIDING_MODULES,
    IMPORT_CALLS,
    NETWORK_CALLS,
    OPEN_CALLS,
    PATH_WRITE_METHODS,
    PICKLE_FLAGS,
    SYSTEM_CALLS,
    SYSTEM_PREFIXES,
    UNPICKLES,
    URL_KEYWORDS,
    WRITE_CALLS,
    WRITE_FLAGS,
    WRITE_METHODS,
)

if TYPE_CHECKING:
    from bridge_core.scan.imports import Available

# How many times code that a literal hands to exec is scanned in turn
MAX_NESTED = 3


class Code(NamesMixin, ImportsMixin, NetworkMixin, PathsMixin, DecodingMixin):
    """One file's or literal's code, scanned. `depth` counts the literals that handed it to exec.
    Its checks of each kind, and the reading they need, are in its mixins."""

    def __init__(self, text: str, available: Available | None, depth: int = 0):
        self.lines = text.split("\n")
        self.available = available
        self.depth = depth
        self.findings = []
        self.nodes = []
        tree, unreadable = parse(text)
        if tree is None:
            self.findings.append(unreadable)
            return
        self.nodes = list(ast.walk(tree))
        self.aliases, self.constants, self.local = {}, {}, set()
        self.temp, self.paths, self.memory = set(), set(), set()
        self.read_names()
        skipped = docstrings(self.nodes)
        called = {id(n.func) for n in self.nodes if isinstance(n, ast.Call)}
        aliased = {id(n.value) for n in self.nodes if isinstance(n, ast.Assign) and self.alias_target(n)}
        for node in self.nodes:
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                self.check_import(node)
            elif isinstance(node, ast.Call):
                self.check_call(node)
            elif isinstance(node, ast.Constant) and id(node) not in skipped:
                self.check_literal(node)
            elif isinstance(node, ast.Subscript):
                self.check_lookup(node)
            if isinstance(node, (ast.Name, ast.Attribute)) and id(node) not in called and id(node) not in aliased:
                self.check_reference(node)

    def add(self, rule: str, name: str | None, node: ast.expr | ast.stmt, message: str, hosts: Iterable[str] = ()) -> None:
        """Adds a finding of `rule` at `node`."""
        self.findings.append(finding(rule, name, node.lineno, self.column(node), message, hosts))

    def column(self, node: ast.expr | ast.stmt) -> int:
        """A node's column from 1, in characters: the AST counts UTF-8 bytes from 0."""
        line = self.lines[node.lineno - 1] if node.lineno <= len(self.lines) else ""
        return len(line.encode("utf-8")[: node.col_offset].decode("utf-8", "ignore")) + 1

    def check_call(self, node: ast.Call) -> None:
        """A call, by what its function refers to: each rule's calls, the calls that run code,
        open, write or fetch, and methods the scan can't follow."""
        name = self.dotted(node.func)
        if name is None:
            if isinstance(node.func, ast.Attribute):
                self.check_method(node, label(node.func))
            return
        if name.startswith("js.") and name.endswith(".new"):
            name = name[: -len(".new")]
        if name in NETWORK_CALLS:
            self.contacts(name, node, argument(node, NETWORK_CALLS[name], URL_KEYWORDS))
        elif name in BROWSER_CALLS:
            self.add("browser", name, node, f"Calls {name}, which {BROWSER_CALLS[name]}")
        elif name in SYSTEM_CALLS or name.startswith(tuple(SYSTEM_PREFIXES)):
            self.check_system(name, node)
        elif name in CODE_CALLS:
            self.check_code_call(name, node)
        elif name in PICKLE_FLAGS:
            self.check_pickle_flag(name, node)
        elif name in IMPORT_CALLS:
            self.check_dynamic_import(name, node)
        elif name in ("eval", "exec", "compile"):
            self.check_exec(name, node)
        elif name == "getattr":
            self.check_getattr(node)
        elif name in OPEN_CALLS:
            self.check_open(name, node, argument(node, OPEN_CALLS[name], {"mode"}), argument(node, 0, {"file", "name"}))
        elif name == "os.open":
            self.check_os_open(name, node)
        elif name in WRITE_CALLS:
            self.writes(name, node, argument(node, WRITE_CALLS[name], {"dst", "path", "fname", "file", "extract_dir", "base_name"}))
        elif isinstance(node.func, ast.Attribute):
            self.check_method(node, name)
        else:
            self.check_url(name, node)

    def check_system(self, name: str, node: ast.Call) -> None:
        """A call that runs a command or a program, or starts or signals a process, such as os.system
        or os.execv, with what it does, by its name or the prefix its name starts with."""
        what = SYSTEM_CALLS.get(name) or next(SYSTEM_PREFIXES[p] for p in SYSTEM_PREFIXES if name.startswith(p))
        self.add("system", name, node, f"Calls {name}, which {what}")

    def check_code_call(self, name: str, node: ast.Call) -> None:
        """A call that runs code it loads, such as pickle.load, and that may fetch a URL it's given."""
        self.add("dynamic-code", name, node, f"Calls {name}, which {CODE_CALLS[name]}")
        # It may fetch a URL it's given too, as pandas.read_pickle does
        self.check_url(name, node)

    def check_os_open(self, name: str, node: ast.Call) -> None:
        """os.open, which writes when its flags name one that does, such as os.O_WRONLY."""
        flags = argument(node, 1, {"flags"})
        names = {n.attr if isinstance(n, ast.Attribute) else n.id for n in ast.walk(flags) if isinstance(n, (ast.Attribute, ast.Name))} if flags else set()
        if names & WRITE_FLAGS:
            self.writes(name, node, argument(node, 0, {"path"}))

    def check_method(self, node: ast.Call, name: str) -> None:
        """A method call on what the scan may not follow: a write, by the method's name, or a URL it's given."""
        method, receiver = node.func.attr, node.func.value
        if method in WRITE_METHODS or (method in PATH_WRITE_METHODS and self.is_path(receiver)):
            self.writes(name, node, argument(node, 0, {"path"}) if method == "extractall" else receiver)
        elif method == "open" and self.is_path(receiver):
            self.check_open(name, node, argument(node, 0, {"mode"}), receiver)
        elif method in WRITER_METHODS:
            path = argument(node, 0, PATH_KEYWORDS)
            if path is not None:
                self.writes(name, node, path)
        else:
            self.check_url(name, node)

    def check_pickle_flag(self, name: str, node: ast.Call) -> None:
        """A call that unpickles when its flag isn't a literal False, as numpy.load with allow_pickle."""
        position, keyword = PICKLE_FLAGS[name]
        flag = argument(node, position, {keyword})
        if flag is None and any(k.arg is None for k in node.keywords):
            self.add("dynamic-code", name, node, f"Calls {name} with keywords the scan can't read, which may set {keyword}, so it may unpickle data, which can run any code")
        elif flag is not None and not (isinstance(flag, ast.Constant) and not flag.value):
            self.add("dynamic-code", name, node, f"Calls {name} with {keyword}, which {UNPICKLES}")
        self.check_url(name, node)

    def check_exec(self, name: str, node: ast.Call) -> None:
        """eval, exec or compile: a finding when the code isn't a literal, or is hidden in one, and
        the findings of the code a literal gives, on the call's line."""
        source = argument(node, 0, {"source", "expression", "object"})
        decoded = self.decode(source) if source is not None else None
        if decoded is None:
            self.add("dynamic-code", name, node, f"Calls {name} on code that isn't a literal, so the scan can't read it")
            return
        code, steps = decoded
        if steps:
            self.add("dynamic-code", name, node, f"Calls {name} on code hidden in a literal through {' and '.join(dict.fromkeys(steps))}")
        if isinstance(code, bytes):
            try:
                code = code.decode("utf-8")
            except UnicodeDecodeError:
                return
        if self.depth >= MAX_NESTED:
            self.add("dynamic-code", name, node, f"Calls {name} on code that hides more code, too deep for the scan to read")
            return
        for found in sorted(Code(code, self.available, self.depth + 1).findings, key=place):
            if found["rule"] != "unreadable":
                message = found["message"]
                found.update(line=node.lineno, column=self.column(node), message=f"In the code that {name} runs: {message[0].lower()}{message[1:]}")
                self.findings.append(found)

    def check_getattr(self, node: ast.Call) -> None:
        """getattr with eval, exec, compile or __import__ as a literal name, or with a computed name
        on the builtins or a module that can hide what the code uses."""
        if len(node.args) < 2:
            return
        attr = self.text(node.args[1])
        if attr is not None:
            if attr in CODE_BUILTINS:
                self.add("dynamic-code", attr, node, f"Looks up {attr} by name, which hides that it runs code")
            return
        base = self.dotted(node.args[0])
        root = base and base.partition(".")[0]
        if root in ("builtins", "__builtins__") or (root in HIDING_MODULES and self.is_imported(node.args[0])):
            self.add("dynamic-code", "getattr", node, f"Gets an attribute of {base} by a name that isn't a literal, which hides what the code uses")

    def check_lookup(self, node: ast.Subscript) -> None:
        """A subscript whose literal key is eval, exec, compile or __import__, as in
        `__builtins__["exec"]`."""
        key = self.text(node.slice)
        if key in CODE_BUILTINS:
            self.add("dynamic-code", key, node, f"Looks up {key} by name, which hides that it runs code")

    def check_reference(self, node: ast.Name | ast.Attribute) -> None:
        """eval, exec, compile or __import__ used as a value rather than called, which hides the call."""
        if not isinstance(node.ctx, ast.Load) or (isinstance(node, ast.Name) and node.id in self.local):
            return
        name = self.dotted(node)
        if name in CODE_BUILTINS:
            self.add("dynamic-code", name, node, f"Uses {name} as a value, which hides what it runs")
