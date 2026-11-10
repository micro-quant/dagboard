"""The text a call gives back, in its error and its logs: with any lone surrogate replaced, so that
a protobuf string can hold it, and with the values of the call's secure env vars masked."""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from typing import TYPE_CHECKING
from urllib.parse import quote

if TYPE_CHECKING:
    import faasd_pb2
    import runtime_pb2


def printable(text: str) -> str:
    """text, with any lone surrogate as U+FFFD, so that a protobuf string can hold it. Text decoded with
    errors="surrogateescape", as pandas' encoding_errors and open's errors allow, keeps the bytes that aren't UTF-8
    as surrogates, and a brick's log or error mustn't fail its call for them."""
    return SURROGATE.sub("\ufffd", text)


SURROGATE = re.compile("[\ud800-\udfff]")


def mask_log_entries(
    log_entries: Iterable[faasd_pb2.LogEntry], env_vars: Iterable[runtime_pb2.EnvironmentVariable]
) -> None:
    """
    Masks the values of secure environment variables in what a function printed, as format_error_message does
    in its exception text, because the logs reach whoever computed the function too.
    """
    for log_entry in log_entries:
        log_entry.message = mask_secrets(log_entry.message, env_vars)


def mask_secrets(text: str, env_vars: Iterable[runtime_pb2.EnvironmentVariable]) -> str:
    """text, with each value of a secure env var in env_vars as "***": as it is, URL-encoded, or escaped as JSON or
    repr() shows it. A value that spans lines, such as a PEM key or a JSON key file, has each of its lines masked too,
    since a call's logs hold a line to an entry, where the whole value never is."""
    values = {env_var.value for env_var in env_vars if env_var.secure and env_var.value}
    secrets = {quote(value, safe="") for value in values}
    for value in values:
        secrets |= _escaped_forms(value)
        lines = LINE_BREAK.split(value)
        if len(lines) > 1:
            for line in lines:
                line = line.strip()
                if len(line) >= MIN_LINE_SECRET:
                    secrets |= _escaped_forms(line)
    # longest first, so that a secret containing another one is masked whole
    for secret in sorted(secrets, key=len, reverse=True):
        text = text.replace(secret, "***")
    return text


LINE_BREAK = re.compile("\r\n|\r|\n")

# A line of a multi-line secret shorter than this, such as a JSON file's "}", is too common to mask
MIN_LINE_SECRET = 8


def _escaped_forms(value: str) -> set[str]:
    """value as it is, and as JSON and repr() write it inside their quotes, where line breaks, quotes and
    backslashes are escaped."""
    return {value, json.dumps(value)[1:-1], json.dumps(value, ensure_ascii=False)[1:-1], repr(value)[1:-1]}
