"""Runs bricks: faasd-worker's compute path (handler.py), without gRPC.

compute runs a library brick, one the importer has imported, and compute_tmp_fn runs a temporary
brick from its code. Each decodes the inputs by the brick's declared types, runs it with the
call's env vars as os.environ and its stdout and stderr captured, and encodes its results. A
temporary brick's code is imported for each call in the same way, so that what it runs at import
sees the call's env vars and logs to the call. A brick that raises gives a FunctionResponse with
the error, whose details carry the formatted stack trace. The values of secure env vars are masked
in the error and in the logs.

The bridge's own failures are raised for the host to report, as faasd-worker reports them with a
gRPC status: MissingFunction for a library brick that isn't there, and any other exception, such
as a result that can't be encoded or a temporary brick whose import raises, as an internal error.

This module runs the call. The parts of it are in the bridge_core.running package, one module per
part, which its docstring lists: the call's arguments, its env vars and working directory, the
capture of its stdout and stderr, its warnings, and its error's stack trace and message. Hosts
import every name from here, so this module re-exports the names of those modules too.
"""

from __future__ import annotations

import copy
from collections.abc import Callable, Iterable
from logging import getLogger
from time import perf_counter as pc
from typing import TYPE_CHECKING, Any

import faasd_pb2
import wire_types_pb2 as wtpb

from bridge_core.encoder import encode_results, value_map_to_obj_map
from bridge_core.importer import analyze_code, compile_code, find_function, get_fn
from bridge_core.running.arguments import call_arguments
from bridge_core.running.brick_code import brick_code_objects, brick_path
from bridge_core.running.environment import (
    call_env,
    set_environ,
    set_working_directory,
    working_directory,
)
from bridge_core.running.errors import (
    CAUSE,
    CONTEXT,
    MAX_ERROR_TEXT_LENGTH,
    RECURSIVE_CUTOFF,
    exception_chain,
    exception_lines,
    exception_text,
    format_error_message,
    format_stacktrace,
    repeated_line,
)
from bridge_core.running.output import CallLog, LogWriter, call_output, log_call, now, terminal_line
from bridge_core.running.text import SURROGATE, mask_log_entries, mask_secrets, printable
from bridge_core.running.warning import call_showwarning, call_warnings, warned_from_brick

if TYPE_CHECKING:
    import runtime_pb2

# What callers import from here: the names of the modules above, and this module's own.
__all__ = [
    "BrickImportError",
    "CAUSE",
    "CONTEXT",
    "CallLog",
    "LogWriter",
    "MAX_ERROR_TEXT_LENGTH",
    "RECURSIVE_CUTOFF",
    "SURROGATE",
    "analyze_code",
    "brick_code_objects",
    "brick_path",
    "call_arguments",
    "call_env",
    "call_output",
    "call_showwarning",
    "call_warnings",
    "compile_code",
    "compute",
    "compute_tmp_fn",
    "encode_results",
    "exception_chain",
    "exception_lines",
    "exception_text",
    "extract_tmp_fn_metadata",
    "find_function",
    "format_error_message",
    "format_stacktrace",
    "get_fn",
    "log_call",
    "mask_log_entries",
    "mask_secrets",
    "now",
    "printable",
    "repeated_line",
    "run",
    "set_environ",
    "set_working_directory",
    "terminal_line",
    "value_map_to_obj_map",
    "warned_from_brick",
    "working_directory",
]

log = getLogger(__name__)


def compute(request: faasd_pb2.ComputeWorkerRequest, app_name: str = "") -> faasd_pb2.FunctionResponse:
    """Runs the library brick request.request.function_id. Raises MissingFunction if there's none."""
    t0 = pc()
    function_id = request.request.function_id
    log.info(f"computing function: {function_id}")
    fn, fnmeta, _ = find_function(function_id)
    response = run(
        fn, fnmeta, request.request.inputs, request.env_vars, request.with_stdouterr, function_id, None, app_name
    )
    log.info(f"computing function: {function_id}, took {pc()-t0}sec")
    return response


def compute_tmp_fn(request: faasd_pb2.ComputeTmpFnRequest, app_name: str = "") -> faasd_pb2.FunctionResponse:
    """Runs the temporary brick in request.code. The code is imported for this call alone, with the call's env vars
    and its stdout and stderr captured, so that no other call, which can have other env vars, reuses what it did at
    import."""
    t0 = pc()
    log.info(f"computing tmp function: {request.function_name}")
    import_logs = []
    # one swap of os.environ for both the import and run, whose own call_env finds the call's vars already set
    with call_env(request.env_vars):
        try:
            with call_output(import_logs), call_warnings(request.function_name, request.code):
                fn, fnmeta = get_fn(request.code)
        except Exception as e:
            log_call(import_logs, request.env_vars, app_name, request.function_name)
            # raised for the host to report: the code ran with the call's env vars
            raise BrickImportError(mask_secrets(printable(str(e)), request.env_vars)) from None
        response = run(
            fn,
            fnmeta,
            request.inputs,
            request.env_vars,
            request.with_stdouterr,
            request.function_name,
            request.code,
            app_name,
            import_logs,
        )
    log.info(f"computing function: {request.function_name}, took {pc()-t0}sec")
    return response


def extract_tmp_fn_metadata(request: faasd_pb2.ExtractTmpFnMetadataRequest) -> faasd_pb2.FunctionMetadata:
    """Describes the temporary brick in request.code: its inputs, outputs and doc. The request has no env vars, so
    what the code runs at import sees none, rather than the host's."""
    log.info("extracting function metadata")
    with call_env([]):
        _, meta = analyze_code(request.code)
    # analyze_code caches the metadata, so the caller gets a copy it can change
    return copy.deepcopy(meta)


class BrickImportError(Exception):
    """A temporary brick's code raised while it was imported for a call. The text is the exception's, with the values
    of the call's secure env vars masked."""


def run(
    fn: Callable[..., Any],
    fnmeta: faasd_pb2.FunctionMetadata,
    inputs: wtpb.ValueMap,
    env_vars: Iterable[runtime_pb2.EnvironmentVariable],
    with_stdouterr: bool,
    fn_name: str,
    code: str | None,
    app_name: str,
    import_logs: Iterable[faasd_pb2.LogEntry] = (),
) -> faasd_pb2.FunctionResponse:
    """Runs fn on inputs, a ValueMap. The logs, after the import_logs of a temporary brick's import, come back with an
    error only when with_stdouterr is set, and always with the outputs, as in faasd-worker."""
    dt_ins_map = {kv.name: kv.spec.data_type for kv in fnmeta.inputs}
    args, kwargs, spread = call_arguments(fn, value_map_to_obj_map(inputs, dt_ins_map))
    log_entries = list(import_logs)
    compute_exception = None
    with call_output(log_entries), call_warnings(fn_name, code):
        with call_env(env_vars):
            try:
                results = fn(*args, **kwargs, **spread)
            except Exception as e:
                compute_exception = e
    log_call(log_entries, env_vars, app_name, fn_name)
    if compute_exception is not None:
        formatted_stacktrace, error_on_line = format_stacktrace(compute_exception, fn_name, code)
        stacktrace = printable("\n".join(formatted_stacktrace) + "\n")
        return faasd_pb2.FunctionResponse(
            error=wtpb.Error(
                code="2",
                message=format_error_message(compute_exception, error_on_line, fn_name, env_vars),
                details={
                    "stacktrace": mask_secrets(stacktrace, env_vars),
                    "error_on_line": f"{error_on_line}",
                },
            ),
            logs=log_entries if with_stdouterr else [],
        )
    dt_outs_map = {kv.name: kv.data_type for kv in fnmeta.outputs}
    vmap = encode_results(results, dt_outs_map)
    return faasd_pb2.FunctionResponse(outputs=vmap, logs=log_entries)
