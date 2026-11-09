"""The statements that bind or change names in a Python step, as the Walker reads them:
assignments, for loops, with and except clauses, del, the walrus operator and match patterns, and
what an assignment at the step's top level binds (frames, figures, widgets and literals)."""

from __future__ import annotations

import ast
from collections.abc import Sequence

from bridge_core.analysis.names import root


class AssignmentsMixin:
    """The Walker's assignments and the other statements that bind names. It uses the Walker's
    names (store, mutate, use, load) and its values' and parameters' mixins."""


    def assign(self, target: ast.expr) -> None:
        """Binds an assignment's target: a name, each name of a tuple or list, or, for an item or
        an attribute, a change to the name it starts from."""
        if isinstance(target, ast.Name):
            self.store(target.id, target)
        elif isinstance(target, (ast.Tuple, ast.List)):
            for element in target.elts:
                self.assign(element)
        elif isinstance(target, ast.Starred):
            self.assign(target.value)
        elif isinstance(target, (ast.Subscript, ast.Attribute)):
            self.visit(target.value)
            if isinstance(target, ast.Subscript):
                self.visit(target.slice)
            self.mutate(root(target), target)

    def visit_Assign(self, node: ast.Assign) -> None:
        """Reads an assignment: its value, then its targets, and what it binds at the step's top level.
        A widget it makes, or a sys.argv item it converts, is a parameter by the name it binds."""
        single = node.targets[0].id if len(node.targets) == 1 and isinstance(node.targets[0], ast.Name) else None
        if single and isinstance(node.value, ast.Call) and self.widget_class(node.value):
            self.widget(node.value, single)
        if single:
            value, conversion = node.value, None
            if isinstance(value, ast.Call) and len(value.args) == 1 and not value.keywords:
                value, conversion = value.args[0], value.func
            if self.argv_position(value) is not None:
                self.argv[id(value)] = single, conversion
        self.visit(node.value)
        facts = self.facts(node.value)
        for target in node.targets:
            self.assign(target)
        if single and isinstance(node.value, ast.Call) and isinstance(node.value.func, ast.Name) and node.value.func.id in self.p.classes:
            self.p.instances.add(single)
        if not self.depth:
            self.track(node.targets, node.value, node, *facts)

    def visit_AnnAssign(self, node: ast.AnnAssign) -> None:
        """Reads an annotated assignment as an assignment, and not its annotation."""
        if node.value:
            self.visit(node.value)
            facts = self.facts(node.value)
        self.assign(node.target)
        if node.value and not self.depth:
            self.track([node.target], node.value, node, *facts)

    def visit_AugAssign(self, node: ast.AugAssign) -> None:
        """Reads an augmented assignment, such as x += 1: a use and a change of the name it starts
        from."""
        target = node.target
        if isinstance(target, ast.Name):
            self.load(target.id, target)
            self.visit(node.value)
            if not self.depth:
                self.p.bindings[target.id] = self.p.bindings.get(target.id, 0) + 1
            self.mutate(target.id, target)
        else:
            self.visit(target.value)
            if isinstance(target, ast.Subscript):
                self.visit(target.slice)
            self.visit(node.value)
            self.mutate(root(target), target)

    def facts(self, value: ast.expr) -> tuple[bool, bool, bool]:
        """What a value is, before its assignment rebinds the names it reads: a frame, a figure, a widget."""
        return self.frame_valued(value), self.figure_valued(value), bool(self.widget_class(value))

    def track(
        self,
        targets: Sequence[ast.expr],
        value: ast.expr,
        statement: ast.stmt,
        frame: bool,
        figure: bool,
        widget: bool,
    ) -> None:
        """What an assignment at the step's top level binds: frames, figures, widgets and literals."""
        for target in targets:
            if isinstance(target, ast.Name):
                if frame:
                    self.p.frames.add(target.id)
                if figure:
                    self.p.figures.add(target.id)
                if widget:
                    self.p.widgets.add(target.id)
                if statement is self.top:
                    self.constant(target.id, target, value)
            elif isinstance(target, (ast.Tuple, ast.List)):
                names = [e for e in target.elts if isinstance(e, ast.Name)]
                if figure:
                    self.p.figures |= {n.id for n in names}
                if (
                    statement is self.top
                    and isinstance(value, (ast.Tuple, ast.List))
                    and len(value.elts) == len(target.elts) == len(names)
                ):
                    for name, element in zip(names, value.elts):
                        self.constant(name.id, name, element)

    def constant(self, name: str, node: ast.Name, value: ast.expr) -> None:
        """Records a name bound to a literal other than None as a constant, which may become a
        parameter."""
        found = self.literal(value)
        if found and found[1] != "NoneType":
            self.p.constants[name] = (self.step.index, self.line(node), found[0], found[1], self.p.next())

    def visit_For(self, node: ast.For | ast.AsyncFor) -> None:
        """Reads a for loop: its iterable, then its target, then its body and else clause."""
        self.visit(node.iter)
        self.assign(node.target)
        for statement in [*node.body, *node.orelse]:
            self.visit(statement)

    visit_AsyncFor = visit_For

    def visit_withitem(self, node: ast.withitem) -> None:
        """Reads a with clause: its context manager, then the target it binds with as."""
        self.visit(node.context_expr)
        if node.optional_vars:
            self.assign(node.optional_vars)

    def visit_ExceptHandler(self, node: ast.ExceptHandler) -> None:
        """Reads an except clause: its exception type, the name it binds with as, then its body."""
        if node.type:
            self.visit(node.type)
        if node.name:
            self.store(node.name, node)
        for statement in node.body:
            self.visit(statement)

    def visit_Delete(self, node: ast.Delete) -> None:
        """Reads a del statement: deleting a name uses it, and deleting an item or an attribute
        changes the name it starts from."""
        for target in node.targets:
            if isinstance(target, ast.Name):
                if not self.depth:
                    self.use(target.id, target)
            else:
                self.assign(target)

    def visit_NamedExpr(self, node: ast.NamedExpr) -> None:
        """Reads an assignment expression, x := value: its value, then the name it binds."""
        self.visit(node.value)
        self.assign(node.target)

    def visit_MatchAs(self, node: ast.MatchAs) -> None:
        """Reads a match pattern that captures, such as case x or case [y] as x: its pattern, then
        the name it binds."""
        if node.pattern:
            self.visit(node.pattern)
        if node.name:
            self.store(node.name, node)

    def visit_MatchStar(self, node: ast.MatchStar) -> None:
        """Reads a sequence pattern's *rest, which binds its name."""
        if node.name:
            self.store(node.name, node)

    def visit_MatchMapping(self, node: ast.MatchMapping) -> None:
        """Reads a mapping pattern, then the name its **rest binds."""
        self.generic_visit(node)
        if node.rest:
            self.store(node.rest, node)
