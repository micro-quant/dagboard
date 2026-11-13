"""The encoder for each kind of object: what a brick returns, or a default it declares, as a wire
Value, with the DataType it is sent as.

The encoder for an object is picked by its type. It infers the object's type, which is checked
against the type the brick declares, if any, and the declared type is the one sent, since it can
say more."""

from __future__ import annotations

import collections
import typing
from collections.abc import Callable
from typing import Any

import numpy
import pandas
import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

from bridge_core.encoding.arrays import ints_as_floats
from bridge_core.encoding.compatibility import (
    compatible_data_types,
    compatible_kinds,
    declared_values_type,
    type_words,
)
from bridge_core.encoding.dataframes import encode_dataframe
from bridge_core.encoding.errors import UNDECODED_TEXT, CannotConvertObject, UnexpectedObjectType
from bridge_core.encoding.multimaps import encode_multimap, is_ordered_multimap
from bridge_core.encoding.scalar_types import get_scalar_type, is_null
from bridge_core.encoding.scalars import encode_error, encode_none, encode_scalar
from bridge_core.encoding.series import encode_list, encode_ndarray, encode_series

# The encoder for each type of object that isn't a scalar, by the object's own type, or by the
# type an annotation names
TYPE_TO_ENCODER = {
    list: encode_list,
    set: encode_list,
    tuple: encode_list,
    typing.List: encode_list,  # noqa: UP006 (a key, as an annotation may name it)
    pandas.Series: encode_series,
    pandas.DataFrame: encode_dataframe,
    numpy.ndarray: encode_ndarray,
    dict: encode_multimap,
    collections.OrderedDict: encode_multimap,
    typing.Dict: encode_multimap,  # noqa: UP006 (a key, as an annotation may name it)
    typing.Mapping: encode_multimap,
    Exception: encode_error,
    wtpb.Error: encode_error,
}


def get_encoder(obj: Any) -> Callable[..., tuple[wtpb.Value | None, tspb.DataType]] | None:
    """The encoder for a value, by its type, or None for a value the wire has no type for."""
    # A missing value, such as the NaT of a time that pandas gives for the latest of no times,
    # goes as None does
    if is_null(obj):
        return encode_none
    if get_scalar_type(obj) is not None:
        return encode_scalar
    if isinstance(obj, (list, tuple)):
        if is_ordered_multimap(obj):
            return encode_multimap
        else:
            return encode_list
    if obj is None:
        return encode_none
    return TYPE_TO_ENCODER.get(type(obj))


def obj_to_value(
    obj: Any, expected_dt: tspb.DataType | None = None, what: str | None = None
) -> tuple[wtpb.Value, tspb.DataType]:
    """obj as a wire value, with its type: the one declared, expected_dt, when obj fits it. what names obj
    in the error when it doesn't fit, such as "the default of x"; without it, obj is the brick's result."""
    encoder = get_encoder(obj)
    if encoder is None:
        raise CannotConvertObject(obj)
    v, dt = _encode(encoder, obj, expected_dt)
    if expected_dt is not None and expected_dt.ByteSize() > 0:
        # Check the inferred type, then send the declared one, which can say more
        _check_declared(obj, dt, expected_dt, what)
        v = _as_declared_floats(obj, v, dt, expected_dt)
        dt = expected_dt
    return v, dt


def _encode(
    encoder: Callable[..., tuple[wtpb.Value | None, tspb.DataType]],
    obj: Any,
    expected_dt: tspb.DataType | None,
) -> tuple[wtpb.Value | None, tspb.DataType]:
    """obj encoded by encoder, with the type and the value it infers"""
    try:
        if encoder is encode_multimap:
            # A dict's values have no null mask, so a None goes as the NaN of a float dict
            # declared, and can't go in an int one
            return encoder(obj, declared_values_type(expected_dt, "multimap"))
        if encoder in (encode_list, encode_series, encode_ndarray):
            # Only missing values take the type declared, if any, as they have none of their own
            return encoder(obj, declared_values_type(expected_dt, "series"))
        return encoder(obj)
    except UnicodeEncodeError as e:
        raise CannotConvertObject(UNDECODED_TEXT) from e


def _check_declared(
    obj: Any, dt: tspb.DataType, expected_dt: tspb.DataType, what: str | None
) -> None:
    """Raises UnexpectedObjectType when obj, of the inferred type dt, can't go where expected_dt
    is declared"""
    if compatible_kinds(dt, expected_dt) and compatible_data_types(
        dt, expected_dt, optimistic=True
    ):
        return
    if what:
        text = "%s is %s where the brick declares %s"
        words = (what, type_words(dt, obj), type_words(expected_dt))
    else:
        text = "the brick returns %s where it declares %s"
        words = (type_words(dt, obj), type_words(expected_dt))
    raise UnexpectedObjectType(text % words)


def _as_declared_floats(
    obj: Any, v: wtpb.Value | None, dt: tspb.DataType, expected_dt: tspb.DataType
) -> wtpb.Value | None:
    """The wire value v of obj, with its ints as floats where expected_dt declares floats"""
    if (
        expected_dt.WhichOneof("union") == "scalar"
        and expected_dt.scalar == tspb.ScalarType.FLOAT
        and dt.WhichOneof("union") == "scalar"
        and dt.scalar == tspb.ScalarType.INT
    ):
        # An int where a float is declared, such as `x: float = 2` returned, goes as the float
        # declared, so a reader that checks the type gets the one it asked for
        v = wtpb.Value(scalar=wtpb.Scalar(float=float(obj)))
    if (
        declared_values_type(expected_dt, "series") == tspb.ScalarType.FLOAT
        and v is not None
        and v.WhichOneof("union") == "series"
        and v.series.values.WhichOneof("union") == "ints"
    ):
        # So do the ints of a list, ndarray or Series declared float, which a reader
        # decodes by the declared type
        v.series.values.CopyFrom(ints_as_floats(v.series.values))
    return v
