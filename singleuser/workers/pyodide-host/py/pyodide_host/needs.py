"""What the worker loads before a brick's call: imports() gives it code that imports the Pyodide
packages the call needs, for loadPackagesFromImports, once the managed environment has checked
them. It refuses any other import by name, before the call runs, and gives the worker only what
the environment holds to load."""

from typing import Any

import faasd_pb2

from pyodide_host import managed
from pyodide_host.bricks import is_imported
from pyodide_host.locating import reached
from pyodide_host.managed import Refused
from pyodide_host.protocol import COMPUTE, COMPUTE_TMP_FN, EXTRACT_TMP_FN_METADATA, FAILED_PRECONDITION, OK, Answer, bytes_of


def imports(method: str, body: Any) -> Answer:
    """(OK, code) for code that imports what the call needs, for loadPackagesFromImports: what a
    temporary brick's code reaches, or a library brick's module before its first call. Until a
    library's package is loaded, that is the library alone, and the worker asks again once it is.
    The code is None when there's nothing, or when answer() will fail the call. (FAILED_PRECONDITION,
    message) for an import that the managed environment refuses, naming the module."""
    try:
        if method == COMPUTE:
            function_id = faasd_pb2.ComputeWorkerRequest.FromString(bytes_of(body)).request.function_id
            if not function_id or is_imported(function_id):
                return OK, None
            code = f"import {function_id}"
        elif method in (COMPUTE_TMP_FN, EXTRACT_TMP_FN_METADATA):
            # ComputeTmpFnRequest and ExtractTmpFnMetadataRequest both carry it as `code`
            request = faasd_pb2.ComputeTmpFnRequest if method == COMPUTE_TMP_FN else faasd_pb2.ExtractTmpFnMetadataRequest
            code = request.FromString(bytes_of(body)).code
        else:
            return OK, None
        names = _needed(code, _library(method, code))
    except Refused as err:
        return FAILED_PRECONDITION, str(err)
    except Exception:
        return OK, None
    return OK, "".join(f"import {name}\n" for name in names) or None


def _needed(code: str, library: str | None = None) -> list[str]:
    """The top-level names that `code`, of `library`, and the modules it reaches import, sorted,
    without those whose packages the managed environment doesn't hold, or that Start's packages
    hold, which import from their files. Raises Refused for a name
    the environment refuses: one that `code` imports, or a library's module that it reaches. A
    refused name that every import guards (parsing.guarded_imports) is left out instead, so the
    brick's import of it raises ModuleNotFoundError when it runs, and its fallback runs."""
    names = reached(code)
    environment = managed.environment
    if environment is None:
        return sorted(_with_time_zones({top for top, _ in names if top not in managed.start_modules}))
    refused = set()
    for (top, within), guarded in sorted(names.items(), key=lambda item: (item[0][1] or "", item[0][0])):
        # A package's own imports are its own
        if within is None or within in environment.libraries:
            why = environment.refusal(top, library if within is None else within)
            if why is not None:
                if not guarded:
                    raise Refused(why)
                refused.add(top)
    return sorted(_with_time_zones({top for top, _ in names if environment.loadable(top) and top not in refused}))


def _with_time_zones(names: set[str]) -> set[str]:
    """`names`, with zoneinfo when they hold pandas, so that tzdata loads: pandas reads a time zone
    given by name, such as tz_convert('America/New_York'), through zoneinfo, and Pyodide has no
    system time zones for it to read. zoneinfo is in the standard library, and pandas
    imported already, so neither counts otherwise."""
    if "pandas" in names and (managed.environment is None or managed.environment.loadable("zoneinfo")):
        return names | {"zoneinfo"}
    return names


def _library(method: str, code: str) -> str | None:
    """The library whose declaration a call's code is checked against: a library brick's, Start's
    library for a temporary brick's code in its worker, or None for the workspace's own code."""
    if method == COMPUTE:
        return code.partition(" ")[2].partition(".")[0]
    return None if managed.start_library is None else managed.start_library[0]
