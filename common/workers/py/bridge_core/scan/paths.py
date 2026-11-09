"""How the scan reads the files code writes: whether a path is in the temporary folder or a pathlib
path, and the finding for a call that writes, moves or deletes a file outside the temporary folder."""

from __future__ import annotations

import ast
import json

from bridge_core.scan.vocabulary import JOIN_CALLS, MEMORY_CALLS, PATH_CALLS, PATH_METHODS

TEMP_DIR = "/tmp"


class PathsMixin:
    """Code's reading of paths. It reads the names that NamesMixin bound to temporary files, paths
    and files in memory, and adds its findings with Code's add."""

    def check_open(self, name: str, node: ast.Call, mode: ast.expr | None, path: ast.expr | None) -> None:
        """A call that opens `path` with `mode`, which writes it when the mode does, or may when
        the mode isn't a literal."""
        value = "r" if mode is None else self.literal(mode)
        if not isinstance(value, str):
            if not self.is_temp(path):
                self.add("system", name, node, f"Calls {name} with a mode that isn't a literal, so it may write {self.describe(path)}")
        elif any(c in value for c in "wax+"):
            self.writes(name, node, path)

    def writes(self, name: str, node: ast.Call, path: ast.expr | None) -> None:
        """A call that writes, moves or deletes `path`: a finding unless it's in memory or in the
        temporary folder."""
        in_memory = (isinstance(path, ast.Name) and path.id in self.memory) or (
            isinstance(path, ast.Call) and self.dotted(path.func) in MEMORY_CALLS
        )
        if not in_memory and not self.is_temp(path):
            self.add("system", name, node, f"Calls {name}, which changes {self.describe(path)} outside the temporary folder")

    def describe(self, path: ast.expr | None) -> str:
        """A path for a message: the literal, quoted, or what it is when it isn't one."""
        if isinstance(path, ast.Call) and self.dotted(path.func) in PATH_CALLS and len(path.args) == 1:
            path = path.args[0]
        value = self.literal(path)
        if isinstance(value, str):
            return json.dumps(value if len(value) <= 80 else value[:79] + "…", ensure_ascii=False)
        return "a file" if path is None else "a path that isn't a literal"

    def is_temp(self, node: ast.AST | None) -> bool:
        """Whether a path is in the temporary folder: from tempfile, under /tmp, or joined to one."""
        if isinstance(node, ast.Name):
            return node.id in self.temp or is_temp_text(self.literal(node))
        if isinstance(node, ast.Constant):
            return is_temp_text(node.value)
        if isinstance(node, ast.Attribute):
            return node.attr == "name" and self.is_temp(node.value)
        if isinstance(node, ast.Call):
            name = self.dotted(node.func) or ""
            if name.startswith("tempfile."):
                return True
            if name in JOIN_CALLS or name in ("str", "os.fspath", "os.path.abspath", "os.path.normpath"):
                return bool(node.args) and self.is_temp(node.args[0])
            return isinstance(node.func, ast.Attribute) and node.func.attr in (*PATH_METHODS, "format") and self.is_temp(node.func.value)
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Div, ast.Add, ast.Mod)):
            return self.is_temp(node.left)
        if isinstance(node, ast.JoinedStr) and node.values:
            first = node.values[0]
            return self.is_temp(first.value if isinstance(first, ast.FormattedValue) else first)
        return False

    def is_path(self, node: ast.AST | None) -> bool:
        """Whether an expression is a pathlib path, as far as the scan can follow it."""
        if isinstance(node, ast.Name):
            return node.id in self.paths
        if isinstance(node, ast.Call):
            if self.dotted(node.func) in PATH_CALLS:
                return True
            return isinstance(node.func, ast.Attribute) and node.func.attr in PATH_METHODS and self.is_path(node.func.value)
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div):
            return self.is_path(node.left)
        if isinstance(node, ast.Attribute):
            return node.attr == "parent" and self.is_path(node.value)
        return False


def is_temp_text(value: object) -> bool:
    """Whether a literal is a path in the temporary folder, and doesn't climb out of it."""
    return isinstance(value, str) and (value == TEMP_DIR or value.startswith(TEMP_DIR + "/")) and "/.." not in value
