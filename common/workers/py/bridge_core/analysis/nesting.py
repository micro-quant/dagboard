"""The guards that keep the parser and the walker from overflowing the stack, which stops Pyodide's
runtime: how deep code nests, found from its tokens or its syntax tree. parse gives the syntax tree
of code shallow enough to read."""

from __future__ import annotations

import ast
import io
import tokenize

# How deep code may nest before it's parsed, as its tokens estimate it. Pyodide's stack overflows,
# which stops the runtime, when its parser meets a few thousand levels.
MAX_NESTING = 500
# The deepest syntax tree the walker reads, in nodes, which keeps it far from the recursion limit
MAX_DEPTH = 100
TOO_DEEP = "The code nests too deeply to read"
# Keywords that nest an expression, as an operator does
NESTING_KEYWORDS = {"if", "else", "lambda", "not", "await", "yield", "and", "or", "in", "is", "for", "from"}


def parse(code: str) -> ast.Module | None:
    """The code's syntax tree, or None when it doesn't parse or nests too deeply to."""
    if nesting_too_deep(code):
        return None
    try:
        return ast.parse(code)
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return None


def nesting_too_deep(code: str) -> tuple[int, int] | None:
    """Where code first nests more than MAX_NESTING deep, as a line and a column from 1, or None,
    found from its tokens without parsing it. An indent counts two levels, an open bracket one, and
    each operator, dot or nesting keyword since the last comma in its brackets one, which counts at
    least as many levels as the syntax tree has."""
    counts, total, indent = [0], 0, 0
    try:
        for token in tokenize.generate_tokens(io.StringIO(code).readline):
            kind, text = token.type, token.string
            if kind == tokenize.INDENT:
                indent += 1
            elif kind == tokenize.DEDENT:
                indent -= 1
            elif kind == tokenize.NEWLINE:
                counts, total = [0], 0
            elif kind == tokenize.OP and text in ("(", "[", "{"):
                counts.append(0)
            elif kind == tokenize.OP and text in (")", "]", "}"):
                if len(counts) > 1:
                    total -= counts.pop()
            elif kind == tokenize.OP and text in (",", ";"):
                total -= counts[-1]
                counts[-1] = 0
            elif kind == tokenize.OP or (kind == tokenize.NAME and text in NESTING_KEYWORDS):
                counts[-1] += 1
                total += 1
            if 2 * indent + len(counts) + total > MAX_NESTING:
                return token.start[0], token.start[1] + 1
    except (tokenize.TokenError, SyntaxError, UnicodeEncodeError):
        # The parser reports what the tokenizer can't read, such as a lone surrogate from JSON
        pass
    return None


def too_deep(tree: ast.AST, code: str) -> tuple[int | None, int | None] | None:
    """Where the tree first gets deeper than MAX_DEPTH, as a line and a column from 1, or None."""
    lines = code.split("\n")
    stack: list[tuple[ast.AST, int, tuple[int | None, int | None]]] = [(tree, 0, (None, None))]
    while stack:
        node, depth, place = stack.pop()
        if hasattr(node, "lineno") and node.lineno <= len(lines):
            column = len(lines[node.lineno - 1].encode("utf-8")[: node.col_offset].decode("utf-8", "ignore")) + 1
            place = node.lineno, column
        if depth > MAX_DEPTH:
            return place
        stack.extend((child, depth + 1, place) for child in ast.iter_child_nodes(node))
    return None
