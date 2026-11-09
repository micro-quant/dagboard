"""Whether a value's type fits the type declared, and a type in a brick author's words, for the
error when it doesn't."""

from __future__ import annotations

import logging
from collections.abc import Sequence
from typing import Any

import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

from bridge_core.encoding.scalar_types import tsobj_scalar_type

# The encoder logs under one name, whichever of its modules logs
log = logging.getLogger("bridge_core.encoder")

# The groups of scalar types that convert to each other
COMPATIBLE_SCALARS = {
    tspb.ScalarType.FLOAT: 1,
    tspb.ScalarType.INT: 1,
    tspb.ScalarType.STRING: 2,
    tspb.ScalarType.URL: 2,
    tspb.ScalarType.BOOL: 3,
    tspb.ScalarType.TIMESTAMP: 4,
    tspb.ScalarType.DATETIME: 4,
    tspb.ScalarType.DATETIME64: 4,
    tspb.ScalarType.DATE: 4,
    tspb.ScalarType.EPOCH: 4,
    tspb.ScalarType.ISO8601: 4,
    tspb.ScalarType.BYTES: 5,
}

TS_INDEX_TYPES = [
    tspb.ScalarType.TIMESTAMP,
    tspb.ScalarType.STRING,
    tspb.ScalarType.STRING,
]

# The kinds of value that hold more than one value
_COLLECTIONS = ("series", "dataframe", "multimap")


def value_data_type(
    v: wtpb.Value | None, series_container: int | None = None
) -> tspb.DataType | None:
    """The data type a wire value holds, by the fields its values are in."""
    if v is None:
        return None
    field = v.WhichOneof("union")
    if field in ("scalar", "multimap"):
        return tspb.DataType(scalar=tsobj_scalar_type(v))
    elif field == "series":
        return tspb.DataType(
            series=tspb.SeriesType(
                values=tsobj_scalar_type(v.series.values),
                index=[
                    tsobj_scalar_type(dim.values) for dim in v.series.index.dimensions
                ],
                container=series_container,
            )
        )
    elif field == "dataframe":
        return tspb.DataType(
            dataframe=tspb.DataFrameType(
                arrays=[tsobj_scalar_type(arr) for arr in v.dataframe.arrays],
                rows_index=[
                    tsobj_scalar_type(dim.values)
                    for dim in v.dataframe.rows_index.dimensions
                ],
                cols_index=[
                    tsobj_scalar_type(dim.values)
                    for dim in v.dataframe.cols_index.dimensions
                ],
            )
        )
    elif field == "error":
        return tspb.DataType(error=tspb.ErrorType())


def compatible_value_data_type(v: wtpb.Value | None, dt: tspb.DataType | None) -> bool:
    """Whether a wire value's own data type fits dt, the one declared."""
    if v is not None and dt is None:
        # Ignorance is a bliss
        return True
    return compatible_data_types(value_data_type(v), dt)


def compatible_scalar_types(
    st1: int | None, st2: int | None, optimistic: bool = True
) -> bool:
    """Whether two scalar types convert to each other, or optimistic when either is unknown."""
    if st1 == tspb.ScalarType.UNKNOWN or st2 == tspb.ScalarType.UNKNOWN:
        return optimistic
    if st1 == st2:
        return True
    x1 = COMPATIBLE_SCALARS.get(st1)
    x2 = COMPATIBLE_SCALARS.get(st2)
    if x1 is None or x2 is None:
        return optimistic
    return x1 == x2


def compatible_data_types(
    dt1: tspb.DataType | None, dt2: tspb.DataType | None, optimistic: bool = True
) -> bool:
    """
    Check if dt1 is compatible with dt2
    """
    if dt1 is None or dt2 is None:
        return optimistic
    if dt1 == dt2:
        return True
    field = dt1.WhichOneof("union")
    if field == "scalar":
        return compatible_scalar_types(dt1.scalar, dt2.scalar, optimistic=optimistic)
    elif field == "multimap":
        return compatible_scalar_types(
            dt1.multimap.values, dt2.multimap.values, optimistic=optimistic
        )
    elif field == "series":
        return compatible_series(dt1.series, dt2.series, optimistic=optimistic)
    elif field == "dataframe":
        return compatible_dataframes(
            dt1.dataframe, dt2.dataframe, optimistic=optimistic
        )
    elif field == "error":
        return isinstance(dt2.error, tspb.ErrorType)
    elif field == "none":
        return True
    return False


def compatible_series(
    s1: tspb.SeriesType | None, s2: tspb.SeriesType | None, optimistic: bool = True
) -> bool:
    """Whether two series types' values, containers and indexes fit each other."""
    if s1 is None or s2 is None or s1.ByteSize() == 0 or s2.ByteSize() == 0:
        return optimistic
    if s1 == s2:
        return True
    if not compatible_scalar_types(s1.values, s2.values, optimistic=optimistic):
        return False
    if not optimistic and (s1.container is None or s2.container is None):
        return False
    if s1.container != s2.container:
        return optimistic
    elif s1.container in (
        tspb.SeriesContainerType.SERIES,
        tspb.SeriesContainerType.TIMESERIES,
    ):
        if s1.index is None or s2.index is None:
            return optimistic
        if s1.container == tspb.SeriesContainerType.TIMESERIES:
            if not is_timeseries(s1.index):
                log.warning("Not a timeseries")
                return False
        return all(
            [
                compatible_scalar_types(s, t, optimistic=optimistic)
                for s, t in zip(s1.index, s2.index)
            ]
        )
    elif s1.container in (
        tspb.SeriesContainerType.LIST,
        tspb.SeriesContainerType.NDARRAY,
    ):
        return True
    return False


def is_timeseries(index_types: Sequence[int] | None, optimistic: bool = True) -> bool:
    """Whether a series' index types are a time series': a time, and two texts."""
    if not index_types:
        return optimistic
    if len(index_types) != 3:
        return False
    return all(
        [
            compatible_scalar_types(s, t, optimistic=optimistic)
            for s, t in zip(index_types, TS_INDEX_TYPES)
        ]
    )


def compatible_dataframes(
    df1: tspb.DataFrameType | None, df2: tspb.DataFrameType | None, optimistic: bool = True
) -> bool:
    """Whether two dataframe types have as many columns, each of a type that fits the other's."""
    if df1 is None or df2 is None or df1.ByteSize() == 0 or df2.ByteSize() == 0:
        return optimistic
    if df1 == df2:
        return True
    if len(df1.arrays) != len(df2.arrays):
        return False
    for st1, st2 in zip(df1.arrays, df2.arrays):
        if not compatible_scalar_types(st1, st2, optimistic=optimistic):
            return False
    return True


def compatible_kinds(dt: tspb.DataType | None, expected_dt: tspb.DataType) -> bool:
    """Whether a value of type dt can go where expected_dt is declared, as far as its kind goes:
    one value where a collection is declared can't, nor can a collection where one value is.
    compatible_data_types compares only the types of the value's own kind, so a str where a
    DataFrame is declared would pass it. A Series, DataFrame and dict stay open to each other,
    and None goes anywhere."""
    if dt is None:
        return True
    kind, expected = dt.WhichOneof("union"), expected_dt.WhichOneof("union")
    if kind == "scalar":
        return expected not in _COLLECTIONS
    if kind in _COLLECTIONS:
        return expected != "scalar"
    return True


def declared_values_type(expected_dt: tspb.DataType | None, field: str) -> int | None:
    """The scalar type a declared series or multimap holds, or None"""
    if expected_dt is None or expected_dt.WhichOneof("union") != field:
        return None
    return getattr(expected_dt, field).values or None


# A type in a brick author's words


# What type_words takes when it has no value to name
_NO_OBJECT = object()


# How a brick's author writes each scalar type
_SCALAR_WORDS = {
    tspb.ScalarType.FLOAT: "float",
    tspb.ScalarType.INT: "int",
    tspb.ScalarType.STRING: "str",
    tspb.ScalarType.URL: "str",
    tspb.ScalarType.MARKDOWN: "str",
    tspb.ScalarType.HTML: "str",
    tspb.ScalarType.BOOL: "bool",
    tspb.ScalarType.TIMESTAMP: "datetime",
    tspb.ScalarType.DATETIME: "datetime",
    tspb.ScalarType.DATETIME64: "datetime",
    tspb.ScalarType.EPOCH: "datetime",
    tspb.ScalarType.ISO8601: "datetime",
    tspb.ScalarType.DATE: "date",
    tspb.ScalarType.BYTES: "bytes",
}


def type_words(dt: tspb.DataType | None, obj: Any = _NO_OBJECT) -> str:
    """A type in a brick author's words, with its article, such as "an int", "a list of float"
    or "a DataFrame". With obj, the value's own type names it where dt says too little."""
    words = None
    kind = dt.WhichOneof("union") if dt is not None else None
    if kind == "scalar":
        words = _SCALAR_WORDS.get(dt.scalar)
    elif kind == "series":
        container = "list" if dt.series.container == tspb.SeriesContainerType.LIST else (
            "ndarray" if dt.series.container == tspb.SeriesContainerType.NDARRAY else "Series"
        )
        values = _SCALAR_WORDS.get(dt.series.values)
        words = f"{container} of {values}" if values else container
    elif kind == "multimap":
        values = _SCALAR_WORDS.get(dt.multimap.values)
        words = f"dict of {values}" if values else "dict"
    elif kind == "dataframe":
        words = "DataFrame"
    elif kind == "none":
        words = "None"
    if words is None:
        words = type(obj).__name__ if obj is not _NO_OBJECT else "value of no known type"
    if words == "None":
        return words
    return ("an " if words[0] in "aeiouAEIOU" else "a ") + words
