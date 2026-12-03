"""One value: a number, a text, a bool, a time or a file's bytes, and None and errors.

Times and bytes are encoded here one by one for every kind of value: the arrays, dicts and
index levels that hold them call encode_timestamp and encode_bytes too."""

from __future__ import annotations

import datetime
import math
import time
from typing import Any

import numpy
import pandas
import type_system_pb2 as tspb
import wire_types_pb2 as wtpb
from google.protobuf.message import DecodeError

from bridge_core.encoding.errors import CannotConvertObject
from bridge_core.encoding.scalar_types import infer_scalar_type, is_bytes, is_null, is_timestamp

is_dst = time.daylight and time.localtime().tm_isdst > 0
LOCAL_TZ_ADJUST = pandas.Timedelta(time.altzone if is_dst else time.timezone, "s")
ASSUME_LOCAL_TZ = True


def encode_none(obj: Any) -> tuple[wtpb.Value, tspb.DataType]:
    """Encodes a missing value, such as None or NaN, as the wire's none."""
    if not is_null(obj):
        raise Exception("None value expected")
    v = wtpb.Value(none=wtpb.google_dot_protobuf_dot_empty__pb2.Empty())
    dt = tspb.DataType(none=tspb.NoneType())
    return v, dt


def encode_scalar(obj: Any) -> tuple[wtpb.Value, tspb.DataType]:
    """Encodes one value, such as a number, a text, a time or a file's bytes, as a Scalar."""
    st = infer_scalar_type(obj)
    if st is None:
        raise CannotConvertObject(obj)
    if st == tspb.ScalarType.FLOAT:
        out = wtpb.Scalar(float=obj)
    elif st == tspb.ScalarType.STRING:
        out = wtpb.Scalar(string=obj)
    elif st == tspb.ScalarType.INT:
        out = wtpb.Scalar(int=obj)
    elif is_timestamp(st):
        out = wtpb.Scalar(timestamp=encode_timestamp(obj))
    elif st == tspb.ScalarType.BOOL:
        out = wtpb.Scalar(bool=obj)
    elif st == tspb.ScalarType.BYTES:
        out = wtpb.Scalar(bytes=encode_bytes(obj))
    else:
        raise NotImplementedError()
    v = wtpb.Value(scalar=out)
    dt = tspb.DataType(scalar=st)
    return v, dt


def decode_scalar(v: Any, scalar_type: int | None) -> Any:
    """The value that a Scalar's field holds, v, as a brick that declares scalar_type gets it"""
    if isinstance(v, wtpb.google_dot_protobuf_dot_timestamp__pb2.Timestamp):
        return decode_timestamp(v, scalar_type)
    if isinstance(v, wtpb.Any):
        return decode_bytes(v, scalar_type)
    if scalar_type == tspb.ScalarType.INT and type(v) is float and v.is_integer():
        # A whole float where an int is declared, as an API caller or a brick's float output
        # can send it, so that the brick can use it as a count or a window
        return int(v)
    if scalar_type == tspb.ScalarType.FLOAT and type(v) is int:
        # An int where a float is declared, as from an int output or input, as a list's ints
        # are read (read_scalar_type), so that the brick gets the type it declares
        return float(v)
    return v


def encode_error(obj: Any) -> tuple[wtpb.Value, tspb.DataType]:
    """Encodes an exception, or a wire Error, as the wire's error. An exception without a message, such as
    KeyError(), has its type's name as the message, and a wire Error is sent as it is."""
    dt = tspb.DataType(error=tspb.ErrorType())
    if isinstance(obj, Exception):
        # Many exceptions have no message, and an empty one would tell the user nothing of what happened
        v = wtpb.Value(error=wtpb.Error(code="INTERNAL", message=str(obj) or type(obj).__name__))
    elif isinstance(obj, wtpb.Error):
        v = wtpb.Value(error=obj)
    else:
        raise CannotConvertObject(obj)
    return v, dt


# Times


# The ticks of a datetime64 unit in a second
TICKS_PER_SECOND = {"s": 1, "ms": 10**3, "us": 10**6, "ns": 10**9}

# The whole seconds whose every nanosecond a datetime64[ns] holds: those of pandas.Timestamp.min,
# 1677-09-21, and pandas.Timestamp.max, 2262-04-11, but for the partial seconds at either end
NANOSECOND_SECONDS = (
    -(-pandas.Timestamp.min.value // 10**9),
    pandas.Timestamp.max.value // 10**9 - 1,
)


def utc_timestamp(obj: Any, assume_local_tz: bool = ASSUME_LOCAL_TZ) -> Any:
    """If object does not contain tz info, it assumes the timezone is UTC"""
    if isinstance(obj, pandas.Timestamp):
        if obj.tz is None and assume_local_tz:
            obj = obj.tz_localize("UTC")
        return obj
    elif isinstance(obj, (datetime.datetime, numpy.datetime64, str)):
        return utc_timestamp(pandas.Timestamp(obj))
    elif isinstance(obj, datetime.date):
        return pandas.Timestamp(obj, tz="utc")
    elif isinstance(obj, (int, float)):
        # An epoch in seconds
        seconds = math.floor(obj)
        return pandas.Timestamp(
            seconds * 10**9 + round((obj - seconds) * 10**9), tz="utc"
        )
    return obj


def encode_timestamp(obj: Any) -> wtpb.google_dot_protobuf_dot_timestamp__pb2.Timestamp:
    """Encodes a time, a date or an epoch in seconds as a protobuf Timestamp in UTC."""
    # From the time's integer ticks in its own unit, since a float epoch holds about 16 digits,
    # and nanoseconds hold only the years 1677 to 2262, where a time in seconds or microseconds,
    # such as one of a date, holds any year. divmod floors, so the nanos stay positive before
    # 1970, as protobuf's Timestamp needs.
    when = utc_timestamp(obj)
    per_second = TICKS_PER_SECOND[when.unit]
    seconds, ticks = divmod(int(when.asm8.view("int64")), per_second)
    ts = wtpb.google_dot_protobuf_dot_timestamp__pb2.Timestamp(
        seconds=seconds, nanos=ticks * (10**9 // per_second)
    )
    return ts


def utc_datetime(ts: wtpb.google_dot_protobuf_dot_timestamp__pb2.Timestamp) -> datetime.datetime:
    """A datetime.datetime, which holds microseconds, from a protobuf Timestamp"""
    epoch = datetime.datetime(1970, 1, 1, tzinfo=datetime.UTC)
    return epoch + datetime.timedelta(seconds=ts.seconds, microseconds=ts.nanos // 1000)


def decode_timestamp(ts: wtpb.google_dot_protobuf_dot_timestamp__pb2.Timestamp, st: int | None) -> Any:
    """Decodes a protobuf Timestamp as the kind of time st names, such as a datetime or an epoch."""
    epoch = ts.seconds
    if ts.nanos > 0:
        epoch += ts.nanos / 10e8
    if st == tspb.ScalarType.DATETIME:
        return utc_datetime(ts)
    if st == tspb.ScalarType.EPOCH:
        return epoch
    if st == tspb.ScalarType.DATE:
        return utc_datetime(ts).date()
    if st == tspb.ScalarType.ISO8601:
        # RFC 3339 in UTC, as protojson writes a Timestamp
        return ts.ToJsonString()
    # TIMESTAMP and DATETIME64 hold nanoseconds, from integers, and a time outside the years
    # nanoseconds hold, 1677 to 2262, microseconds
    if NANOSECOND_SECONDS[0] <= ts.seconds <= NANOSECOND_SECONDS[1]:
        return pandas.Timestamp(ts.seconds * 10**9 + ts.nanos, unit="ns", tz="UTC")
    return pandas.Timestamp(ts.seconds * 10**6 + ts.nanos // 1000, unit="us", tz="UTC")


# Bytes


# Bytes go as a file with its media type, which the bytes of a serialized wire_types.Any hold:
# a file's own bytes, such as a PNG's, aren't one
NOT_A_FILE_WITH_TYPE = (
    "bytes must be a file with its media type, as brickutils' "
    "bytes_to_any(mime_type, data) gives, such as bytes_to_any('image/png', data), "
    "not the file's own bytes"
)


def encode_bytes(obj: Any) -> wtpb.Any:
    """Encodes a file with its media type, the bytes of a serialized wire Any or the Any itself."""
    if isinstance(obj, bytes):
        ab = wtpb.Any()
        try:
            ab.ParseFromString(obj)
        except DecodeError as e:
            raise CannotConvertObject(NOT_A_FILE_WITH_TYPE) from e
        return ab
    if isinstance(obj, wtpb.Any):
        return obj
    if is_bytes(obj):
        raise NotImplementedError()
    raise CannotConvertObject(obj)


def decode_bytes(obj: wtpb.Any, st: int | None) -> wtpb.Any:
    """Decodes a file's bytes as the wire Any itself, which keeps its media type."""
    # Bricks get the wire_types.Any itself, with its type_ref (such as a MIME type)
    return obj
