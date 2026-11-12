"""How the command checks a brick library against the managed Python environment: the modules the
environment's base and the library's declared packages give, what its pyproject.toml, or a format-4
workspace's pyenv.json, declares, and the files the check leaves out, its tests and the modules its
browser-exclude lists."""

from __future__ import annotations

import tomllib
from collections.abc import Iterable, Mapping
from typing import Any

# Why an import that isn't available is a finding, checked against the managed environment
UNDECLARED = "neither the environment's base nor the packages its library declares give"


def environment_modules(
    lock: Mapping[str, Any], environment: Mapping[str, Any], declared: Iterable[str], declared_in: str = "[tool.bricks] packages"
) -> list[str]:
    """The top-level modules that a library's code may import in the managed Python environment,
    besides the standard library and its own: those of the environment's base and of the
    packages the library declares, with what they depend on, by the lock's `imports`, sorted.
    `environment` is the assets' environment.json, with its base and its allow-list as `packages`.
    Raises ValueError naming the declared packages that neither the base nor the allow-list holds,
    and `declared_in`, where the library declares them: a base package may be declared, though
    it's there already."""
    off = [name for name in declared if name not in environment.get("base", []) and name not in environment.get("packages", [])]
    if off:
        raise ValueError(f"{declared_in} names {', '.join(off)}, which the environment doesn't allow")
    packages = lock.get("packages", {})
    found, todo = set(), [*environment.get("base", []), *declared]
    while todo:
        name = todo.pop()
        if name in found or name not in packages:
            continue
        found.add(name)
        todo.extend(packages[name].get("depends", []))
    return sorted({module for name in found for module in packages[name].get("imports", [])})


def library_settings(text: str) -> tuple[list[str], list[str]]:
    """What a library's pyproject.toml says in [tool.bricks]: the packages it declares, and the
    module paths its browser-exclude lists."""
    bricks = tomllib.loads(text).get("tool", {}).get("bricks", {})
    return list(bricks.get("packages", [])), list(bricks.get("browser-exclude", []))


def is_test(path: str) -> bool:
    """Whether a file is a test's, by pytest's names: test_*.py or *_test.py, or under tests/."""
    parts = path.split("/")
    return "tests" in parts[:-1] or parts[-1].startswith("test_") or parts[-1].endswith("_test.py")


def browser_excluded(path: str, excluded: Iterable[str]) -> bool:
    """Whether a library's file, by its path from the library's folder, such as examples/db/duckdb.py,
    is one of the modules its browser-exclude lists, or under one."""
    top, _, rest = path.partition("/")
    return any(rest == f"{module.replace('.', '/')}.py" or rest.startswith(f"{module.replace('.', '/')}/") for module in excluded)
