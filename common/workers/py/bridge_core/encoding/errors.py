"""The exceptions the encoder raises, and the text of the one that undecoded text gives."""

from __future__ import annotations

import itertools
import reprlib
from typing import Any

# The most of a value an error's text shows
MAX_PREVIEW = 300


class _Preview(reprlib.Repr):
    """reprlib's Repr, which writes a container's first items a few levels deep. A dict keeps its
    keys' order, where reprlib sorts them, and a subclass of dict, list or tuple, such as an
    OrderedDict, is written as its base is, where reprlib would write it out in full and then cut
    it."""

    def repr1(self, x: Any, level: int) -> str:
        """x as its type's method writes it, or its base's for a subclass of dict, list or tuple."""
        if isinstance(x, dict):
            return self.repr_dict(x, level)
        if isinstance(x, list):
            return self.repr_list(x, level)
        if isinstance(x, tuple):
            return self.repr_tuple(x, level)
        return super().repr1(x, level)

    def repr_dict(self, x: dict[Any, Any], level: int) -> str:
        """The dict's first items, in its order."""
        if not x:
            return "{}"
        if level <= 0:
            return "{" + self.fillvalue + "}"
        items = [
            f"{self.repr1(key, level - 1)}: {self.repr1(value, level - 1)}"
            for key, value in itertools.islice(x.items(), self.maxdict)
        ]
        if len(x) > self.maxdict:
            items.append(self.fillvalue)
        return "{" + ", ".join(items) + "}"


_PREVIEW = _Preview(maxlevel=3, maxdict=5, maxlist=5, maxtuple=5, maxset=5, maxfrozenset=5, maxdeque=5, maxstring=60, maxlong=40, maxother=60)


def preview(value: Any) -> str:
    """A value as an error shows it: a container's first items, a few levels deep, and any other
    value as str() writes it, cut to MAX_PREVIEW characters. A brick's result can be a list of
    a hundred thousand records, or a tree nested deeper than the recursion limit, whose text in
    full would be megabytes long, or fail."""
    try:
        text = _PREVIEW.repr(value) if isinstance(value, (dict, list, tuple, set, frozenset)) else str(value)
    except Exception:
        text = f"a {type(value).__name__}"
    return text if len(text) <= MAX_PREVIEW else text[: MAX_PREVIEW - 3] + "..."


class CannotConvertObject(Exception):
    """A value the wire has no type for, or that can't be sent as the type it has. Raised with the
    value itself, its text is the value's preview; raised with text, it's that text."""

    def __init__(self, *args: Any):
        super().__init__(*(arg if isinstance(arg, str) else preview(arg) for arg in args))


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
