"""A pandas DataFrame, as the wire's DataFrame: an index for its rows and one for its columns,
and an Array for each column, of its own scalar type."""

from __future__ import annotations

from collections.abc import Hashable, Sequence
from typing import Any

import numpy
import pandas
import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

from bridge_core.encoding.arrays import decode_column, encode_array
from bridge_core.encoding.errors import UNDECODED_TEXT, CannotConvertObject
from bridge_core.encoding.index import decode_index, encode_index
from bridge_core.encoding.scalar_types import STRING_SCALAR_TYPE, infer_array_type, is_nan, is_null
from bridge_core.encoding.series import NULLABLE_KINDS, timedelta_hint


def align_dataframe_columns(df: pandas.DataFrame) -> pandas.DataFrame:
    """A frame whose columns have several levels, with its columns in the order of the
    product of each level's distinct values, as the wire reads them, such as
    groupby().agg({'a': ['sum', 'mean'], 'b': ['mean', 'sum']}) needs. A
    combination the frame lacks is a column of NaN."""
    columns = df.columns
    if columns.nlevels < 2:
        return df
    if columns.has_duplicates:
        raise CannotConvertObject(
            f"Cannot send a table whose columns repeat a combination of their levels {list(columns.names)}"
        )
    levels = [columns.unique(i) for i in range(columns.nlevels)]
    product = pandas.MultiIndex.from_product(levels, names=columns.names)
    if columns.equals(product):
        return df
    return df.reindex(columns=product)


def align_dataframe_rows(df: pandas.DataFrame) -> pandas.DataFrame:
    """A frame whose row index has several levels, with its rows in the order of the product
    of each level's distinct values, as the wire reads them. A combination the
    frame lacks is a row of missing values, as align_series_index fills a series: its int
    and bool columns become nullable so that those values are missing, not NaN."""
    index = df.index
    if index.nlevels < 2:
        return df
    if index.has_duplicates:
        raise CannotConvertObject(
            f"Cannot send a table whose rows repeat a combination of its index {list(index.names)}"
        )
    levels = [index.unique(i) for i in range(index.nlevels)]
    product = pandas.MultiIndex.from_product(levels, names=index.names)
    if index.equals(product):
        return df
    if len(index) < len(product):
        df = df.copy()
        for i in range(df.shape[1]):
            dtype = df.dtypes.iloc[i]
            nullable = NULLABLE_KINDS.get(dtype.kind) if isinstance(dtype, numpy.dtype) else None
            if nullable is not None:
                df.isetitem(i, df.iloc[:, i].astype(nullable))
    return df.reindex(product)


def encode_dataframe(df: pandas.DataFrame) -> tuple[wtpb.Value, tspb.DataType]:
    """Encodes a pandas DataFrame as a DataFrame: its rows' and columns' indexes and its columns."""
    df = align_dataframe_columns(align_dataframe_rows(df))
    rows_index, dtrows = encode_index(df.index)
    cols_index, dtcols = encode_index(df.columns)
    arrays = []
    dtarrays = []
    for i in range(df.shape[1]):
        # By position, since df[c] is a frame when the column name repeats
        column = df.iloc[:, i]
        values = list(column.values)
        st = dataframe_column_type(df.columns[i], column, values)
        try:
            arr = encode_array(column if column.dtype.kind == "M" else values, st)
        except UnicodeEncodeError as e:
            raise CannotConvertObject(f"Cannot send column {df.columns[i]!r}: {UNDECODED_TEXT}") from e
        dtarrays.append(st)
        arrays.append(arr)
    dt = tspb.DataType(
        dataframe=tspb.DataFrameType(
            rows_index=dtrows,
            cols_index=dtcols,
            arrays=dtarrays,
        )
    )
    v = wtpb.Value(
        dataframe=wtpb.DataFrame(
            rows_index=rows_index,
            cols_index=cols_index,
            arrays=arrays,
        )
    )
    return v, dt


def dataframe_column_type(name: Hashable, column: pandas.Series, values: Sequence[Any]) -> int:
    """A column's scalar type, by its values, else by its dtype, as a series is typed.
    An empty column, or one of only missing values, is a string column."""
    st = infer_array_type(values)
    if st is None:
        st = STRING_SCALAR_TYPE.get(str(column.dtype))
    if st is None and isinstance(column.dtype, pandas.DatetimeTZDtype):
        # an empty one, as a column holding times is typed
        st = tspb.ScalarType.DATETIME64
    if st is None and all(is_null(v) or is_nan(v) for v in values):
        st = tspb.ScalarType.STRING
    if st is None:
        raise CannotConvertObject(
            f"Cannot send column {name!r} of dtype {column.dtype}: "
            "its values are of a type a dataframe cannot hold, or of mixed types"
            + timedelta_hint(column.dtype, values)
        )
    return st


def decode_dataframe(
    pbdf: wtpb.DataFrame | None, dt: tspb.DataFrameType
) -> pandas.DataFrame | None:
    """Decodes a DataFrame as a pandas DataFrame, with its rows' and columns' indexes."""
    if pbdf is None or pbdf.ByteSize() == 0:
        return None
    rows_index = None
    cols_index = None
    if pbdf.rows_index is not None and pbdf.rows_index.ByteSize() > 0:
        rows_index = decode_index(pbdf.rows_index, dt.rows_index)
    if pbdf.cols_index is not None and pbdf.cols_index.ByteSize() > 0:
        cols_index = decode_index(pbdf.cols_index, dt.cols_index)
    if pbdf.arrays is not None:
        if cols_index is None:
            cols_index = pandas.RangeIndex(len(pbdf.arrays))
        elif len(cols_index) != len(pbdf.arrays):
            raise Exception("Inconsistent number columns and arrays")
        if dt.arrays is not None and len(dt.arrays) != 0:
            if len(dt.arrays) != len(cols_index.values):
                raise Exception("Inconsistent expected number of columns")
            dtarrays = dt.arrays
        else:
            dtarrays = [None] * len(cols_index)
        # The labels themselves, not .values, whose times have lost their zone
        names = list(cols_index)
        if cols_index.is_unique:
            keys = names
        else:
            # By position, since a dict keeps one column per name
            keys = range(len(names))
        vdict = {
            k: decode_column(v, st) for v, k, st in zip(pbdf.arrays, keys, dtarrays)
        }
        df = pandas.DataFrame.from_dict(vdict)
        if not cols_index.is_unique:
            df.columns = pandas.Index(names)
        # The columns' names, as pivot(columns="ticker") gives them, which a dict's keys lack,
        # so that the next brick can stack or select by them. No columns have one level.
        if df.columns.nlevels == cols_index.nlevels:
            df.columns = df.columns.set_names(cols_index.names)
        if rows_index is not None:
            df.index = rows_index
    else:
        df = pandas.DataFrame(index=rows_index, columns=cols_index)
    return df
