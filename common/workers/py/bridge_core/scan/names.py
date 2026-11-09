"""How the scan reads the names a file binds, its imports, aliases, constants and local functions,
and what a name or an attribute refers to through them, by dotted name."""

from __future__ import annotations

import ast

from bridge_core.scan.nodes import argument
from bridge_core.scan.vocabulary import CODE_BUILTINS, IMPORT_CALLS, MEMORY_CALLS


class NamesMixin:
    """Code's names, read before any check. It fills Code's aliases, constants and local, and the
    names bound to temporary files, paths and files in memory, with PathsMixin's is_temp and
    is_path, and decodes literals with DecodingMixin's decode."""

    def read_names(self) -> None:
        """The import aliases, module constants, local functions, and the names bound to temporary
        files, to paths and to files in memory, read before any check, since code may use a name
        above its binding."""
        self.read_imports()
        self.read_constants()
        self.read_aliases()
        self.read_bindings()

    def read_imports(self) -> None:
        """The names that imports bind, by what each refers to, and the functions and classes the
        code defines."""
        for node in self.nodes:
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.asname:
                        self.aliases[alias.asname] = alias.name
                    else:
                        top = alias.name.partition(".")[0]
                        self.aliases[top] = top
            elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
                for alias in node.names:
                    if alias.name != "*":
                        self.aliases[alias.asname or alias.name] = f"{node.module}.{alias.name}"
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                self.local.add(node.name)

    def read_constants(self) -> None:
        """The constants: each name that one assignment `name = ...` binds, and no other, when its
        value is a string or bytes literal."""
        bound = {}
        for node in self.nodes:
            if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
                bound.setdefault(node.targets[0].id, []).append(node.value)
        self.constants = {
            name: values[0].value
            for name, values in bound.items()
            if len(values) == 1 and isinstance(values[0], ast.Constant) and isinstance(values[0].value, (str, bytes))
        }

    def read_aliases(self) -> None:
        """The names that assignments bind to an imported module or function, or to a builtin
        that runs code, as alias_target finds them, by what each refers to."""
        for node in self.nodes:
            if isinstance(node, ast.Assign):
                target = self.alias_target(node)
                name = target and self.dotted(node.value)
                if name:
                    self.aliases[target] = name

    def read_bindings(self) -> None:
        """The names bound to temporary files, to paths and to files in memory, by assignments,
        walruses and with statements."""
        # Twice, so that a name bound from another is found whatever their order
        for _ in range(2):
            for node in self.nodes:
                if isinstance(node, ast.Assign):
                    pairs = [(target, node.value) for target in node.targets]
                elif isinstance(node, (ast.AnnAssign, ast.NamedExpr)) and node.value is not None:
                    pairs = [(node.target, node.value)]
                elif isinstance(node, ast.withitem) and node.optional_vars is not None:
                    pairs = [(node.optional_vars, node.context_expr)]
                else:
                    continue
                for target, value in pairs:
                    names = [n.id for n in ast.walk(target) if isinstance(n, ast.Name)]
                    if self.is_temp(value):
                        self.temp.update(names)
                    if self.is_path(value):
                        self.paths.update(names)
                    if isinstance(value, ast.Call) and self.dotted(value.func) in MEMORY_CALLS:
                        self.memory.update(names)

    def alias_target(self, node: ast.Assign) -> str | None:
        """The name an assignment binds to an imported module or function, or to a builtin that runs
        code, as in `get = requests.get` or `run = exec`, or None."""
        if len(node.targets) != 1 or not isinstance(node.targets[0], ast.Name):
            return None
        value = root = node.value
        while isinstance(root, ast.Attribute):
            root = root.value
        if not isinstance(root, ast.Name):
            return None
        if root.id in self.aliases or root.id in ("builtins", "__builtins__") or (value is root and root.id in CODE_BUILTINS):
            return node.targets[0].id
        return None

    def dotted(self, node: ast.AST) -> str | None:
        """What a name or an attribute refers to, by dotted name, through imports, getattr with a
        literal, __import__ and importlib with a literal, sys.modules and the builtins; or None."""
        name = None
        if isinstance(node, ast.Name):
            name = self.aliases.get(node.id, node.id)
        elif isinstance(node, ast.Attribute):
            base = self.dotted(node.value)
            name = base and f"{base}.{node.attr}"
        elif isinstance(node, ast.Call):
            callee = self.dotted(node.func)
            first = self.literal(argument(node, 0, ()))
            if callee == "getattr" and len(node.args) >= 2:
                base, attr = self.dotted(node.args[0]), self.text(node.args[1])
                name = base and attr and f"{base}.{attr}"
            elif callee in IMPORT_CALLS and isinstance(first, str):
                name = first if callee == "importlib.import_module" else first.partition(".")[0]
        elif isinstance(node, ast.Subscript):
            base, key = self.dotted(node.value), self.text(node.slice)
            # The builtins' dict is __dict__ here, as builtins. is left out below
            if key and base in ("sys.modules", "__builtins__", "__dict__"):
                name = key
        if not name:
            return None
        for prefix in ("builtins.", "__builtins__."):
            if name.startswith(prefix):
                return name[len(prefix):]
        return name

    def is_imported(self, node: ast.AST) -> bool:
        """Whether an expression is reached through an import, rather than a local name."""
        root = node
        while isinstance(root, (ast.Attribute, ast.Call, ast.Subscript)):
            root = root.func if isinstance(root, ast.Call) else root.value
        return isinstance(root, ast.Name) and root.id in self.aliases

    def text(self, node: ast.AST | None) -> str | None:
        """A string that literals make, joined or decoded, or None."""
        decoded = self.decode(node) if node is not None else None
        return decoded[0] if decoded and isinstance(decoded[0], str) else None

    def literal(self, node: ast.AST | None) -> str | bytes | None:
        """A string or bytes literal's value, through a module constant, or None."""
        if isinstance(node, ast.Constant) and isinstance(node.value, (str, bytes)):
            return node.value
        if isinstance(node, ast.Name) and node.id in self.constants:
            return self.constants[node.id]
        return None
