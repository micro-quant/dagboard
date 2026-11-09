"""The exceptions the encoder raises, and the text of the one that undecoded text gives."""

from __future__ import annotations

from typing import Any


class CannotConvertObject(Exception):
    """A value the wire has no type for, or that can't be sent as the type it has."""


class UnexpectedObjectType(Exception):
    """A value whose type isn't the one its encoder or decoder was picked for."""


class CannotConvertValue(Exception):
    """A wire value that can't be decoded as the type a brick declares."""


class InconsistentDataType(Exception):
    """A value whose type differs from the data type it was sent or declared as."""

    def __init__(self, value: Any, data_type: Any):
        super().__init__(
            f"{type(value)} != {data_type}"
        )


# Text decoded with errors="surrogateescape", as pandas' encoding_errors and open's errors
# allow, keeps the bytes that aren't UTF-8 as lone surrogates, which a protobuf string can't hold
UNDECODED_TEXT = (
    "it holds text with bytes that aren't UTF-8, as a file read in the wrong encoding gives: "
    "read the file with its encoding, such as encoding='latin-1'"
)
