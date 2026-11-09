"""The wire's Array: the values of a list, an ndarray, a series, an index level or a dataframe's
column, of one scalar type, with a null mask for the missing ones.

Arrays of times go from their datetime64 ticks at once, as numpy writes their wire bytes, and
other arrays element by element."""

from __future__ import annotations

import math
from collections.abc import Callable, Iterable, Sequence
from typing import Any

import numpy
import pandas
import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

from bridge_core.encoding.scalar_types import (
    is_missing,
    is_timestamp,
    null_positions,
    read_scalar_type,
    tsobj_scalar_type,
)
from bridge_core.encoding.scalars import (
    NANOSECOND_SECONDS,
    TICKS_PER_SECOND,
    decode_bytes,
    decode_timestamp,
    encode_bytes,
    encode_timestamp,
)

# The scalar types a column holds as pandas times in nanoseconds
NANOSECOND_TIMES = (tspb.ScalarType.TIMESTAMP, tspb.ScalarType.DATETIME64)

# The Array fields that hold floats
FLOAT_FIELDS = ("floats", "doubles")

# The nullable pandas dtypes that hold a missing int or bool as pandas.NA. A missing
# float is NaN, a missing timestamp NaT, and other types keep None in an object column.
NULLABLE_DTYPES = {
    tspb.ScalarType.INT: "Int64",
    tspb.ScalarType.BOOL: "boolean",
}


# The dtype of an empty column of each scalar type, as a column holding values has it
EMPTY_DTYPES = {
    tspb.ScalarType.INT: "int64",
    tspb.ScalarType.FLOAT: "float64",
    tspb.ScalarType.BOOL: "bool",
    tspb.ScalarType.TIMESTAMP: "datetime64[ns, UTC]",
    tspb.ScalarType.DATETIME: "datetime64[ns, UTC]",
    tspb.ScalarType.DATETIME64: "datetime64[ns, UTC]",
}


# Encoding


def encode_array(values: Iterable[Any] | None, scalar_type: int | None) -> wtpb.Array | None:
    """Encodes values of one scalar type as an Array, with a null mask for the missing ones.

    It's None for values with no scalar type, unless there are none, which give an empty Array.
    """
    if values is None:
        return None
    if scalar_type is None:
        if len(values) == 0:
            return wtpb.Array()
        else:
            return None
    if is_timestamp(scalar_type):
        arr = encode_datetime64(values)
        if arr is not None:
            return arr
    values = list(values)
    # The null mask: a missing element keeps its slot, which holds its type's default,
    # or NaN for floats, so positions line up for readers that ignore the mask
    # (wire_types.proto)
    masked = {i for i in null_positions(values) if is_missing(values[i], scalar_type)}

    def items(encode: Callable[[Any], Any] | None = None, default: Any = None) -> list[Any]:
        if not masked:
            return values if encode is None else [encode(v) for v in values]
        return [
            default if i in masked else v if encode is None else encode(v)
            for i, v in enumerate(values)
        ]

    if scalar_type == tspb.ScalarType.FLOAT:
        arr = encode_floats(items(default=math.nan))
    elif scalar_type == tspb.ScalarType.STRING:
        arr = wtpb.Array(strings=wtpb.StringArray(items=items(default="")))
    elif scalar_type == tspb.ScalarType.INT:
        arr = wtpb.Array(ints=wtpb.IntArray(items=items(default=0)))
    elif scalar_type == tspb.ScalarType.BOOL:
        # the type-conversion here is needed b/c somehow the df generated in the server has numpy.bool_ values
        arr = wtpb.Array(bools=wtpb.BoolArray(items=items(bool, False)))
    elif is_timestamp(scalar_type):
        empty = wtpb.google_dot_protobuf_dot_timestamp__pb2.Timestamp()
        arr = wtpb.Array(
            timestamps=wtpb.TimestampArray(items=items(encode_timestamp, empty))
        )
    elif scalar_type == tspb.ScalarType.BYTES:
        arr = wtpb.Array(bytes=wtpb.BytesArray(items=items(encode_bytes, wtpb.Any())))
    else:
        raise NotImplementedError()
    for i in sorted(masked):
        arr.masked[i] = wtpb.Array.NULL
    return arr


def encode_floats(values: Iterable[float]) -> wtpb.Array:
    """doubles when a finite value has no float32 equal, such as 0.1, and floats
    otherwise, so float32 data keeps the smaller field that old readers know. NaN, the
    infinities and -0 fit both."""
    x = numpy.asarray(values, dtype=numpy.float64)
    with numpy.errstate(over="ignore"):
        rounded = x.astype(numpy.float32).astype(numpy.float64)
    finite = numpy.isfinite(x)
    # tolist gives Python floats, also for ints, which a float array holds with floats
    if numpy.any(x[finite] != rounded[finite]):
        return wtpb.Array(doubles=wtpb.DoubleArray(items=x.tolist()))
    return wtpb.Array(floats=wtpb.FloatArray(items=x.tolist()))


def ints_as_floats(arr: wtpb.Array) -> wtpb.Array:
    """An IntArray as the FLOAT array of the same numbers, with its null mask, and NaN in
    the masked slots, as encode_array leaves them in a float array"""
    values = [
        math.nan if i in arr.masked else float(x) for i, x in enumerate(arr.ints.items)
    ]
    out = encode_floats(values)
    for i, m in arr.masked.items():
        out.masked[i] = m
    return out


# Encoding times at once


def datetime64_values(values: Any) -> numpy.ndarray | None:
    """A datetime64 column, index or array, naive or in a zone, as a numpy datetime64 array
    of its UTC times, or None for anything else, such as a list or an object column"""
    dtype = getattr(values, "dtype", None)
    if dtype is None or getattr(dtype, "kind", None) != "M":
        return None
    if isinstance(dtype, pandas.DatetimeTZDtype):
        values = pandas.DatetimeIndex(values).tz_convert(None)
    return numpy.asarray(values)


def encode_datetime64(values: Any) -> wtpb.Array | None:
    """A TimestampArray of a datetime64 column, from its integer ticks, as encode_timestamp
    gives each element: naive times are UTC. It is None for anything that isn't
    datetime64 in seconds down to nanoseconds, which encode_array encodes element by
    element."""
    dates = datetime64_values(values)
    if dates is None:
        return None
    unit, count = numpy.datetime_data(dates.dtype)
    per_second = TICKS_PER_SECOND.get(unit)
    if per_second is None or count != 1:
        return None
    dates = dates.ravel()
    nat = numpy.isnat(dates)
    # divmod floors, so the nanos stay positive before 1970, as in encode_timestamp
    seconds, ticks = numpy.divmod(dates.view("int64"), per_second)
    nanos = ticks * (10**9 // per_second)
    # A missing element holds the empty Timestamp, and the null mask marks it
    seconds[nat] = 0
    nanos[nat] = 0
    arr = wtpb.Array()
    arr.timestamps.SetInParent()
    # Parsed from their wire bytes, which numpy writes: a million Timestamps made one by one take
    # most of a second in Pyodide
    arr.timestamps.MergeFromString(timestamp_items_bytes(seconds, nanos))
    for i in numpy.flatnonzero(nat).tolist():
        arr.masked[i] = wtpb.Array.NULL
    return arr


def varint_columns(
    values: numpy.ndarray, present: numpy.ndarray
) -> tuple[list[numpy.ndarray], list[numpy.ndarray]]:
    """The varint bytes of uint64 values, one array of n bytes for each byte of the longest,
    and for each, which values have it: those present that are that long"""
    top = int(values.max()) if len(values) else 0
    width = max(1, -(-top.bit_length() // 7))
    columns, valid = [], []
    rest = values
    for k in range(width):
        later = rest >> numpy.uint64(7)
        more = (later != 0).astype(numpy.uint8) << numpy.uint8(7)
        columns.append((rest & numpy.uint64(0x7F)).astype(numpy.uint8) | more)
        valid.append(present if k == 0 else present & (rest != 0))
        rest = later
    return columns, valid


def timestamp_items_bytes(seconds: numpy.ndarray, nanos: numpy.ndarray) -> bytes:
    """The wire bytes of a TimestampArray's items, from int64 arrays of their seconds and nanos,
    as protobuf writes them: each a length-delimited message of field 1, the seconds, and field
    2, the nanos, as varints, each left out when it is 0"""
    n = len(seconds)
    sec = seconds.astype(numpy.int64).view(numpy.uint64)
    nan = nanos.astype(numpy.int64).view(numpy.uint64)
    has_sec = sec != 0
    has_nan = nan != 0
    sec_columns, sec_valid = varint_columns(sec, has_sec)
    nan_columns, nan_valid = varint_columns(nan, has_nan)
    # An item's length, under 128, so it takes a byte
    size = has_sec.astype(numpy.uint8) + has_nan
    for valid in sec_valid + nan_valid:
        size += valid
    every = numpy.ones(n, dtype=bool)

    def tag(byte: int) -> numpy.ndarray:
        return numpy.full(n, byte, dtype=numpy.uint8)

    rows = numpy.column_stack(
        [tag(0x0A), size, tag(0x08), *sec_columns, tag(0x10), *nan_columns]
    )
    kept = numpy.column_stack([every, every, has_sec, *sec_valid, has_nan, *nan_valid])
    return rows[kept].tobytes()


# Decoding


def array_floats(arr: wtpb.Array) -> Sequence[float]:
    """An Array's floats, from whichever of its float fields it holds"""
    return arr.doubles.items if arr.WhichOneof("union") == "doubles" else arr.floats.items


def array_scalar_type(arr: wtpb.Array, scalar_type: int | None) -> int | None:
    """The scalar type decode_array reads an Array's elements as (read_scalar_type)"""
    return read_scalar_type(
        scalar_type, tsobj_scalar_type(arr), lambda: array_floats(arr), arr.masked
    )


def decode_array(arr: wtpb.Array, scalar_type: int | None) -> list[Any]:
    """An Array's elements, with None for each one its null mask marks"""
    if arr.ByteSize() == 0:
        return []
    scalar_type = array_scalar_type(arr, scalar_type)
    if scalar_type == tspb.ScalarType.FLOAT:
        # Both hold FLOAT, as 64-bit floats
        if arr.WhichOneof("union") == "doubles":
            values = list(arr.doubles.items)
        elif arr.WhichOneof("union") == "ints":
            # Ints where floats are declared, as older encoders send them
            values = [float(x) for x in arr.ints.items]
        else:
            values = list(arr.floats.items)
    elif scalar_type == tspb.ScalarType.STRING:
        values = list(arr.strings.items)
    elif scalar_type == tspb.ScalarType.INT and arr.WhichOneof("union") in FLOAT_FIELDS:
        # Whole floats where ints are declared; a masked one is a placeholder
        masked = set(arr.masked)
        values = [
            x if i in masked else int(x) for i, x in enumerate(array_floats(arr))
        ]
    elif scalar_type == tspb.ScalarType.INT:
        values = list(arr.ints.items)
    elif scalar_type == tspb.ScalarType.BOOL:
        values = list(arr.bools.items)
    elif is_timestamp(scalar_type):
        values = [decode_timestamp(t, scalar_type) for t in arr.timestamps.items]
    elif scalar_type == tspb.ScalarType.BYTES:
        values = [decode_bytes(b, scalar_type) for b in arr.bytes.items]
    else:
        raise NotImplementedError()
    # MISSING reads as NULL (wire_types.proto)
    for i in arr.masked:
        if 0 <= i < len(values):
            values[i] = None
    return values


def decode_times(arr: wtpb.Array) -> pandas.api.extensions.ExtensionArray:
    """A TimestampArray as a pandas array of UTC times, NaT where its null mask marks one:
    in nanoseconds, or in microseconds when a time is outside the years nanoseconds hold,
    so that the column has one unit"""
    items = arr.timestamps.items
    n = len(items)
    seconds = numpy.fromiter((t.seconds for t in items), dtype=numpy.int64, count=n)
    nanos = numpy.fromiter((t.nanos for t in items), dtype=numpy.int64, count=n)
    masked = [i for i in arr.masked if 0 <= i < n]
    seconds[masked] = 0
    nanos[masked] = 0
    low, high = NANOSECOND_SECONDS
    if n == 0 or (seconds.min() >= low and seconds.max() <= high):
        ticks, unit = seconds * 10**9 + nanos, "ns"
    else:
        ticks, unit = seconds * 10**6 + nanos // 1000, "us"
    times = ticks.view(f"datetime64[{unit}]")
    times[masked] = numpy.datetime64("NaT")
    return pandas.DatetimeIndex(times).tz_localize("UTC").array


def decode_column(arr: wtpb.Array, scalar_type: int | None, level: bool = False) -> Any:
    """decode_array's elements for a pandas Series, column or index level. An empty
    column or series keeps its type, the declared one or else its array's field's;
    an index level takes its dtype in decode_dimension."""
    read_type = array_scalar_type(arr, scalar_type)
    if read_type in NANOSECOND_TIMES and len(arr.timestamps.items):
        return decode_times(arr)
    values = decode_array(arr, scalar_type)
    if len(values) == 0 and not level:
        dtype = EMPTY_DTYPES.get(read_type)
        if dtype is not None:
            return pandas.array([], dtype=dtype)
        if read_type == tspb.ScalarType.STRING:
            # The dtype pandas gives text, str in pandas 3 and object in 2, so that .str
            # works; a frame makes an empty list float64
            return pandas.Series([""]).array[:0]
    if len(arr.masked) > 0:
        dtype = NULLABLE_DTYPES.get(read_type)
        if dtype is not None:
            return pandas.array(values, dtype=dtype)
    return values
