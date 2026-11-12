"""The managed Python environment, which bounds what a brick imports: the standard library, the
base that the worker loaded at start, its library's own modules, and the allow-listed packages its
library declares in its pyproject.toml's [tool.bricks] packages, with what they depend on.

The environment comes in the host's wheel (ENVIRONMENT_FILE), and the worker gives the lock it
started from with use_lock(). A library brick is checked against its library's declaration, which
Start's packages bring in its pyproject.toml (use_start_library): the assets hold no library, so
the environment's own list of libraries' declarations is empty. A temporary brick's code, the
workspace's own, may import any allow-listed package.

The worker loads no package of the lock for a module that Start's packages hold
(use_start_packages), such as a default library whose package the app gives from its source's
repo: the module imports from those files, and a lock that holds a wheel of the same library, as
an earlier release's did, leaves it unloaded.

The rules in use are this module's `environment`, None until both the environment and the lock
are given, when nothing bounds what a brick imports."""

import json
import os
import sys
from collections.abc import Iterable
from typing import Any

from pyodide_host.locating import locate

# The managed environment, as build/assets.ts puts it in the host's wheel: at its top, beside this package
ENVIRONMENT_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "pyodide_host_environment.json")

# The packages of the worker's own code, which the base holds besides numpy, pandas and protobuf
HOST_PACKAGES = ("bridge-core", "pyodide-host")
# Modules a Pyodide runtime gives without a package of its lock
RUNTIME_MODULES = {"pyodide", "js", "pyodide_js", "_pyodide", "__main__"}
# A library's file in Start's packages that says what it declares
PYPROJECT = "pyproject.toml"


class Refused(Exception):
    """A brick's import that the managed environment refuses, with why."""


class Environment:
    """The managed environment's rules, from the environment and the lock the worker started from:
    the modules of the base, those of the allow-list's packages, by package, and what each library
    declares."""

    def __init__(self, environment: dict[str, Any], lock: dict[str, dict[str, Any]]) -> None:
        self.lock = lock
        # Never loaded, even where a package depends on one, such as networkx on matplotlib in Pyodide's lock
        self.never = set(environment.get("never", []))
        self.base_packages = self.closure([*environment["base"], *HOST_PACKAGES])
        # What a library may declare: the base, which is loaded already, and the allow-list
        self.declarable = set(environment["base"]) | set(environment["packages"])
        self.allowed = set(environment["packages"]) - self.never
        self.optional = self.closure(self.allowed) - self.base_packages
        self.base = {module for name in self.base_packages for module in lock[name].get("imports", [])}
        # Each top-level module a lock's package gives: the first, by name
        self.packages: dict[str, str] = {}
        for name in sorted(lock):
            for module in lock[name].get("imports", []):
                self.packages.setdefault(module, name)
        self.libraries = {library: set(declared) for library, declared in environment["libraries"].items()}
        # The top-level modules that Start's packages hold, which no package of the lock gives
        self.provided: set[str] = set()

    def closure(self, names: Iterable[str]) -> set[str]:
        """The packages `names` and what they depend on, those the lock has, but those it never holds."""
        found, todo = set(), list(names)
        while todo:
            name = todo.pop()
            if name in self.lock and name not in found and name not in self.never:
                found.add(name)
                todo.extend(self.lock[name].get("depends", []))
        return found

    def declare(self, library: str, declared: list[str]) -> None:
        """Records what a library that Start's packages bring declares, refusing a package that is in
        neither the base nor the allow-list."""
        off = [name for name in declared if name not in self.declarable or name in self.never]
        if off:
            raise Refused(f"{library}'s {PYPROJECT} declares {', '.join(off)} in [tool.bricks] packages, which isn't in dagboard.ai's environment")
        self.libraries[library] = set(declared)

    def refusal(self, module: str, library: str | None) -> str | None:
        """Why a brick's import of top-level `module` is refused, for code of `library`, or None:
        any allow-listed package for None, the workspace's own code."""
        if module in sys.stdlib_module_names or module in RUNTIME_MODULES or module in self.base or module in self.libraries:
            return None
        package = self.packages.get(module)
        if package in self.optional:
            declared = self.libraries.get(library)
            if declared is None or package in self.closure(declared):
                return None
            return f"No module named '{module}' for {library}'s bricks: add \"{package}\" to [tool.bricks] packages in its {PYPROJECT}"
        if package is None and locate(module, {}) is not None:
            # The worker's own code, or a library's files that Start brings
            return None
        return f"No module named '{module}': it isn't in dagboard.ai's environment"

    def loadable(self, module: str) -> bool:
        """Whether the worker may load what gives `module`: a library's wheel, a package of the base or
        the allow-list, or no package. Not for a module that Start's packages hold, which imports
        from their files."""
        if module in self.provided:
            return False
        package = self.packages.get(module)
        return package is None or module in self.libraries or package in self.base_packages or package in self.optional


# The rules in use, once use_lock() has the lock to read the environment with
environment: Environment | None = None
# The environment that use_environment() took, as JSON
environment_json: dict[str, Any] | None = None
# The library that Start's packages bring, and what it declares
start_library: tuple[str, list[str]] | None = None
# The top-level modules that Start's packages hold
start_modules: frozenset[str] = frozenset()


def use_environment(text: str) -> None:
    """Takes the managed environment, an environment.json's text, as the worker's wheel holds it."""
    global environment_json, environment
    environment_json = json.loads(str(text))
    environment = None


def use_lock(text: str) -> None:
    """Takes the lock the worker started from, as JSON text of each package's imports and depends,
    by name: with the environment, it sets the rules imports() keeps."""
    global environment
    if environment_json is not None:
        environment = Environment(environment_json, json.loads(str(text)))
        environment.provided = set(start_modules)
        if start_library is not None:
            environment.declare(*start_library)


def use_start_library(library: tuple[str, list[str]]) -> None:
    """Takes the library that Start's packages bring, and what it declares: raises Refused, and
    keeps none, for a declaration the rules in use refuse."""
    global start_library
    if environment is not None:
        environment.declare(*library)
    start_library = library


def use_start_packages(modules: Iterable[str]) -> None:
    """Takes the top-level modules that Start's packages hold, whose packages in the lock the
    worker then doesn't load."""
    global start_modules
    start_modules = frozenset(start_modules | set(modules))
    if environment is not None:
        environment.provided = set(start_modules)


def use_environment_file() -> None:
    """Takes the managed environment from the host's wheel, where it has one."""
    if os.path.exists(ENVIRONMENT_FILE):
        with open(ENVIRONMENT_FILE, encoding="utf-8") as file:
            use_environment(file.read())
