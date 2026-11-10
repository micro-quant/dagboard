"""A dict, and a list of (name, value) pairs, as the wire's MultiMap: named values of one scalar
type, with no null mask. The MultiMapType's container says which a brick gets: a dict, an
OrderedDict, a dict of lists, or the pairs in their order."""

from __future__ import annotations

import collections
import math
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

from bridge_core.encoding.errors import CannotConvertObject, preview
from bridge_core.encoding.scalar_types import (
    infer_array_type,
    is_missing,
    is_null,
    is_timestamp,
    read_scalar_type,
    tsobj_scalar_type,
)
from bridge_core.encoding.scalars import (
    decode_bytes,
    decode_timestamp,
    encode_bytes,
    encode_timestamp,
)

# The field of a MultiMap that holds each scalar type's values
MULTIMAP_FIELDS = {
    tspb.ScalarType.FLOAT: "floats",
    tspb.ScalarType.INT: "ints",
    tspb.ScalarType.BOOL: "bools",
    tspb.ScalarType.BYTES: "bytes",
}

# What check_text_keys finds when every key of a dict is text
_NO_KEY = object()


def is_ordered_multimap(obj: Any) -> bool:
    """Whether obj is a non-empty list or tuple of (name, value) pairs whose names are text."""
    if not isinstance(obj, (list, tuple)):
        return False
    if len(obj) == 0:
        return False
    for pair in obj:
        if not isinstance(pair, tuple):
            return False
        if len(pair) != 2:
            return False
        if not isinstance(pair[0], str):
            return False
    return True


def flatten(items: Iterable[Any]) -> list[Any]:
    """The items, with each list among them, at any depth, replaced by its own items."""
    out = []
    for item in items:
        if isinstance(item, list):
            out += flatten(item)
        else:
            out.append(item)
    return out


# Encoding


def encode_multimap(
    obj: Mapping[str, Any] | Sequence[tuple[str, Any]], value_type: int | None = None
) -> tuple[wtpb.Value, tspb.DataType]:
    """value_type: the scalar type the brick declares the values, if any. A FLOAT one sends
    ints, and the None that a float can hold as NaN, as floats."""
    if len(obj) == 0 and isinstance(obj, dict):
        return encode_empty_multimap(obj, value_type)
    ct, values, items = multimap_entries(obj)
    if isinstance(obj, dict):
        check_text_keys(obj)
    st = multimap_values_type(obj, list(values), value_type)
    dt = tspb.DataType(multimap=tspb.MultiMapType(values=st, container=ct))
    mm = named_values(st, items)
    if mm is None:
        raise CannotConvertObject(obj)
    v = wtpb.Value(multimap=mm)
    return v, dt


def multimap_entries(
    obj: Mapping[str, Any] | Sequence[tuple[str, Any]],
) -> tuple[int, Iterable[Any], Iterable[tuple[str, Any]]]:
    """The container type of a dict, or of a list of (name, value) pairs, with its values and
    its (name, value) items, a dict of lists' with a pair for each value of a list"""
    if isinstance(obj, collections.OrderedDict):
        return tspb.MultiMapContainerType.ORDEREDMAP, obj.values(), obj.items()
    if isinstance(obj, dict):
        if any(isinstance(v, list) for v in obj.values()):
            # map<key, list[scalar]>
            values = flatten(obj.values())
            # a value that isn't a list, beside ones that are, is a name's one value
            items = (
                (k, v)
                for k, values in obj.items()
                for v in (values if isinstance(values, list) else [values])
            )
            return tspb.MultiMapContainerType.MULTIMAP, values, items
        # map<key, scalar>
        return tspb.MultiMapContainerType.MAP, obj.values(), obj.items()
    if is_ordered_multimap(obj):
        return tspb.MultiMapContainerType.ORDEREDMULTIMAP, [v for _, v in obj], obj
    raise CannotConvertObject(obj)


def check_text_keys(obj: Mapping[Any, Any]) -> None:
    """Raises CannotConvertObject when a key of the dict obj isn't text"""
    # Each key goes as a name, which is text: an int key, as a dict from groupby().to_dict()
    # has, would otherwise fail in protobuf with no word of which key or why
    key = next((k for k in obj if not isinstance(k, str)), _NO_KEY)
    if key is not _NO_KEY:
        raise CannotConvertObject(
            f"a dict whose keys aren't all text, such as {key!r}, of type {type(key).__name__}: make each key "
            "text, such as str(key)"
        )


def multimap_values_type(obj: Any, values: list[Any], value_type: int | None = None) -> int:
    """The scalar type of the dict obj's values, which the wire can send without a null mask:
    FLOAT for ints, or only None, when value_type, the type declared, is FLOAT"""
    st = infer_array_type(values)
    nulls = [v for v in values if is_null(v)]
    if value_type == tspb.ScalarType.FLOAT and (
        st == tspb.ScalarType.INT or (st is None and len(nulls) == len(values))
    ):
        st = tspb.ScalarType.FLOAT
    if st is None:
        # As a list of mixed types fails, instead of sending no value
        what = "only None" if len(nulls) == len(values) else "values of mixed types"
        raise CannotConvertObject(
            f"a dict of {what}, which has no one type to send: {preview(obj)}"
        )
    if (
        st != tspb.ScalarType.FLOAT
        and not is_timestamp(st)
        and any(is_missing(v, st) for v in values)
    ):
        # A dict's values have no null mask, so a missing one would arrive as 0 or ''. A missing
        # date goes with no value, which reads back as missing (named_values)
        raise CannotConvertObject(
            f"a dict of {tspb.ScalarType.Name(st).lower()} values with None or NaN among them, which only a dict of "
            f"floats can hold: {preview(obj)}"
        )
    return st


def named_values(st: int, items: Iterable[tuple[str, Any]]) -> wtpb.MultiMap | None:
    """The MultiMap of (name, value) items of the scalar type st, or None for a type it can't
    hold"""
    if st == tspb.ScalarType.FLOAT:
        return wtpb.MultiMap(
            floats=wtpb.NamedFloatArray(
                items=[
                    wtpb.NamedFloatArray.NamedFloat(
                        name=k, value=math.nan if is_null(v) else float(v)
                    )
                    for k, v in items
                ]
            )
        )
    if st == tspb.ScalarType.STRING:
        return wtpb.MultiMap(
            strings=wtpb.NamedStringArray(
                items=[
                    wtpb.NamedStringArray.NamedString(name=k, value=v) for k, v in items
                ]
            )
        )
    if st == tspb.ScalarType.INT:
        return wtpb.MultiMap(
            ints=wtpb.NamedIntArray(
                items=[wtpb.NamedIntArray.NamedInt(name=k, value=v) for k, v in items]
            )
        )
    if st == tspb.ScalarType.BOOL:
        return wtpb.MultiMap(
            bools=wtpb.NamedBoolArray(
                items=[wtpb.NamedBoolArray.NamedBool(name=k, value=v) for k, v in items]
            )
        )
    if is_timestamp(st):
        # A missing date goes with no value, as the client sends a map's row whose date is left
        # empty, which decode_multimap and the client read as missing
        return wtpb.MultiMap(
            timestamps=wtpb.NamedTimestampArray(
                items=[
                    wtpb.NamedTimestampArray.NamedTimestamp(name=k)
                    if is_missing(v, st)
                    else wtpb.NamedTimestampArray.NamedTimestamp(
                        name=k, value=encode_timestamp(v)
                    )
                    for k, v in items
                ]
            )
        )
    if st == tspb.ScalarType.BYTES:
        return wtpb.MultiMap(
            bytes=wtpb.NamedBytesArray(
                items=[
                    wtpb.NamedBytesArray.NamedBytes(name=k, value=encode_bytes(v))
                    for k, v in items
                ]
            )
        )
    return None


def encode_empty_multimap(
    obj: Mapping[str, Any], value_type: int | None = None
) -> tuple[wtpb.Value, tspb.DataType]:
    """An empty dict as an empty map of the values the brick declares, or of strings, so that the
    next brick gets an empty dict rather than no value at all"""
    st = value_type or tspb.ScalarType.STRING
    field = "timestamps" if is_timestamp(st) else MULTIMAP_FIELDS.get(st, "strings")
    mm = wtpb.MultiMap()
    getattr(mm, field).SetInParent()
    ct = (
        tspb.MultiMapContainerType.ORDEREDMAP
        if isinstance(obj, collections.OrderedDict)
        else tspb.MultiMapContainerType.MAP
    )
    return wtpb.Value(multimap=mm), tspb.DataType(multimap=tspb.MultiMapType(values=st, container=ct))


# Decoding


def declared_multimap_type(data_type: tspb.DataType) -> tspb.MultiMapType:
    """The MultiMapType to read a MultiMap as, for an input declared data_type"""
    if (
        data_type.WhichOneof("union") == "series"
        and data_type.series.container == tspb.SeriesContainerType.LIST
    ):
        # A list of (name, value) pairs, as a brick returns one, to an input declared a list:
        # the pairs, in their order, rather than a dict of the last value of each name
        return tspb.MultiMapType(
            values=data_type.series.values,
            container=tspb.MultiMapContainerType.ORDEREDMULTIMAP,
        )
    return data_type.multimap


def decode_multimap(mm: wtpb.MultiMap, multimap_type: tspb.MultiMapType) -> Any:
    """Decodes a MultiMap as the container its type names: a dict, an OrderedDict, a dict of
    lists, or a list of (name, value) pairs."""
    ct = multimap_type.container
    st = multimap_type.values
    # A plain dict declares no value type, so take the wire's, as decode_array does
    st = read_scalar_type(
        st, tsobj_scalar_type(mm), lambda: [x.value for x in mm.floats.items]
    )
    pairs = None
    if st == tspb.ScalarType.FLOAT and mm.WhichOneof("union") == "ints":
        # Ints where floats are declared, as older encoders send them
        pairs = ((x.name, float(x.value)) for x in mm.ints.items)
    elif st == tspb.ScalarType.INT and mm.WhichOneof("union") == "floats":
        # Whole floats where ints are declared
        pairs = ((x.name, int(x.value)) for x in mm.floats.items)
    elif st == tspb.ScalarType.FLOAT:
        pairs = ((x.name, x.value) for x in mm.floats.items)
    elif st == tspb.ScalarType.STRING:
        pairs = ((x.name, x.value) for x in mm.strings.items)
    elif st == tspb.ScalarType.INT:
        pairs = ((x.name, x.value) for x in mm.ints.items)
    elif st == tspb.ScalarType.BOOL:
        pairs = ((x.name, x.value) for x in mm.bools.items)
    elif is_timestamp(st):
        # A date with no value, as the client sends a map's row whose date is left empty, is
        # None, as a missing date of a list is, rather than the unset Timestamp's 1970-01-01
        pairs = (
            (x.name, decode_timestamp(x.value, st) if x.HasField("value") else None)
            for x in mm.timestamps.items
        )
    elif st == tspb.ScalarType.BYTES:
        pairs = ((x.name, decode_bytes(x.value, st)) for x in mm.bytes.items)
    if pairs is not None:
        if ct in (None, tspb.MultiMapContainerType.MAP, tspb.MultiMapContainerType.ORDEREDMAP):
            pairs = list(pairs)
            if len({k for k, _ in pairs}) < len(pairs):
                # A name repeats, as in a dict of lists sent to a plain dict input: the values of
                # each name as a list, as a multimap's, rather than only the last of them
                return group_pairs(pairs, ct == tspb.MultiMapContainerType.ORDEREDMAP)
            if ct == tspb.MultiMapContainerType.ORDEREDMAP:
                return collections.OrderedDict(pairs)
            return dict(pairs)
        if ct == tspb.MultiMapContainerType.MULTIMAP:
            return group_pairs(pairs)
        if ct == tspb.MultiMapContainerType.ORDEREDMULTIMAP:
            return list(pairs)
    raise NotImplementedError()


def group_pairs(pairs: Iterable[tuple[str, Any]], ordered: bool = False) -> dict[str, list[Any]]:
    """The values of each name of (name, value) pairs as a list, by the names' first places"""
    mmap = collections.OrderedDict() if ordered else {}
    for k, v in pairs:
        mmap.setdefault(k, []).append(v)
    return mmap
