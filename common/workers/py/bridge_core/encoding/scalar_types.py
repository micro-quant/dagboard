"""The scalar types: the tables between them, Python and numpy classes, pandas dtypes and the
wire's fields, how the type of a value or of a list of values is found, and which values are
missing."""

from __future__ import annotations

import collections.abc
import datetime
import logging
import math
import typing
from collections.abc import Callable, Iterable, Sequence
from typing import Any

import numpy
import pandas
import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

# The encoder logs under one name, whichever of its modules logs
log = logging.getLogger("bridge_core.encoder")


SCALAR_TYPE_STRING = {
    tspb.ScalarType.FLOAT: "float64",
    tspb.ScalarType.STRING: "str",  # will be converted to 'object' for pandas series index
    tspb.ScalarType.INT: "int64",
    tspb.ScalarType.BOOL: "bool",  # will be converted to 'object' for pandas series index
    tspb.ScalarType.DATE: "object",  # date is not supported by pandas series, so we default to object (we could use datetime64[ns], but this would typecast to datetime)
    tspb.ScalarType.DATETIME: "datetime64[ns]",
    tspb.ScalarType.DATETIME64: "datetime64[ns]",
    tspb.ScalarType.TIMESTAMP: "datetime64[ns]",
    tspb.ScalarType.EPOCH: "datetime64[ns]",
    tspb.ScalarType.ISO8601: "datetime64[ns]",
    tspb.ScalarType.BYTES: "bytes",  # will be converted to 'object' for pandas series index
}

STRING_SCALAR_TYPE = {
    "double": tspb.ScalarType.FLOAT,
    "doubles": tspb.ScalarType.FLOAT,
    "float": tspb.ScalarType.FLOAT,
    "floats": tspb.ScalarType.FLOAT,
    "float_": tspb.ScalarType.FLOAT,
    "float16": tspb.ScalarType.FLOAT,
    "float32": tspb.ScalarType.FLOAT,
    "float64": tspb.ScalarType.FLOAT,
    "str": tspb.ScalarType.STRING,
    "string": tspb.ScalarType.STRING,
    "string_": tspb.ScalarType.STRING,
    "strings": tspb.ScalarType.STRING,
    "int": tspb.ScalarType.INT,
    "ints": tspb.ScalarType.INT,
    "int64": tspb.ScalarType.INT,
    "int_": tspb.ScalarType.INT,
    "int8": tspb.ScalarType.INT,
    "int16": tspb.ScalarType.INT,
    "int32": tspb.ScalarType.INT,
    "uint8": tspb.ScalarType.INT,
    "uint16": tspb.ScalarType.INT,
    "uint32": tspb.ScalarType.INT,
    "uint64": tspb.ScalarType.INT,
    "bool": tspb.ScalarType.BOOL,
    "bool_": tspb.ScalarType.BOOL,
    "bools": tspb.ScalarType.BOOL,
    "date": tspb.ScalarType.DATE,
    "datetime": tspb.ScalarType.DATETIME,
    "datetime64": tspb.ScalarType.DATETIME64,
    "datetime64[ns]": tspb.ScalarType.DATETIME64,
    # pandas 3 gives times from text or datetimes microseconds, or seconds, not nanoseconds
    "datetime64[us]": tspb.ScalarType.DATETIME64,
    "datetime64[ms]": tspb.ScalarType.DATETIME64,
    "datetime64[s]": tspb.ScalarType.DATETIME64,
    "timestamp": tspb.ScalarType.TIMESTAMP,
    "timestamps": tspb.ScalarType.TIMESTAMP,
    "epoch": tspb.ScalarType.EPOCH,
    "iso8601": tspb.ScalarType.ISO8601,
    "bytes": tspb.ScalarType.BYTES,
    "json": tspb.ScalarType.BYTES,
}

SCALAR_FIELD_TYPE = {
    float: tspb.ScalarType.FLOAT,
    numpy.float16: tspb.ScalarType.FLOAT,
    numpy.float32: tspb.ScalarType.FLOAT,
    numpy.float64: tspb.ScalarType.FLOAT,
    str: tspb.ScalarType.STRING,
    int: tspb.ScalarType.INT,
    numpy.uint8: tspb.ScalarType.INT,
    numpy.uint16: tspb.ScalarType.INT,
    numpy.uint32: tspb.ScalarType.INT,
    numpy.uint64: tspb.ScalarType.INT,
    numpy.int8: tspb.ScalarType.INT,
    numpy.int16: tspb.ScalarType.INT,
    numpy.int32: tspb.ScalarType.INT,
    numpy.int64: tspb.ScalarType.INT,
    bool: tspb.ScalarType.BOOL,
    numpy.bool: tspb.ScalarType.BOOL,
    pandas.Timestamp: tspb.ScalarType.TIMESTAMP,
    numpy.datetime64: tspb.ScalarType.DATETIME64,
    datetime.datetime: tspb.ScalarType.DATETIME,
    datetime.date: tspb.ScalarType.DATE,
    bytes: tspb.ScalarType.BYTES,
    wtpb.Any: tspb.ScalarType.BYTES,
}


def is_timestamp(scalar_type: int | None) -> bool:
    """Whether scalar_type is one of the times that go as a protobuf Timestamp."""
    return scalar_type in (
        tspb.ScalarType.TIMESTAMP,
        tspb.ScalarType.DATETIME,
        tspb.ScalarType.DATE,
        tspb.ScalarType.DATETIME64,
    )


def tsobj_scalar_type(
    pbobj: wtpb.Scalar | wtpb.Array | wtpb.MultiMap | None,
) -> int | None:
    """The scalar type of the field a wire Scalar, Array or MultiMap holds its values in."""
    if pbobj is None:
        return None
    field = pbobj.WhichOneof("union")
    return STRING_SCALAR_TYPE.get(field, tspb.ScalarType.UNKNOWN)


# A value's own scalar type


def get_scalar_type(obj: Any) -> int | None:
    """A value's own scalar type, by its class, or None for a value the wire has none for."""
    st = SCALAR_FIELD_TYPE.get(type(obj))
    if st is not None:
        return st
    if isinstance(obj, numpy.generic):
        st = numpy_scalar_type(obj)
        if st is not None:
            return st
    # A subclass of str, int or float goes as its base class does: numpy's str_, which
    # strings taken out of a numpy array are, and the members of a str Enum or an IntEnum
    if isinstance(obj, str):
        return tspb.ScalarType.STRING
    if isinstance(obj, (int, float)) and not isinstance(obj, bool):
        return tspb.ScalarType.INT if isinstance(obj, int) else tspb.ScalarType.FLOAT
    if is_bytes(obj):
        return tspb.ScalarType.BYTES
    return None


def numpy_scalar_type(obj: numpy.generic) -> int | None:
    """A numpy scalar's type by its kind, since numpy has two classes for some sizes and
    the names in SCALAR_FIELD_TYPE are aliases of one of them: intc next to int32 in
    Pyodide, longlong next to int64 and longdouble on x86_64"""
    if isinstance(obj, numpy.bool_):
        return tspb.ScalarType.BOOL
    # timedelta64 is a signed integer to numpy, but not a number of ours
    if isinstance(obj, numpy.integer) and not isinstance(obj, numpy.timedelta64):
        return tspb.ScalarType.INT
    if isinstance(obj, numpy.floating):
        return tspb.ScalarType.FLOAT
    return None


def is_bytes(obj: Any) -> bool:
    """Whether obj is a container of bytes with a type: none is, for now."""
    # TODO find a container for bytes with type_url and value
    # List and Tuple are not ok
    return False


def infer_scalar_type(obj: Any) -> int | None:
    """A value's scalar type, or None for None and for a value the wire has no type for."""
    if obj is None:
        return None
    return get_scalar_type(obj)


# The scalar type of many values


def infer_map_type(objs: Any) -> int | None:
    """The scalar type of a dict's values, or None when they have none or its keys aren't text."""
    if map is None or not isinstance(objs, (dict, typing.Mapping)) or len(objs) == 0:
        return None
    vtype = infer_array_type(list(objs.values()))
    if vtype is None:
        return None
    if infer_array_type(list(objs.keys())) != tspb.ScalarType.STRING:
        log.warning("Map keys must be strings")
        return None
    return vtype


def infer_array_type(objs: Iterable[Any] | None) -> int | None:
    """The one scalar type of many values, leaving out the missing ones, or None if they have none."""
    typed, nans = present_objs(objs)
    if not typed:
        log.debug("Cannot infer type of empty array or array of None")
        return None
    types = set(map(type, typed))
    if len(types) == 1:
        st = get_scalar_type(typed[0])
    else:
        # Classes of one scalar type, such as int and numpy.int64, go together
        sts = {get_scalar_type(x) for x in {type(x): x for x in typed}.values()}
        if sts == {tspb.ScalarType.INT, tspb.ScalarType.FLOAT}:
            # Ints and floats are floats, as pandas makes them
            return tspb.ScalarType.FLOAT
        st = sts.pop() if len(sts) == 1 else None
    if st == tspb.ScalarType.INT and nans:
        # So are ints with NaN, which is a float
        return tspb.ScalarType.FLOAT
    if st is None:
        log.warning("Cannot infer type of array of mixed types")
    return st


def ensure_consistent_objs(objs: Iterable[Any] | None) -> tuple[Any, bool | None]:
    """Returns the first non null object and whether the set of objects has consistent types
    If objs is empty or contains only nulls, then None is returned. None, pandas.NA and NaT
    are nulls, and so is NaN among objects of another type, as pandas marks a missing one.
    """
    typed, _ = present_objs(objs)
    if not typed:
        return None, None
    return typed[0], len(set(map(type, typed))) == 1


def present_objs(objs: Iterable[Any] | None) -> tuple[list[Any], bool]:
    """The objects that aren't nulls, as ensure_consistent_objs counts them, and whether a
    NaN was left out among them"""
    if objs is None or not isinstance(objs, collections.abc.Iterable) or len(objs) == 0:
        return [], False
    objs = list(objs)
    candidates = null_positions(objs)
    nulls = {i for i in candidates if is_null(objs[i])}
    nans = {i for i in candidates if is_nan(objs[i])}
    # NaN is a value when nothing else is present
    skip = nulls | nans if len(nulls) + len(nans) < len(objs) else nulls
    typed = [x for i, x in enumerate(objs) if i not in skip] if skip else objs
    return typed, bool(skip & nans)


def get_series_value_type(
    series: pandas.Series | pandas.Index, force_object_to_str: bool = False
) -> int | None:
    """
    force_object_to_str: if True, object dtype will be converted to string
            we do this b/c pandas series.index.dtype for str is 'object' and our schema doesn't support any other values whereby 'object' would be a valid type
    """
    dtype = str(series.dtype)
    value_type = STRING_SCALAR_TYPE.get(dtype)
    if value_type is None:
        value_type = infer_array_type(series.tolist())
    if value_type is None and isinstance(series.dtype, pandas.DatetimeTZDtype):
        # an empty one, such as a UTC index a filter left no rows of, as a naive one is typed
        # and as dataframe_column_type types an empty column of times
        value_type = tspb.ScalarType.DATETIME64
    if value_type is None and force_object_to_str and dtype == "object":
        return tspb.ScalarType.STRING
    return value_type


def read_scalar_type(
    declared: int | None,
    wire: int | None,
    floats: Callable[[], Iterable[Any]],
    masked: Iterable[int] = (),
) -> int | None:
    """The scalar type to read a wire's values as, from the type declared and the wire's own.

    A value can come in another field than the declared type's, as an API caller, a model's
    dagboard or a brick whose result doesn't match its annotation sends it, and the engines let
    an int and a float through as one group. It's read as the declared type where that type's
    reading holds the wire's values: ints declared float as floats, floats declared int as ints
    when each one is whole (`floats` gives them), and else by the wire's own type, so that the
    brick gets the values, never none.
    """
    if not declared:
        return wire
    if wire in (declared, tspb.ScalarType.UNKNOWN):
        return declared
    if declared == tspb.ScalarType.FLOAT and wire == tspb.ScalarType.INT:
        return declared
    if declared == tspb.ScalarType.INT and wire == tspb.ScalarType.FLOAT:
        skip = set(masked)
        whole = all(
            i in skip or float(x).is_integer() for i, x in enumerate(floats())
        )
        return declared if whole else wire
    if is_timestamp(declared) and wire == tspb.ScalarType.TIMESTAMP:
        return declared
    return wire


# Missing values


def null_positions(values: Sequence[Any]) -> list[int]:
    """The positions of the elements pandas.isna finds missing, which include every null
    and NaN that is_null and is_nan find. Vectorised, as checking each element in Python is
    slow."""
    objs = numpy.fromiter(values, dtype=object, count=len(values))
    return [int(i) for i in numpy.flatnonzero(pandas.isna(objs))]


def is_null(obj: Any) -> bool:
    """Whether obj is a missing element of any type: None, pandas.NA or NaT"""
    if obj is None or obj is pandas.NA or obj is pandas.NaT:
        return True
    return isinstance(obj, numpy.datetime64) and bool(numpy.isnat(obj))


def is_nan(obj: Any) -> bool:
    """Whether obj is a float NaN, Python's or numpy's."""
    return isinstance(obj, (float, numpy.floating)) and math.isnan(obj)


def is_missing(obj: Any, scalar_type: int | None) -> bool:
    """Whether an element of an array of scalar_type goes in the null mask. NaN is a value
    in floats, and a missing element of any other type, as pandas marks one."""
    if is_null(obj):
        return True
    return scalar_type != tspb.ScalarType.FLOAT and is_nan(obj)
