"""Imports and the bodies with their own scope in a Python step, as the Walker reads them: functions,
classes, type aliases, lambdas and comprehensions."""

from __future__ import annotations

import ast
from collections.abc import Iterable

from bridge_core.analysis.names import (
    COMPREHENSIONS,
    Function,
    class_bases,
    outer_arguments,
    parameter_names,
    summarize,
    type_parameters,
    walrus_targets,
)


class ScopesMixin:
    """The Walker's imports, and its bodies with their own scope. A function's or class's body is
    read at a greater depth, where names belong to that body; a lambda or comprehension runs where
    it's written, so what it reads is the step's too."""


    def visit_Import(self, node: ast.Import) -> None:
        """Reads an import: it adds each module to the step's imports, and binds the name it gives."""
        for alias in node.names:
            bound = alias.asname or alias.name.split(".")[0]
            self.module(node, alias.name, None, alias.asname)
            self.bind_alias(bound, alias.name if alias.asname else bound, node)

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        """Reads a from import: it adds each name to the step's imports and binds it, but for *,
        which is an issue and makes the step opaque at its top level."""
        module = "." * node.level + (node.module or "")
        for alias in node.names:
            self.module(node, module, alias.name, alias.asname)
            if alias.name == "*":
                self.p.issue("import-star", f"from {module} import * can bind any name, so the names it brings aren't followed", self.step.id, self.line(node), self.column(node))
                if not self.depth:
                    self.step.opaque = True
                continue
            self.bind_alias(alias.asname or alias.name, f"{module}.{alias.name}", node)

    def module(self, node: ast.Import | ast.ImportFrom, module: str, name: str | None, alias: str | None) -> None:
        """Adds an import to the step's imports."""
        if module == "argparse":
            self.p.argparse = True
        self.p.modules.append({"module": module, "name": name, "alias": alias, "step": self.step.id, "line": self.line(node), "_index": self.step.index, "_seq": self.p.next()})

    def bind_alias(self, name: str, path: str, node: ast.Import | ast.ImportFrom) -> None:
        """Binds the name an import gives as an alias of its dotted path, in the step or in the
        scope that imports it."""
        if self.depth:
            self.scoped_aliases[-1][name] = path
            return
        self.store(name, node)
        self.p.aliases[name] = path

    def visit_FunctionDef(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        """Reads a function definition: its decorators, with the widgets an interact decorator makes,
        and its defaults, which run here, the name it binds, then its body in its own scope."""
        interacted = self.interact_decorators(node)
        for decorator in node.decorator_list:
            self.visit(decorator)
        for part in outer_arguments(node.args):
            self.visit(part)
        self.store(node.name, node)
        if not self.depth:
            reads, writes = summarize(node)
            self.p.functions[node.name] = Function(reads, writes, node)
            if interacted:
                # interact calls the function it decorates, at once
                self.load(node.name, node)
        self.nested(node.body)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        """Reads a class definition: its decorators and bases, which run here, the name it binds,
        then its body in its own scope."""
        for part in node.decorator_list:
            self.visit(part)
        bases = class_bases(node)
        self.type_parameters |= {id(name) for name in parameter_names(bases, type_parameters(node))}
        for part in bases:
            self.visit(part)
        self.store(node.name, node)
        if not self.depth:
            reads, writes = summarize(node)
            self.p.functions[node.name] = Function(reads, writes, None)
            self.p.classes.add(node.name)
        self.nested(node.body)

    def visit_TypeAlias(self, node: ast.TypeAlias) -> None:
        """A type statement: its value is read when it's used, as a function's body is."""
        self.store(node.name.id, node.name)
        if not self.depth:
            reads, _ = summarize(node)
            self.p.functions[node.name.id] = Function(reads, set(), None)

    def visit_Lambda(self, node: ast.Lambda) -> None:
        """Reads a lambda: its defaults, then its body in its own scope."""
        for part in outer_arguments(node.args):
            self.visit(part)
        self.scope(node, [node.body])

    def visit_comprehension_scope(self, node: ast.ListComp | ast.SetComp | ast.DictComp | ast.GeneratorExp) -> None:
        """Reads a comprehension: its parts in its own scope."""
        parts = [node.elt] if not isinstance(node, ast.DictComp) else [node.key, node.value]
        for generator in node.generators:
            parts += [generator.iter, *generator.ifs]
        self.scope(node, parts)

    visit_ListComp = visit_SetComp = visit_DictComp = visit_GeneratorExp = visit_comprehension_scope

    def scope(self, node: ast.Lambda | ast.ListComp | ast.SetComp | ast.DictComp | ast.GeneratorExp, parts: list[ast.expr]) -> None:
        """A lambda or comprehension: it runs where it's written, so what it reads is the step's."""
        if not self.depth:
            reads, _ = summarize(node)
            for name in sorted(reads):
                self.load(name, node)
        self.nested(parts)
        if isinstance(node, COMPREHENSIONS):
            for target in walrus_targets(node):
                self.store(target.id, target)

    def nested(self, nodes: Iterable[ast.AST]) -> None:
        """Reads nodes in the scope of a function, class, lambda or comprehension body."""
        self.depth += 1
        self.scoped_aliases.append({})
        try:
            for node in nodes:
                self.visit(node)
        finally:
            self.depth -= 1
            self.scoped_aliases.pop()
