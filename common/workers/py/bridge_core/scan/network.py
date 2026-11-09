"""How the scan reads the URLs and hosts code names: the calls that contact a host, the literal URLs
given to calls that may fetch them, and the hosts a file's literals name."""

from __future__ import annotations

import ast
import re

from bridge_core.scan.nodes import docstrings
from bridge_core.scan.vocabulary import (
    CODE_BUILTINS,
    FETCH_METHODS,
    HOST_CALLS,
    URL_KEYWORDS,
    URL_TOOLS,
)

URL = re.compile(r"(?i)^(?:https?|wss?|ftps?)://(?:[^/?#@]*@)?(\[[0-9a-f:.]*\]|[^/?#:@\s]*)(?=[:/?#]|$)")
HOST = re.compile(r"(?i)^(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*)$")


class NetworkMixin:
    """Code's reading of URLs and hosts. It follows names with NamesMixin's dotted and is_imported,
    and adds its findings with Code's add."""

    def contacts(self, name: str, node: ast.Call, target: ast.expr | None) -> None:
        """A call that contacts a host, with the host its `target` names when that's a literal."""
        hosts, readable = self.hosts(target, name in HOST_CALLS)
        if hosts:
            message = f"Calls {name}, which contacts {', '.join(sorted(hosts))}"
        elif target is None or readable:
            message = f"Calls {name}, which reaches other hosts"
        else:
            message = f"Calls {name} on a host the scan can't read, since it isn't a literal"
        self.add("network", name, node, message, hosts)

    def check_url(self, name: str, node: ast.Call) -> None:
        """A call given a literal URL, which it may fetch: imported functions and methods whose
        names fetch, apart from those that only handle URLs."""
        func = node.func
        if name in CODE_BUILTINS or name.startswith(URL_TOOLS):
            return
        if not self.is_imported(func) and not (isinstance(func, ast.Attribute) and func.attr in FETCH_METHODS):
            return
        for target in [*node.args[:1], *(k.value for k in node.keywords if k.arg in URL_KEYWORDS)]:
            prefix, _ = self.text_prefix(target)
            if prefix is not None and URL.match(prefix):
                hosts, _ = self.hosts(target)
                url = f"a URL of {', '.join(sorted(hosts))}" if hosts else "a URL whose host isn't a literal"
                self.add("network", name, node, f"Gives {name} {url}, which it may fetch", hosts)
                return

    def text_prefix(self, node: ast.AST | None) -> tuple[str | None, bool]:
        """The literal start of a string expression and whether that's all of it, or (None, False)."""
        value = self.literal(node)
        if isinstance(value, str):
            return value, True
        if isinstance(node, ast.JoinedStr):
            prefix = ""
            for part in node.values:
                if isinstance(part, ast.Constant):
                    prefix += part.value
                    continue
                inner, whole = self.text_prefix(part.value)
                if inner is None or part.format_spec is not None or part.conversion != -1:
                    return prefix, False
                prefix += inner
                if not whole:
                    return prefix, False
            return prefix, True
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
            left, whole = self.text_prefix(node.left)
            if left is None or not whole:
                return left, False
            right, whole = self.text_prefix(node.right)
            return (left, False) if right is None else (left + right, whole)
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Mod):
            left, _ = self.text_prefix(node.left)
            return (None, False) if left is None else (left.partition("%")[0], False)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "format":
            left, _ = self.text_prefix(node.func.value)
            return (None, False) if left is None else (left.partition("{")[0], False)
        return None, False

    def hosts(self, node: ast.expr | None, bare: bool = False) -> tuple[set[str], bool]:
        """The host that a URL argument names, or with `bare` a host or a (host, port) address, as a
        set, and whether it's readable."""
        if bare and isinstance(node, ast.Tuple) and node.elts:
            node = node.elts[0]
        prefix, whole = self.text_prefix(node) if node is not None else (None, False)
        if prefix is None:
            return set(), False
        host = host_of(prefix, whole)
        if host is None and bare and whole and HOST.fullmatch(prefix):
            host = prefix.lower()
        return ({host} if host else set()), host is not None

    def literal_hosts(self) -> set[str]:
        """The hosts that the code's string literals name in URLs, its docstrings aside."""
        skipped = docstrings(self.nodes)
        # Literals that go on in another string, so their host may be cut short
        for node in self.nodes:
            if isinstance(node, ast.JoinedStr):
                skipped.update(id(part) for part in node.values[:-1])
            elif isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Mod)):
                skipped.add(id(node.left))
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "format":
                skipped.add(id(node.func.value))
        hosts = (
            host_of(node.value, True)
            for node in self.nodes
            if isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in skipped
        )
        return {host for host in hosts if host}


def host_of(text: str, whole: bool) -> str | None:
    """The host a URL names at the start of `text`, lowercased, or None. When `whole` is False, the
    text may go on, so a host that reaches its end may be cut short and isn't one."""
    match = URL.match(text)
    if not match:
        return None
    host = match.group(1).lower()
    if not host or not HOST.match(host) or (match.end() == len(text) and not whole):
        return None
    return host
