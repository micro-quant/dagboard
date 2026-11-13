"""Decodes the wire's values into what a brick receives, and encodes what it returns.

This module encodes a brick's results and decodes its inputs, each a map of named values. The
code for one value is in the bridge_core.encoding package: its encode and decode modules pick the
encoder or decoder for each value, and its other modules hold the code for each kind of value.
Callers import every name from here, so this module re-exports the names of those modules too."""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Any

import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

from bridge_core.encoding.arrays import (
    EMPTY_DTYPES,
    FLOAT_FIELDS,
    NANOSECOND_TIMES,
    NULLABLE_DTYPES,
    array_floats,
    array_scalar_type,
    datetime64_values,
    decode_array,
    decode_column,
    decode_times,
    encode_array,
    encode_datetime64,
    encode_floats,
    ints_as_floats,
    timestamp_items_bytes,
    varint_columns,
)
from bridge_core.encoding.compatibility import (
    COMPATIBLE_SCALARS,
    TS_INDEX_TYPES,
    compatible_data_types,
    compatible_dataframes,
    compatible_kinds,
    compatible_scalar_types,
    compatible_series,
    compatible_value_data_type,
    declared_values_type,
    is_timeseries,
    type_words,
    value_data_type,
)
from bridge_core.encoding.dataframes import (
    NULLABLE_KINDS,
    align_dataframe_columns,
    align_dataframe_rows,
    dataframe_column_type,
    decode_dataframe,
    encode_dataframe,
)
from bridge_core.encoding.decode import extract_union_value, value_to_obj
from bridge_core.encoding.encode import TYPE_TO_ENCODER, get_encoder, obj_to_value
from bridge_core.encoding.errors import (
    UNDECODED_TEXT,
    CannotConvertObject,
    CannotConvertValue,
    InconsistentDataType,
    UnexpectedObjectType,
)
from bridge_core.encoding.index import (
    decode_dimension,
    decode_index,
    encode_dimension,
    encode_index,
    is_datetime_level,
)
from bridge_core.encoding.multimaps import (
    MULTIMAP_FIELDS,
    declared_multimap_type,
    decode_multimap,
    encode_empty_multimap,
    encode_multimap,
    flatten,
    group_pairs,
    is_ordered_multimap,
)
from bridge_core.encoding.scalar_types import (
    SCALAR_FIELD_TYPE,
    SCALAR_TYPE_STRING,
    STRING_SCALAR_TYPE,
    ensure_consistent_objs,
    get_scalar_type,
    get_series_value_type,
    infer_array_type,
    infer_map_type,
    infer_scalar_type,
    is_bytes,
    is_missing,
    is_nan,
    is_null,
    is_timestamp,
    null_positions,
    numpy_scalar_type,
    present_objs,
    read_scalar_type,
    tsobj_scalar_type,
)
from bridge_core.encoding.scalars import (
    ASSUME_LOCAL_TZ,
    LOCAL_TZ_ADJUST,
    NANOSECOND_SECONDS,
    NOT_A_FILE_WITH_TYPE,
    TICKS_PER_SECOND,
    decode_bytes,
    decode_scalar,
    decode_timestamp,
    encode_bytes,
    encode_error,
    encode_none,
    encode_scalar,
    encode_timestamp,
    is_dst,
    utc_datetime,
    utc_timestamp,
)
from bridge_core.encoding.series import (
    align_series_index,
    decode_ndarray,
    decode_pbseries,
    decode_series,
    decode_timeseries,
    encode_list,
    encode_ndarray,
    encode_series,
    timedelta_hint,
    untyped_values_type,
)

# What callers import from here: the names of the modules above, and this module's own.
__all__ = [
    "ASSUME_LOCAL_TZ",
    "COMPATIBLE_SCALARS",
    "CannotConvertObject",
    "CannotConvertValue",
    "DEFAULT_OUTPUT_KEY",
    "EMPTY_DTYPES",
    "FLOAT_FIELDS",
    "InconsistentDataType",
    "LOCAL_TZ_ADJUST",
    "MULTIMAP_FIELDS",
    "NANOSECOND_SECONDS",
    "NANOSECOND_TIMES",
    "NOT_A_FILE_WITH_TYPE",
    "NULLABLE_DTYPES",
    "NULLABLE_KINDS",
    "SCALAR_FIELD_TYPE",
    "SCALAR_TYPE_STRING",
    "STRING_SCALAR_TYPE",
    "TICKS_PER_SECOND",
    "TS_INDEX_TYPES",
    "TYPE_TO_ENCODER",
    "UNDECODED_TEXT",
    "UnexpectedObjectType",
    "align_dataframe_columns",
    "align_dataframe_rows",
    "align_series_index",
    "array_floats",
    "array_scalar_type",
    "compatible_data_types",
    "compatible_dataframes",
    "compatible_kinds",
    "compatible_scalar_types",
    "compatible_series",
    "compatible_value_data_type",
    "dataframe_column_type",
    "datetime64_values",
    "declared_multimap_type",
    "declared_values_type",
    "decode_array",
    "decode_bytes",
    "decode_column",
    "decode_dataframe",
    "decode_dimension",
    "decode_index",
    "decode_multimap",
    "decode_ndarray",
    "decode_pbseries",
    "decode_scalar",
    "decode_series",
    "decode_times",
    "decode_timeseries",
    "decode_timestamp",
    "encode_array",
    "encode_bytes",
    "encode_dataframe",
    "encode_datetime64",
    "encode_dimension",
    "encode_empty_multimap",
    "encode_error",
    "encode_floats",
    "encode_index",
    "encode_list",
    "encode_multimap",
    "encode_ndarray",
    "encode_none",
    "encode_results",
    "encode_scalar",
    "encode_series",
    "encode_timestamp",
    "ensure_consistent_objs",
    "extract_union_value",
    "flatten",
    "get_encoder",
    "get_scalar_type",
    "get_series_value_type",
    "group_pairs",
    "infer_array_type",
    "infer_map_type",
    "infer_scalar_type",
    "ints_as_floats",
    "is_bytes",
    "is_datetime_level",
    "is_dst",
    "is_missing",
    "is_nan",
    "is_null",
    "is_ordered_multimap",
    "is_single_output",
    "is_timeseries",
    "is_timestamp",
    "null_positions",
    "numpy_scalar_type",
    "obj_map_to_value_map",
    "obj_to_value",
    "present_objs",
    "read_scalar_type",
    "timedelta_hint",
    "timestamp_items_bytes",
    "tsobj_scalar_type",
    "type_words",
    "untyped_values_type",
    "utc_datetime",
    "utc_timestamp",
    "value_data_type",
    "value_map_to_obj_map",
    "value_to_obj",
    "varint_columns",
]


# The encoder logs under one name, whichever of its modules logs
log = logging.getLogger("bridge_core.encoder")

DEFAULT_OUTPUT_KEY = ""


# A brick's results and inputs


def encode_results(results: Any, dt_map: Mapping[str, tspb.DataType] | None) -> wtpb.ValueMap:
    """Encodes what a brick returns as its outputs: a tuple's values by position, a dict's by name
    when the brick declares several outputs, and any other result as its one output."""
    # TODO distinguish between returning a series and returning multiple outputs
    if isinstance(results, tuple):
        # Should we require for a typing.Tuple annotation in this case?
        # Returns a tuple of values -> {"0": first_value, "1": second_value, "2": third_value, ...}
        obj_map = {str(i): v for i, v in enumerate(results)}
    elif isinstance(results, dict) and not is_single_output(dt_map):
        # Returns named outputs, as a typing.TypedDict annotation declares them
        obj_map = results
    else:
        # Singleton result -> {"": value}
        obj_map = {DEFAULT_OUTPUT_KEY: results}
    vmap = obj_map_to_value_map(obj_map, dt_map)
    return vmap


def is_single_output(dt_map: Mapping[str, tspb.DataType] | None) -> bool:
    """Whether the function declares one output, such as -> dict[str, float]"""
    return dt_map is not None and list(dt_map) == [DEFAULT_OUTPUT_KEY]


def obj_map_to_value_map(
    obj_map: Mapping[str, Any], dt_map: Mapping[str, tspb.DataType] | None
) -> wtpb.ValueMap:
    """Encodes named values as a ValueMap, each as the type dt_map declares for its name."""
    outitems = []
    for k, obj in obj_map.items():
        dt = None
        if dt_map is not None:
            dt = dt_map.get(k, None)
            if dt is None or dt.ByteSize() == 0:
                dt = None
        try:
            value, dt = obj_to_value(obj, dt)
        except (CannotConvertObject, UnexpectedObjectType) as e:
            # Name the output, since the brick's code doesn't show which one failed
            what = "the result" if k == DEFAULT_OUTPUT_KEY else f"output {k!r}"
            raise type(e)(f"Cannot send {what}: {e}") from e
        outitems.append(wtpb.NamedValue(name=k, value=value))
    vmap = wtpb.ValueMap(items=outitems)
    return vmap


def value_map_to_obj_map(
    vmap: wtpb.ValueMap, dt_map: Mapping[str, tspb.DataType] | None
) -> dict[str, Any]:
    """Decodes a ValueMap's named values, each as the type dt_map declares for its name."""
    out = {}
    for kv in vmap.items:
        k, v = (kv.name, kv.value)
        dt = None
        if dt_map:
            dt = dt_map.get(k, None)
        out[k] = value_to_obj(v, dt)
    return out
