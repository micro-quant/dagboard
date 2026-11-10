"""A list, a numpy ndarray and a pandas Series, as the wire's Series: an Array of the values,
with a pandas Series' index, or an ndarray's shape, as its dimensions. The SeriesType's
container says which of them a brick gets."""

from __future__ import annotations

import datetime
from collections.abc import Sequence
from typing import Any

import numpy
import pandas
import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

from bridge_core.encoding.arrays import (
    NANOSECOND_TIMES,
    array_scalar_type,
    decode_array,
    decode_column,
    decode_times,
    encode_array,
)
from bridge_core.encoding.errors import CannotConvertObject
from bridge_core.encoding.index import decode_index, encode_dimension, encode_index
from bridge_core.encoding.scalar_types import (
    get_series_value_type,
    infer_array_type,
    is_nan,
    is_null,
)

# The nullable dtypes that hold a missing value of a numpy dtype's kind: int, unsigned or bool
NULLABLE_KINDS = {"i": "Int64", "u": "UInt64", "b": "boolean"}


def encode_list(
    obj: Sequence[Any], missing_type: int | None = None
) -> tuple[wtpb.Value, tspb.DataType]:
    """Encodes a list, a tuple or a set as a Series whose container is LIST."""
    value_type = infer_array_type(obj)
    if value_type is None and any(not is_null(x) for x in obj):
        # Mixed or unknown types fail, as a dataframe column's do, instead of sending
        # no values
        raise CannotConvertObject(obj)
    if value_type is None and len(obj) > 0:
        # Only missing values go as strings, each masked, as a dataframe column of them does,
        # unless another type is declared
        value_type = missing_type or tspb.ScalarType.STRING
    dt = tspb.DataType(
        series=tspb.SeriesType(
            values=value_type, container=tspb.SeriesContainerType.LIST
        )
    )
    v = wtpb.Value(series=wtpb.Series(values=encode_array(obj, value_type)))
    return v, dt


def encode_ndarray(
    obj: numpy.ndarray, missing_type: int | None = None
) -> tuple[wtpb.Value | None, tspb.DataType]:
    """Encodes a numpy ndarray as a Series of its flattened values, with its shape as dimensions."""
    v = values = index = None
    flatobj = obj.flatten()
    value_type = get_series_value_type(flatobj)
    if value_type is None:
        value_type = untyped_values_type(
            f"an array of dtype {obj.dtype}", obj.dtype, flatobj.tolist(), missing_type
        )
    dt = tspb.DataType(
        series=tspb.SeriesType(
            values=value_type, container=tspb.SeriesContainerType.NDARRAY
        )
    )
    # A datetime64 array's tolist() gives nanoseconds as ints, so it goes as it is
    values = encode_array(
        flatobj if flatobj.dtype.kind == "M" else flatobj.tolist(), value_type
    )
    if len(obj.shape) > 0:
        index = wtpb.MultiIndex()
        for dimsize in obj.shape:
            dim, _ = encode_dimension(dimsize)
            index.dimensions.append(dim)
    if values is not None or index is not None:
        v = wtpb.Value(series=wtpb.Series(values=values, index=index))
    return v, dt


def decode_ndarray(series: wtpb.Series, vt: int | None) -> numpy.ndarray | None:
    """Decodes a Series as a numpy ndarray, in the shape its dimensions give."""
    if series.values is None or series.values.ByteSize() == 0:
        if len(series.index.dimensions) == 1 and series.index.dimensions[0].size == 0:
            values = []
        else:
            return None
    elif array_scalar_type(series.values, vt) in NANOSECOND_TIMES:
        # numpy's own times, naive as they are and in UTC as the wire's are, with NaT for a
        # missing one, so that the brick compares and subtracts them as times, not as objects
        values = decode_times(series.values).tz_convert(None).to_numpy()
    else:
        values = decode_array(series.values, vt)
    # The wire's ints are 64-bit. numpy's default int is the C long, 32 bits in Pyodide, where a
    # brick's sums and products would wrap past 2^31 and differ from a 64-bit host's. A masked
    # int is None, which keeps the array of objects it has in every host.
    ints = array_scalar_type(series.values, vt) == tspb.ScalarType.INT and None not in values
    arr = numpy.array(values, dtype=numpy.int64 if ints and len(values) else None)
    if (
        series.index is not None
        and series.index.ByteSize() > 0
        and len(series.index.dimensions) > 0
    ):
        shape = tuple(d.size for d in series.index.dimensions)
        arr.shape = shape
    return arr


def align_series_index(series: pandas.Series) -> pandas.Series:
    """Ensure a series index is the cartesian product of the unique levels, and that codes are not reshuffled.
    A combination the series lacks is a missing value: an int or bool series becomes nullable
    first, so that it isn't turned into floats and NaN, as align_dataframe_rows fills a frame."""
    if series.index.nlevels > 1:
        levels = [
            series.index.get_level_values(i).unique()
            for i in range(series.index.nlevels)
        ]
        new_index = pandas.MultiIndex.from_product(levels, names=series.index.names)
        if not series.index.equals(new_index):
            dtype = series.dtype
            nullable = NULLABLE_KINDS.get(dtype.kind) if isinstance(dtype, numpy.dtype) else None
            if nullable is not None and len(series.index) < len(new_index):
                series = series.astype(nullable)
            series = series.reindex(new_index)
    return series


def encode_series(
    series: pandas.Series, missing_type: int | None = None
) -> tuple[wtpb.Value, tspb.DataType]:
    """Encodes a pandas Series as a Series, with its index as dimensions."""
    v = None
    # TODO implement sparse series
    series = align_series_index(series)
    value_type = get_series_value_type(series)
    index, dim_types = encode_index(series.index)
    values = series if series.dtype.kind == "M" else series.tolist()
    if value_type is None:
        value_type = untyped_values_type(
            f"a series of dtype {series.dtype}", series.dtype, values, missing_type
        )
    v = wtpb.Value(
        series=wtpb.Series(index=index, values=encode_array(values, value_type))
    )
    dt = tspb.DataType(
        series=tspb.SeriesType(
            values=value_type,
            index=dim_types,
            container=tspb.SeriesContainerType.SERIES,
        )
    )
    return v, dt


def decode_series(series: wtpb.Series, st: tspb.SeriesType) -> Any:
    """Decodes a Series as the container its type names: a list, an ndarray or a pandas Series."""
    ct = st.container
    vt = st.values
    if ct == tspb.SeriesContainerType.LIST:
        return decode_array(series.values, vt)
    elif ct == tspb.SeriesContainerType.NDARRAY:
        return decode_ndarray(series, vt)
    elif ct == tspb.SeriesContainerType.SERIES:
        return decode_pbseries(series, st)
    elif ct == tspb.SeriesContainerType.TIMESERIES:
        return decode_timeseries(series, st)
    raise CannotConvertObject(st)


def decode_pbseries(series: wtpb.Series, st: tspb.SeriesType) -> pandas.Series:
    """Decodes a Series as a pandas Series, with its index."""
    index = decode_index(series.index, st.index)
    values = decode_column(series.values, st.values)
    # TODO implement sparse series
    return pandas.Series(values, index=index)


def decode_timeseries(series: wtpb.Series, st: tspb.SeriesType) -> pandas.Series:
    """Decodes a time series' Series as a pandas Series."""
    series = decode_pbseries(series, st)
    # TODO check if it is a valid timeseries
    # assert(is_timeseries(series.index, optimistic=True))
    return series


# Values with no type


def untyped_values_type(
    what: str, dtype: Any, values: Sequence[Any], missing_type: int | None = None
) -> int | None:
    """The type of values that no type was found for: none for no values, which go as an
    empty array, and for only missing ones missing_type, the one declared, or else STRING,
    as a dataframe column of them is typed, so that each keeps its place. Any others fail, as a dataframe column's do. Without it the
    values would go as nothing, and the next brick would get an index and no values."""
    if len(values) == 0:
        return None
    if all(is_null(v) or is_nan(v) for v in values):
        return missing_type or tspb.ScalarType.STRING
    raise CannotConvertObject(
        f"Cannot send {what}: its values are of a type a series cannot hold, or of mixed types"
        + timedelta_hint(dtype, values)
    )


def timedelta_hint(dtype: Any, values: Sequence[Any]) -> str:
    """How to send durations, which have no type of their own on the wire, for an error's text"""
    if getattr(dtype, "kind", None) == "m" or any(
        isinstance(v, (datetime.timedelta, numpy.timedelta64)) for v in values
    ):
        return (
            ". Convert durations to numbers first, such as with .dt.total_seconds()"
            " or by dividing them by pd.Timedelta(days=1)"
        )
    return ""
