"""The text a call gives back, in its error and its logs: with any lone surrogate replaced, so that
a protobuf string can hold it, and with the values of the call's secure env vars masked."""

from __future__ import annotations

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
    """text, with each value of a secure env var in env_vars as "***", whether as it is or URL-encoded."""
    secrets = {env_var.value for env_var in env_vars if env_var.secure and env_var.value}
    secrets |= {quote(secret, safe="") for secret in secrets}
    # longest first, so that a secret containing another one is masked whole
    for secret in sorted(secrets, key=len, reverse=True):
        text = text.replace(secret, "***")
    return text
