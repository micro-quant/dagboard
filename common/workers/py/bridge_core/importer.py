"""Imports bricks: a library's from a folder, a library's bundle as a tree of modules, and a
temporary brick from its code, keeping each library brick's module and metadata by its module path
for the runner to find."""

# No `from __future__ import annotations` in this module: compile() and exec() pass a module's
# future imports on to the code they compile, so bricks would get string annotations too.

import copy
import importlib
import importlib.util
import logging
import os
import re
import sys
import types
from collections.abc import Callable, Iterable
from functools import lru_cache
from modulefinder import ModuleFinder
from typing import Any

import faasd_pb2

from bridge_core.meta import extract_metadata

log = logging.getLogger(__name__)

# The imported library bricks, by module path: {module path: (module, metadata, code or None)}
_modules_store = {}

ENTRYPOINT_NAME = "handle"
ENTRYPOINT_PATTERN = "^def\\s+handle\\(.*\\).*\\:"


class MissingFunction(KeyError):
    """A library brick that isn't imported, by its function id."""

    def __init__(self, fnid: str):
        super().__init__(f"Missing function '{fnid}'")


def delete_function(function_id: str) -> None:
    """Forgets the library brick function_id. Raises MissingFunction if there's none."""
    if function_id in _modules_store:
        del _modules_store[function_id]
    else:
        raise MissingFunction(function_id)


def find_function(function_id: str) -> tuple[Callable[..., Any], faasd_pb2.FunctionMetadata, str | None]:
    """The library brick function_id: its entry point, a copy of its metadata, and its code if kept. Raises
    MissingFunction if there's none."""
    mod, meta, code = _modules_store.get(function_id, (None, {}, None))
    if not mod or not meta:
        raise MissingFunction(function_id)
    fn = getattr(mod, ENTRYPOINT_NAME)
    # we need a COPY of the metadata so that it is thread-safe
    return fn, copy.deepcopy(meta), code


def find_functions(query: str, query_is_regex: bool = False) -> dict[str, faasd_pb2.FunctionMetadata]:
    """The metadata of the library bricks whose module path is query, or matches it as a regex."""
    log.info("Finding functions")
    out = {}
    if query_is_regex:
        pattern = re.compile(query)

    def match(x: str) -> bool:
        if query_is_regex:
            return pattern.search(x) is not None
        else:
            return query == x

    for modname, v in _modules_store.items():
        _, modmeta, _ = v
        if match(modname):
            out[modname] = modmeta
    log.debug("Found functions: %s", out)
    return out


def save_module(module: types.ModuleType, code: str | None) -> faasd_pb2.FunctionMetadata:
    """Keeps an imported library brick's module, with its metadata and code, and returns the metadata."""
    log.debug("Saving module: %s", module.__name__)
    sys.modules[module.__name__] = module
    meta = extract_metadata(module, entry_point=ENTRYPOINT_NAME)
    _modules_store[module.__name__] = (module, meta, code)
    return meta


def get_fn(code: str) -> tuple[Callable[..., Any], faasd_pb2.FunctionMetadata]:
    """Imports code as a new module, for one call, and returns its entry point and metadata. It isn't cached, unlike
    analyze_code: what the code does at import can depend on the env vars of the call that imports it. It logs
    nothing, since it runs inside the call, where a host that prints its records would print them to the call's logs."""
    mod, meta = import_code(code)
    fn = getattr(mod, ENTRYPOINT_NAME)
    return fn, meta


# Cached by code, so for imports that all see the same env: the runner gives them an empty one.
@lru_cache(maxsize=1000)
def analyze_code(code: str) -> tuple[types.ModuleType, faasd_pb2.FunctionMetadata]:
    """Imports a temporary brick's code and describes it, once for each code."""
    log.info("Getting metadata")
    return import_code(code)


def import_code(code: str) -> tuple[types.ModuleType, faasd_pb2.FunctionMetadata]:
    """Imports code as a new module, and describes its entry point."""
    mod = types.ModuleType("tmp")
    exec(compile_code(code), mod.__dict__)
    meta = extract_metadata(mod, entry_point=ENTRYPOINT_NAME)
    return mod, meta


# A code object holds no state, so unlike a module it can serve every call that runs the same code.
@lru_cache(maxsize=1000)
def compile_code(code: str) -> types.CodeType:
    """Compiles a temporary brick's code, once for each code."""
    # "<string>", as exec names it: a syntax error's message says so, as in "invalid syntax (<string>, line 3)", and
    # runner.format_stacktrace tells the brick's own frames from other "<string>" ones by their code objects
    return compile(code, "<string>", "exec")


def list_files_with_pattern(directory: str, pattern: str) -> list[str]:
    """The modules in directory's packages whose code matches pattern, leaving out hidden folders, private modules
    and tests."""
    file_list = []
    for root, dirs, files in os.walk(directory):
        # Modify the 'dirs' list in-place to skip directories that start with "."
        dirs[:] = [d for d in dirs if not d.startswith(".")]

        if root.startswith("_"):
            continue
        if not os.path.isfile(os.path.join(root, "__init__.py")):
            continue
        for file_name in files:
            if not file_name.endswith(".py"):
                continue
            if file_name.startswith("_"):
                continue
            fnl = os.path.splitext(file_name)[0].lower()
            if fnl.startswith("test_") or fnl.endswith("_test"):
                continue
            file_path = os.path.join(root, file_name)
            with open(file_path) as file:
                file_contents = file.read()
                if re.search(pattern, file_contents, re.MULTILINE | re.DOTALL):
                    file_list.append(file_path)
    return file_list


REQUIREMENTS_TXT = "requirements.txt"


def list_requirements_txt(directory: str) -> tuple[str, dict[str, str]]:
    """The pinned requirements in directory's requirements.txt files, by package, with the name of the last folder
    that had one."""
    requirements_in_files = {}
    app_name = ""
    for root, dirs, files in os.walk(directory):
        if root.startswith("_"):
            continue
        if REQUIREMENTS_TXT not in files:
            continue
        app_name = root.split("/")[-1]
        for line in open(f"{root}/{REQUIREMENTS_TXT}"):
            if line.find("==") > -1:
                parts = line.split("==")
                requirements_in_files[parts[0].strip()] = parts[1].strip()
    return (app_name, requirements_in_files)


def import_modules_from_files(
    file_list: Iterable[str], exclude_prefix: str, include_code: bool
) -> dict[str, tuple[types.ModuleType, faasd_pb2.FunctionMetadata, str | None]]:
    """Imports the library bricks in file_list, each after the others it imports, under their module paths from
    exclude_prefix.

    Bricks that import each other can't each wait for the others: once every brick left has waited a turn, the first
    one left is imported anyway, and its imports import the others of its cycle as Python does. Each of those is then
    kept as that import left it, rather than run a second time."""
    modules = {}
    for file_path in file_list:
        module_name = module_name_from_path(file_path, exclude_prefix)
        deps = find_module_deps(module_name, file_path)
        modules[module_name] = (file_path, deps)
    remaining = list(modules.keys())
    # sys.modules as it was before these imports, to tell a brick that another brick's code imported here from a
    # stale one that an earlier import left there
    before = dict(sys.modules)
    # The bricks that have waited since the last import: when all those left have, they're in a cycle
    waited = 0
    out = {}
    while len(remaining):
        modname = remaining.pop(0)
        deps = modules[modname][1]
        if waited <= len(remaining) and any(m in remaining for m in deps):
            remaining.append(modname)
            waited += 1
            continue
        waited = 0
        path = modules[modname][0]
        imported = sys.modules.get(modname)
        if imported is not None and imported is not before.get(modname) and is_module_of(imported, path):
            out[modname] = keep_module_from_file(imported, path, include_code)
        else:
            out[modname] = import_module_from_file(path, modname, include_code)
    return out


def is_module_of(module: types.ModuleType, path: str) -> bool:
    """Whether module was imported from the file at path."""
    file = getattr(module, "__file__", None)
    return bool(file) and os.path.abspath(file) == os.path.abspath(path)


def import_module_from_file(
    path: str, name: str, include_code: bool
) -> tuple[types.ModuleType, faasd_pb2.FunctionMetadata, str | None]:
    """Imports the library brick at path as the module name, with its parent packages, and keeps it. The module is in
    sys.modules while its code runs, as Python puts it there, so that a brick it imports which imports it back gets
    it rather than a second copy; if its code fails, sys.modules gets back what it had."""
    log.info("importing module `%s`", name)
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    parent = ".".join(name.split(".")[:-1])
    if parent:
        module.__package__ = parent
        import_module_parents(path, name, module)
    previous = sys.modules.get(name)
    sys.modules[name] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        if previous is None:
            sys.modules.pop(name, None)
        else:
            sys.modules[name] = previous
        raise
    return keep_module_from_file(module, path, include_code)


def keep_module_from_file(
    module: types.ModuleType, path: str, include_code: bool
) -> tuple[types.ModuleType, faasd_pb2.FunctionMetadata, str | None]:
    """Keeps the library brick module, imported from the file at path, with its code if include_code."""
    if include_code:
        with open(path) as file:
            code = file.read()
    else:
        code = None
    meta = save_module(module, code)
    return module, meta, code


def import_module_parents(path: str, child_name: str, child_module: types.ModuleType) -> None:
    """Imports the packages above a module, as far as their folders have an __init__.py, and sets the module on its
    parent."""
    path_parts = path.split(os.path.sep)
    mod_parts = child_name.split(".")
    if len(mod_parts) < 2 or len(path_parts) < 2:
        return
    path_parts.pop(-1)
    child_name = mod_parts.pop(-1)
    mod_dir = os.path.join(*path_parts)
    if path.startswith("/"):
        mod_dir = "/" + mod_dir
    path = os.path.join(mod_dir, "__init__.py")
    if not os.path.isfile(path):
        return
    parent_name = ".".join(mod_parts)
    if parent_name in sys.modules:
        parent_module = sys.modules[parent_name]
    else:
        spec = importlib.util.spec_from_file_location(
            parent_name, path, submodule_search_locations=[mod_dir]
        )
        parent_module = importlib.util.module_from_spec(spec)
        parent_module.__package__ = parent_name
        spec.loader.exec_module(parent_module)
        sys.modules[parent_name] = parent_module
        import_module_parents(mod_dir, parent_name, parent_module)
    parent_module.__dict__[child_name] = child_module


def module_name_from_path(path: str, exclude_prefix: str = "") -> str:
    """The module path of the file at path, from exclude_prefix, such as pricing.options."""
    module_name = path[len(exclude_prefix) :]
    module_name_parts = [p for p in module_name.split("/") if p]
    module_name_parts[-1] = module_name_parts[-1].split(".")[0]
    module_name = ".".join(module_name_parts)
    return module_name


def import_modules_from_directory(
    path: str, include_code: bool
) -> dict[str, tuple[types.ModuleType, faasd_pb2.FunctionMetadata, str | None]]:
    """Imports the library bricks in the folder at path."""
    log.info("importing functions from directory `%s`", path)
    if not os.path.isdir(path):
        raise Exception(f"Directory '{path}' does not exist")
    files = list_files_with_pattern(path, ENTRYPOINT_PATTERN)
    log.debug("%s functions found", len(files))
    modules = import_modules_from_files(
        files, exclude_prefix=path, include_code=include_code
    )
    return modules


def import_tree(
    folder: str,
) -> tuple[dict[str, tuple[types.ModuleType, faasd_pb2.FunctionMetadata]], dict[str, str]]:
    """Imports the bricks of a library's bundle unpacked in folder, with folder first on sys.path, so that
    a brick imports its siblings as it does where it's developed, such as `import rates` or `from pricing import
    rates`. A brick is a module of folder, or of a package in it, whose code defines handle, as in a library's folder:
    its module path is its file's path in folder, such as pricing.options.

    The modules of the library the host imported at start, under a top-level name that folder has too, are forgotten
    first, so that folder's own are imported. A process imports one tree: what it imports stays imported. Returns the
    bricks, {module path: (module, metadata)}, and the modules that failed to import, {module path: why}."""
    folder = os.path.abspath(folder)
    names = list_tree_bricks(folder)
    forget_library_modules(tree_top_level_names(folder))
    if folder not in sys.path:
        sys.path.insert(0, folder)
    importlib.invalidate_caches()
    bricks, failed = {}, {}
    for name in names:
        try:
            module = importlib.import_module(name)
            bricks[name] = (module, extract_metadata(module, entry_point=ENTRYPOINT_NAME))
        except Exception as err:
            failed[name] = f"{type(err).__name__}: {err}"
    return bricks, failed


def list_tree_bricks(folder: str) -> list[str]:
    """The module paths of the bricks in folder, sorted. Folders and files whose name starts with . or _, or isn't a
    module name, are left out, and so are tests: test_*.py and *_test.py."""
    names = []
    for root, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if d.isidentifier() and not d.startswith("_"))
        package = os.path.relpath(root, folder).split(os.path.sep) if root != folder else []
        for file_name in sorted(files):
            stem, extension = os.path.splitext(file_name)
            lower = stem.lower()
            if extension != ".py" or not stem.isidentifier() or stem.startswith("_"):
                continue
            if lower.startswith("test_") or lower.endswith("_test"):
                continue
            with open(os.path.join(root, file_name), encoding="utf-8", errors="replace") as file:
                if not re.search(ENTRYPOINT_PATTERN, file.read(), re.MULTILINE | re.DOTALL):
                    continue
            names.append(".".join(package + [stem]))
    return names


def tree_top_level_names(folder: str) -> set[str]:
    """The names that folder's modules and packages take at the top level of sys.modules."""
    names = set()
    for entry in os.listdir(folder):
        stem, extension = os.path.splitext(entry)
        if os.path.isdir(os.path.join(folder, entry)) and entry.isidentifier():
            names.add(entry)
        elif extension == ".py" and stem.isidentifier():
            names.add(stem)
    return names


def forget_library_modules(names: Iterable[str]) -> None:
    """Removes from sys.modules the modules of the library that the host imported, under the top-level names given."""
    library = {function_id.split(".")[0] for function_id in _modules_store} & set(names)
    for name in [name for name in sys.modules if name.split(".")[0] in library]:
        del sys.modules[name]


def find_module_deps(module_name: str, file_path: str) -> list[str]:
    """The modules that the module at file_path imports, found under its library's root, or none if they can't be
    found."""
    assert file_path.endswith(".py")
    res = []
    # only get dependencies which are within the root of the module
    # otherwise modulefinder is too slow
    depth = len(module_name.split("."))
    if depth == 0:
        return []
    root_parts = file_path.split(os.path.sep)[:-depth]
    root = os.path.join(*root_parts)
    finder = ModuleFinder(path=root)
    try:
        finder.run_script(file_path)
    except BaseException:
        return res
    modules = finder.modules
    modules.update(finder.badmodules)
    res = [m for m in list(modules.keys()) if not m.startswith("_")]
    return res
