"""A pandas index, of a series or of a dataframe's rows or columns, as the wire's MultiIndex: one
dimension for each of its levels, with the level's labels, or only its size for a range from 0,
as an ndarray's shape is sent."""

from __future__ import annotations

from collections.abc import Sequence

import pandas
import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

from bridge_core.encoding.arrays import EMPTY_DTYPES, array_scalar_type, decode_column, encode_array
from bridge_core.encoding.scalar_types import (
    SCALAR_TYPE_STRING,
    get_series_value_type,
    infer_array_type,
    is_nan,
    is_null,
    tsobj_scalar_type,
)


def encode_index(index: pandas.Index | None) -> tuple[wtpb.MultiIndex, list[int | None]] | None:
    """Encodes a pandas index as a MultiIndex, one dimension per level, with each level's type."""
    if index is None:
        return None
    dim_types = []
    pbindex = wtpb.MultiIndex()
    for i in range(index.nlevels):
        # A MultiIndex's levels are a product, as align_series_index makes them, so each
        # is sent once; a single level keeps every label, repeats included
        level = index.unique(i) if index.nlevels > 1 else index
        dim, st = encode_dimension(level)
        dim_types.append(st)
        pbindex.dimensions.append(dim)
    return pbindex, dim_types


def encode_dimension(index: pandas.Index | int) -> tuple[wtpb.Dimension, int | None]:
    """Encodes one index level, or a size, as a Dimension, with its labels' scalar type.

    A range from 0, and a size, go as the size alone.
    """
    if isinstance(index, int):
        st = tspb.ScalarType.INT
        return wtpb.Dimension(size=index), st
    elif isinstance(index, pandas.RangeIndex) and index.start == 0 and index.step == 1:
        dim, st = encode_dimension(index.stop)
        return dim, st
    else:
        if isinstance(index, pandas.PeriodIndex):
            # Periods, as to_period('M') gives, go as their start times, so that a monthly
            # series is still a time series
            index = index.to_timestamp()
        st = infer_array_type(index.values)
        if st is None:
            st = get_series_value_type(index, True)
        if st is None:
            # Labels of a type the wire has none for, such as pd.cut's intervals or
            # durations, go as their text, which is what a chart or a table shows. So do
            # no labels, or only missing ones, when their dtype gives no type
            index = pandas.Index(
                [None if is_null(x) or is_nan(x) else str(x) for x in index],
                dtype=object,
                name=index.name,
            )
            st = tspb.ScalarType.STRING
        dim = wtpb.Dimension(
            name=index.name,
            values=encode_array(index.values, st),
            size=index.size,
        )
        return dim, st


def decode_index(
    index: wtpb.MultiIndex | None, idxtypes: Sequence[int | None] | None
) -> pandas.Index | None:
    """Decodes a MultiIndex as a pandas index, a MultiIndex for more than one dimension."""
    if index is None or index.ByteSize() == 0 or len(index.dimensions) == 0:
        return None
    if (
        len(index.dimensions) == 1
        and index.dimensions[0].size == 0
        and index.dimensions[0].values.ByteSize() == 0
    ):
        # an empty index with no type; an empty one of times stays a DatetimeIndex
        return None
    if idxtypes is None or len(idxtypes) == 0:
        idxtypes = [None] * len(index.dimensions)
    if len(index.dimensions) == 1:
        st = idxtypes[0]
        return decode_dimension(index.dimensions[0], st)
    levels = []
    if len(idxtypes) == 0:
        idxtypes = [None] * len(index.dimensions)
    for dim, st in zip(index.dimensions, idxtypes):
        level = decode_dimension(dim, st)
        levels.append(level)
    return pandas.MultiIndex.from_product(levels)


def decode_dimension(dim: wtpb.Dimension, st: int | None) -> pandas.Index | None:
    """Decodes a Dimension as a pandas index of its labels, or a RangeIndex of its size."""
    # TODO pb initialize null name to ''
    name = None
    if dim.name != "":
        name = dim.name
    if dim.values is None or dim.values.ByteSize() == 0:
        if dim.size is not None:
            return pandas.RangeIndex(dim.size, name=name)
        else:
            return None
    values = decode_column(dim.values, st, level=True)
    if is_datetime_level(st, dim.values):
        if len(values) == 0:
            # In nanoseconds, as a level of times is, not the seconds pandas 3 gives no times,
            # so that it joins one, as with merge_asof
            values = pandas.array([], dtype=EMPTY_DTYPES[tspb.ScalarType.TIMESTAMP])
        # A DatetimeIndex, so bricks get its datetime methods; the wire's times are UTC
        idx = pandas.DatetimeIndex(values, tz="UTC", name=name)
    elif isinstance(values, pandas.api.extensions.ExtensionArray):
        idx = pandas.Index(values, name=name)
    else:
        # The dtype of the type the labels were read as: the wire's own for an input declared a
        # plain Series or DataFrame, which declares none, so that int labels stay numbers
        dtype = SCALAR_TYPE_STRING.get(array_scalar_type(dim.values, st), "object")
        idx = pandas.Index(values, dtype=dtype, name=name)
    if dim.size is not None and dim.size != idx.size:
        raise Exception("Inconsistent Series size")
    return idx


def is_datetime_level(st: int | None, values: wtpb.Array) -> bool:
    """Whether an index level of type st, with these wire values, holds date-times"""
    if not st:
        st = tsobj_scalar_type(values)
    return st in (
        tspb.ScalarType.TIMESTAMP,
        tspb.ScalarType.DATETIME,
        tspb.ScalarType.DATETIME64,
    )
