"""How the Python analysis reads names from a syntax tree without running it: the dotted path an
attribute chain names, the name an expression starts from, and the global names a function, class,
lambda, comprehension or type statement reads and binds when it runs."""

from __future__ import annotations

import ast
from collections.abc import Iterable, Iterator, Sequence

COMPREHENSIONS = (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)


class Function:
    """A function, class or type statement a step defines: the global names it reads when it runs,
    those it binds, and a function's syntax tree, whose defaults interact reads."""

    def __init__(self, reads: set[str], writes: set[str], node: ast.FunctionDef | ast.AsyncFunctionDef | None):
        self.reads = reads
        self.writes = writes
        self.node = node


def dotted(node: ast.expr | None) -> str | None:
    """`a.b.c` for a chain of names and attributes, else None."""
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if not isinstance(node, ast.Name):
        return None
    parts.append(node.id)
    return ".".join(reversed(parts))


def root(node: ast.expr) -> str | None:
    """The name an expression starts from, such as df for df["a"].fillna(0), or None."""
    while True:
        if isinstance(node, (ast.Attribute, ast.Subscript)):
            node = node.value
        elif isinstance(node, ast.Call):
            node = node.func
        elif isinstance(node, ast.Name):
            return node.id
        else:
            return None


def walrus_targets(comprehension: ast.AST) -> list[ast.Name]:
    """The names a comprehension's assignment expressions bind, as Name nodes, which belong to the
    scope around it (PEP 572), through the comprehensions it holds but not its lambdas."""
    found, stack = [], [comprehension]
    while stack:
        node = stack.pop()
        if isinstance(node, ast.NamedExpr) and isinstance(node.target, ast.Name):
            found.append(node.target)
        if not isinstance(node, ast.Lambda):
            stack += reversed(list(ast.iter_child_nodes(node)))
    return found


def summarize(
    node: ast.FunctionDef
    | ast.AsyncFunctionDef
    | ast.Lambda
    | ast.ClassDef
    | ast.TypeAlias
    | ast.ListComp
    | ast.SetComp
    | ast.DictComp
    | ast.GeneratorExp,
) -> tuple[set[str], set[str]]:
    """The global names a function, class, lambda or comprehension reads when it runs, and those it
    binds through a global statement."""
    loads: set[str]
    stores: set[str]
    nested: list[
        ast.FunctionDef
        | ast.AsyncFunctionDef
        | ast.Lambda
        | ast.ClassDef
        | ast.TypeAlias
        | ast.ListComp
        | ast.SetComp
        | ast.DictComp
        | ast.GeneratorExp
    ]
    body: list[ast.stmt] | list[ast.expr]
    bound, declared, loads, stores, nested = set(), set(), set(), set(), []
    params = type_parameters(node)
    bound |= params
    if isinstance(node, ast.TypeAlias):
        body = [node.value]
    elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
        args = node.args
        bound |= {a.arg for a in [*args.posonlyargs, *args.args, *args.kwonlyargs, args.vararg, args.kwarg] if a}
        body = [node.body] if isinstance(node, ast.Lambda) else node.body
    elif isinstance(node, ast.ClassDef):
        body = node.body
    else:
        body = [node.elt] if not isinstance(node, ast.DictComp) else [node.key, node.value]
        for generator in node.generators:
            body += [generator.target, generator.iter, *generator.ifs]
    for child in scope_nodes(body):
        if isinstance(child, ast.Name):
            (loads if isinstance(child.ctx, ast.Load) else stores).add(child.id)
        elif isinstance(child, (ast.Import, ast.ImportFrom)):
            stores |= {(a.asname or a.name).split(".")[0] for a in child.names if a.name != "*"}
        elif isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            stores.add(child.name)
            nested.append(child)
        elif isinstance(child, ast.Lambda):
            nested.append(child)
        elif isinstance(child, COMPREHENSIONS):
            # A walrus in a comprehension binds its name in the scope around it
            stores |= {target.id for target in walrus_targets(child)}
            nested.append(child)
        elif isinstance(child, ast.Global):
            declared |= set(child.names)
        elif isinstance(child, ast.Nonlocal):
            bound |= set(child.names)
        elif isinstance(child, ast.ExceptHandler) and child.name:
            stores.add(child.name)
        elif isinstance(child, (ast.MatchAs, ast.MatchStar)) and child.name:
            stores.add(child.name)
        elif isinstance(child, ast.MatchMapping) and child.rest:
            stores.add(child.rest)
        elif isinstance(child, ast.TypeAlias):
            stores.add(child.name.id)
            nested.append(child)
    local = (bound | stores) - declared
    reads = loads - local
    writes = stores & declared
    for inner in nested:
        inner_reads, inner_writes = summarize(inner)
        # A class's own names aren't visible to its methods, but its type parameters are
        reads |= inner_reads - params if isinstance(node, ast.ClassDef) else inner_reads - local
        writes |= inner_writes
    return reads, writes


def scope_nodes(nodes: Sequence[ast.AST]) -> Iterator[ast.AST]:
    """The nodes evaluated in a scope: inside a nested function, class, lambda or comprehension, only
    what runs where it's defined (decorators, defaults, bases), and nothing of a type statement's
    value or of an annotation, which are read only when asked."""
    stack, own = list(reversed(nodes)), set()
    while stack:
        node = stack.pop()
        if id(node) in own:
            continue
        yield node
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            stack += [*getattr(node, "decorator_list", []), *outer_arguments(node.args)]
        elif isinstance(node, ast.ClassDef):
            bases = class_bases(node)
            own |= {id(name) for name in parameter_names(bases, type_parameters(node))}
            stack += [*node.decorator_list, *bases]
        elif isinstance(node, ast.TypeAlias):
            pass
        elif isinstance(node, COMPREHENSIONS):
            stack.append(node.generators[0].iter)
        elif isinstance(node, ast.AnnAssign):
            stack += [n for n in (node.value, node.target) if n]
        else:
            stack += reversed(list(ast.iter_child_nodes(node)))


def outer_arguments(args: ast.arguments) -> list[ast.expr]:
    """A function's or lambda's defaults, which run where it's defined."""
    return [*args.defaults, *(d for d in args.kw_defaults if d)]


def type_parameters(node: ast.AST) -> set[str]:
    """The names of a generic function's, class's or type statement's type parameters, such as T for
    class Box[T]."""
    return {param.name for param in getattr(node, "type_params", ())}


def class_bases(node: ast.ClassDef) -> list[ast.expr]:
    """A class's bases and its keywords' values, such as a metaclass, which run where it's defined."""
    return [*node.bases, *(k.value for k in node.keywords)]


def parameter_names(nodes: Iterable[ast.AST], params: set[str]) -> list[ast.Name]:
    """The Name nodes in expressions that read one of a generic class's type parameters, which its
    bases can, as Base[T]."""
    if not params:
        return []
    return [n for node in nodes for n in ast.walk(node) if isinstance(n, ast.Name) and n.id in params]
