"""faasd-worker's four WorkerService methods for bricks, answered with bridge_core as faasd-worker's
servicer does, on the shared messages of faasd.proto in binary protobuf. A library brick,
`<package>.<module.path>`, is imported by name on its first call and saved in bridge_core's
importer, where runner.compute finds it."""

import importlib
import importlib.util
import sys
from importlib.machinery import ExtensionFileLoader, ModuleSpec
from typing import Any

import faasd_pb2
from bridge_core import importer, runner, syntax
from bridge_core.importer import MissingFunction
from google.protobuf.message import EncodeError

from pyodide_host.locating import source_of
from pyodide_host.logs import brick_logging
from pyodide_host.protocol import (
    COMPUTE,
    COMPUTE_TMP_FN,
    EXTRACT_TMP_FN_METADATA,
    INTERNAL,
    NOT_FOUND,
    OK,
    RESOURCE_EXHAUSTED,
    UNIMPLEMENTED,
    VALIDATE_SYNTAX,
    Answer,
    bytes_of,
    named,
)

# Why a brick's call failed when Python ran out of memory outside the brick's own code: while it
# read the call's inputs, or encoded or serialized the result. A MemoryError has no text of its
# own, and protobuf's EncodeError says only "Failed to serialize proto".
TOO_LARGE = (
    "The brick's inputs or result are too large for the memory Python has in this browser tab: "
    "pass it fewer rows or columns, or return less"
)


def answer(method: str, body: Any) -> Answer:
    """Answers one call: (OK, the answer's bytes), or (code, message) as faasd-worker fails it:
    NOT_FOUND for a library brick that isn't there, and INTERNAL for the bridge's own failures,
    with the exception's text, or its type's name when it has none, as for a BaseException such
    as SystemExit. A brick's call that runs out of memory outside the brick's code, reading its
    inputs or writing its result, is RESOURCE_EXHAUSTED, saying so: rather than UNAVAILABLE,
    the brick doesn't run again in another worker, where it would fail the same. A brick's own
    error is no failure: it comes back in the FunctionResponse, a MemoryError in its code too.
    A call that the monoserver interrupts forgets the modules it imported (_forget_imports)."""
    if method not in (COMPUTE, COMPUTE_TMP_FN, EXTRACT_TMP_FN_METADATA, VALIDATE_SYNTAX):
        return UNIMPLEMENTED, f"{method} is not served"
    imported = set(sys.modules)
    try:
        return OK, _answer(method, bytes_of(body))
    except MissingFunction as err:
        return NOT_FOUND, str(err)
    except (MemoryError, EncodeError) as err:
        return (RESOURCE_EXHAUSTED, TOO_LARGE) if method in (COMPUTE, COMPUTE_TMP_FN) else (INTERNAL, named(err))
    except Exception as err:
        return INTERNAL, str(err) or named(err)
    except BaseException as err:
        # such as SystemExit, or KeyboardInterrupt when the monoserver interrupts the brick
        if isinstance(err, KeyboardInterrupt):
            _forget_imports(imported)
        return INTERNAL, named(err)


def _forget_imports(kept: set[str]) -> None:
    """Forgets the modules imported since sys.modules held `kept`, after a call that the monoserver
    interrupted, which may have stopped in the middle of an import. Python then forgets the module it
    stopped in, but not those it imported before that: a package's __init__ that ran again would find
    them, and fail, as scipy.ndimage does reading the name its submodule's first import binds. So the
    next import of any of them runs it again, and a library brick among them is imported again on
    its next call. Extension and built-in modules stay, since some, such as numpy's, can't be loaded
    twice, and their parent's next import finds them as Python's would; so do the modules that no
    import made, which have no spec, as a package can put in sys.modules."""
    for name in set(sys.modules) - kept:
        module = sys.modules.get(name)
        spec = getattr(module, "__spec__", None)
        if spec is None or isinstance(spec.loader, ExtensionFileLoader) or spec.origin == "built-in":
            continue
        del sys.modules[name]
        if is_imported(name):
            importer.delete_function(name)
        parent, _, child = name.rpartition(".")
        if parent in kept and getattr(sys.modules.get(parent), child, None) is module:
            # Else `from <parent> import <child>` would give the module forgotten
            delattr(sys.modules[parent], child)


def is_imported(function_id: str) -> bool:
    """Whether bridge_core's importer has the library brick already."""
    try:
        importer.find_function(function_id)
        return True
    except MissingFunction:
        return False


def _answer(method: str, body: bytes) -> bytes:
    """The answer's bytes to one of WorkerService's calls, raising as the call fails."""
    if method == COMPUTE:
        request = faasd_pb2.ComputeWorkerRequest.FromString(body)
        _import(request.request.function_id)
        with brick_logging():
            return runner.compute(request).SerializeToString()
    if method == COMPUTE_TMP_FN:
        with brick_logging():
            return runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest.FromString(body)).SerializeToString()
    if method == EXTRACT_TMP_FN_METADATA:
        return runner.extract_tmp_fn_metadata(faasd_pb2.ExtractTmpFnMetadataRequest.FromString(body)).SerializeToString()
    # google.protobuf.Empty
    _validate_syntax(faasd_pb2.ExtractTmpFnMetadataRequest.FromString(body))
    return b""


def _spec(function_id: str) -> ModuleSpec | None:
    """The module spec of a library brick, or None when there's no such module."""
    try:
        return importlib.util.find_spec(function_id)
    except (ImportError, ValueError):
        return None


def _import(function_id: str) -> None:
    """Imports a library brick on its first call, and saves it for runner.compute."""
    if is_imported(function_id):
        return
    spec = _spec(function_id)
    if spec is None:
        raise MissingFunction(function_id)
    module = importlib.import_module(function_id)
    if not hasattr(module, importer.ENTRYPOINT_NAME):
        raise MissingFunction(function_id)
    importer.save_module(module, source_of(spec))


def _validate_syntax(request: Any) -> None:
    """Checks a temporary brick's syntax, failing as faasd-worker does when the check itself fails."""
    try:
        syntax.validate_syntax(request)
    except syntax.InvalidSyntax:
        raise
    except Exception:
        # what faasd-worker answers when the check itself fails
        raise RuntimeError("Failed to generate code") from None
