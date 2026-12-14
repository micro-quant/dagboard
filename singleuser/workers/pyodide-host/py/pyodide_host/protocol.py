"""What the worker and this package exchange: the methods a call names, the gRPC status codes it
answers with, and the helpers that read a call's bytes and write an answer's text."""

import json
from typing import Any

# gRPC status codes, as faasd-worker fails a call
OK, INVALID_ARGUMENT, NOT_FOUND, RESOURCE_EXHAUSTED, FAILED_PRECONDITION, UNIMPLEMENTED, INTERNAL = 0, 3, 5, 8, 9, 12, 13

SERVICE = "mq.faasd.WorkerService/"
COMPUTE = SERVICE + "Compute"
COMPUTE_TMP_FN = SERVICE + "ComputeTmpFn"
EXTRACT_TMP_FN_METADATA = SERVICE + "ExtractTmpFnMetadata"
VALIDATE_SYNTAX = SERVICE + "ValidateSyntax"
ANALYZE_CODE = "singleuser.RuntimeWorker/AnalyzeCode"
READ_CODE = "singleuser.RuntimeWorker/ReadCode"
ANALYZE_PROJECT = "singleuser.RuntimeWorker/AnalyzeProject"
ANALYZE_SHEET = "singleuser.RuntimeWorker/AnalyzeSheet"
READ_SHEET = "singleuser.RuntimeWorker/ReadSheet"
SHEET_TABLES = "singleuser.RuntimeWorker/SheetTables"
SPLIT_MODULE = "singleuser.RuntimeWorker/SplitModule"
JOIN_MODULE = "singleuser.RuntimeWorker/JoinModule"
CODE_METHODS = (ANALYZE_CODE, READ_CODE, ANALYZE_PROJECT, ANALYZE_SHEET, READ_SHEET, SHEET_TABLES, SPLIT_MODULE, JOIN_MODULE)
SCAN_CODE = "singleuser.RuntimeWorker/ScanCode"

# What a call answers: its status code, and its result or the failure's message
Answer = tuple[int, Any]


def bytes_of(body: Any) -> bytes:
    """A body's bytes, from a Uint8Array from JavaScript or from bytes."""
    return body.to_bytes() if hasattr(body, "to_bytes") else bytes(body)


def named(err: BaseException) -> str:
    """A failure's message that names its type, as for a BaseException such as SystemExit."""
    return f"{type(err).__name__}: {err}" if str(err) else type(err).__name__


def compact_json(result: Any) -> str:
    """A result as compact JSON text, as the analyser's and the scan's answers give it."""
    return json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
