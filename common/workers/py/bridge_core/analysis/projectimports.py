"""How the project reader finds which of a project's files a file's code reaches: the files its
imports resolve to, the top-level package it imports from outside the project, and the files its
text literals name by their path."""

from __future__ import annotations

import posixpath
import sys
from collections.abc import Iterable


def resolve(importer: str, name: str, names: list[str], level: int, paths: set[str]) -> tuple[list[str], str | None]:
    """The project's files an import reaches, and the top-level module it names when that is neither
    the project's nor the standard library's, or None. A relative import is resolved from the
    importer's package. An absolute one is looked for from the importer's folder up, as running it
    from there would find it, and in a src folder on the way."""
    here = posixpath.dirname(importer)
    if level:
        for _ in range(level - 1):
            here = posixpath.dirname(here)
        targets = [t for t in (find(here, f"{name}.{n}" if name else n, paths) for n in names) if t]
        if not targets:
            targets = [t for t in [find(here, name, paths) if name else join(here, "__init__.py")] if t in paths]
        return targets, None
    for root in roots(here, paths):
        target = find(root, name, paths)
        if target is None and not is_package(join(root, name.replace(".", "/")), paths):
            continue
        subs = [t for t in (find(root, f"{name}.{n}", paths) for n in names) if t]
        return subs or ([target] if target else []), None
    top = name.split(".")[0]
    return [], None if top in sys.stdlib_module_names or top == "" else top


def roots(here: str, paths: set[str]) -> list[str]:
    """The folders an absolute import is looked for from: the importer's folder and each one above
    it, nearest first, each followed by its src folder when it has one."""
    found = []
    while True:
        found.append(here)
        if any(p.startswith(join(here, "src") + "/") for p in paths):
            found.append(join(here, "src"))
        if here == "":
            return found
        here = posixpath.dirname(here)


def find(root: str, name: str, paths: set[str]) -> str | None:
    """The file a dotted module name is, from a folder: its module or its package's __init__.py, or None."""
    relative = name.replace(".", "/")
    for candidate in (join(root, f"{relative}.py"), join(root, relative, "__init__.py")):
        if candidate in paths:
            return candidate
    return None


def is_package(folder: str, paths: set[str]) -> bool:
    """Whether a folder holds modules, as a namespace package with no __init__.py does."""
    return any(p.startswith(folder + "/") and p.endswith(".py") for p in paths)


def join(*parts: str) -> str:
    """A path joined from its parts, leaving out the empty ones, as the project's top folder, "", is."""
    return posixpath.join(*[p for p in parts if p])


def reads(importer: str, literals: Iterable[str], paths: set[str]) -> set[str]:
    """The project's files that a file's text literals name by their path, from the project's folder
    or the file's own, such as "data/orders.csv" for sales/data/orders.csv."""
    here = posixpath.dirname(importer)
    found: set[str] = set()
    for literal in literals:
        text = literal.strip().replace("\\", "/")
        while text.startswith("./"):
            text = text[2:]
        if "\n" in text or "." not in posixpath.basename(text) or text.startswith("/") or "://" in text:
            continue
        near = posixpath.normpath(join(here, text))
        found.update(p for p in paths if p != importer and (p == text or p == near or p.endswith("/" + text)))
    return found
