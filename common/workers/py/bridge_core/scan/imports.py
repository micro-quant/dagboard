"""The modules code may import, by the runtime's lock or the files' own, and the checks of what an
import reaches: the network, the browser or the system, or a module that isn't available."""

from __future__ import annotations

import ast
from collections.abc import Iterable, Mapping
from typing import Any, Self

from bridge_core.scan.nodes import argument
from bridge_core.scan.vocabulary import BROWSER_MODULES, NETWORK_MODULES, SYSTEM_MODULES

# Modules a Pyodide runtime gives without a package of its lock
RUNTIME_MODULES = {"pyodide", "js", "pyodide_js", "_pyodide"}
# Why an import that isn't available is a finding, checked against the runtime's lock
UNLISTED = "the runtime's lock doesn't list"


class Available(frozenset):
    """The top-level modules that code may import, with why one that isn't among them is a finding."""

    def __new__(cls, names: Iterable[str], why: str) -> Self:
        """The modules `names`, which a finding for another module explains with `why`."""
        available = super().__new__(cls, names)
        available.why = why
        return available


def lock_modules(lock: Mapping[str, Any]) -> list[str]:
    """The top-level modules that a Pyodide lock's packages give, by their `imports`, sorted."""
    return sorted({name for package in lock.get("packages", {}).values() for name in package.get("imports", [])})


def local_modules(paths: Iterable[str]) -> set[str]:
    """The top-level modules that files give, by their paths: a/b.py gives a, and src/a/b.py gives a too."""
    found = set()
    for path in paths:
        parts = path.replace("\\", "/").strip("/").split("/")
        if not parts[-1].endswith(".py"):
            continue
        parts[-1] = parts[-1][:-3]
        if len(parts) > 1 and parts[0] == "src":
            parts = parts[1:]
        if parts[0].isidentifier():
            found.add(parts[0])
    return found


def matching(name: str, table: Mapping[str, str]) -> str | None:
    """The entry of `table` that module `name` is, or is under, or None."""
    parts = name.split(".")
    for i in range(len(parts), 0, -1):
        prefix = ".".join(parts[:i])
        if prefix in table:
            return prefix
    return None


class ImportsMixin:
    """Code's import checks. It reads Code's available modules, follows a module name's literal
    with NamesMixin's literal, and adds its findings with Code's add."""

    def check_import(self, node: ast.Import | ast.ImportFrom) -> None:
        """An import statement: what it imports, by full name, as imported() checks it. A relative
        import is the files' own."""
        if isinstance(node, ast.ImportFrom):
            if node.level or not node.module:
                return
            self.imported([node.module, *(f"{node.module}.{a.name}" for a in node.names if a.name != "*")], [node.module], node)
        else:
            names = [alias.name for alias in node.names]
            self.imported(names, names, node)

    def imported(self, names: Iterable[str], modules: Iterable[str], node: ast.stmt | ast.expr) -> None:
        """The findings for importing `names`, modules or what they hold, by full name: once per rule
        and module matched, and once per top-level module of `modules` that isn't available."""
        seen = set()
        for name in names:
            for rule, table in (("network", NETWORK_MODULES), ("browser", BROWSER_MODULES), ("system", SYSTEM_MODULES)):
                match = matching(name, table)
                if match and (rule, match) not in seen:
                    seen.add((rule, match))
                    self.add(rule, match, node, f"Imports {match}, which {table[match]}")
        if self.available is None:
            return
        for top in dict.fromkeys(name.partition(".")[0] for name in modules):
            if top not in self.available:
                self.add("unlisted-import", top, node, f"Imports {top}, which {self.available.why}")

    def check_dynamic_import(self, name: str, node: ast.Call) -> None:
        """__import__ or importlib.import_module: on a literal, the import it makes, and otherwise
        a finding, since the scan can't tell what it imports."""
        module_name = self.literal(argument(node, 0, {"name"}))
        if isinstance(module_name, str):
            self.imported([module_name], [module_name], node)
        else:
            self.add("dynamic-code", name, node, f"Calls {name} on a module name that isn't a literal, so the scan can't tell what it imports")
