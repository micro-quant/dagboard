"""The data type of a brick's type hint: a scalar, a series, a dataframe, a map or an error,
from a type, a generic alias or a hint written as text."""

import collections
import typing
from collections.abc import Sequence
from inspect import _empty
from typing import Any

import numpy
import pandas
import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

from bridge_core.describing.errors import UnknownAnnotation
from bridge_core.encoder import SCALAR_FIELD_TYPE, STRING_SCALAR_TYPE, compatible_scalar_types


def annotation_to_data_type(annotation: Any) -> tspb.DataType | None:
    """The data type of a type hint, or None without one. Raises UnknownAnnotation for a hint the wire has no type
    for."""
    if annotation is None or annotation is _empty:
        return None
    args = None
    if isinstance(annotation, str):
        annotation, args = parse_str_annotation(annotation)
    elif isinstance(annotation, (typing.GenericAlias, typing._GenericAlias)):
        args = typing.get_args(annotation)
        annotation = typing.get_origin(annotation)
    elif isinstance(annotation, (tuple, list)):
        args = annotation
        annotation = list
    else:
        annotation = annotation
    st = SCALAR_TYPES.get(annotation)
    if st is not None:
        return tspb.DataType(scalar=st)
    container_type = CONTAINER_TYPES.get(annotation)
    cclass, csubtype = None, None
    if container_type is not None:
        cclass, csubtype = container_type
    if cclass is not None:
        values, rows, cols = args_to_typelists(args)
        if isinstance(values, list) and cclass is tspb.SeriesType:
            cclass = tspb.DataFrameType
        if cclass is tspb.SeriesType:
            if rows is not None:
                if not isinstance(rows, list):
                    raise Exception(
                        "Expected list or tuple of types for each index dimension"
                    )
                # If there are rows index types, assume it is a Series
                if csubtype not in (
                    tspb.SeriesContainerType.SERIES,
                    tspb.SeriesContainerType.TIMESERIES,
                ):
                    if is_timeseries(rows):
                        csubtype = tspb.SeriesContainerType.TIMESERIES
                    else:
                        csubtype = tspb.SeriesContainerType.SERIES
                elif csubtype == tspb.SeriesContainerType.TIMESERIES:
                    if not is_timeseries(rows):
                        raise Exception("Unexpected timeseries dimensions")
            elif csubtype == tspb.SeriesContainerType.TIMESERIES:
                rows = [
                    tspb.ScalarType.TIMESTAMP,
                    tspb.ScalarType.STRING,
                    tspb.ScalarType.STRING,
                ]
            dt = tspb.DataType(
                series=tspb.SeriesType(
                    container=csubtype,
                    values=values,
                    index=rows,
                )
            )
            return dt
        elif cclass is tspb.DataFrameType:
            if values is not None and not isinstance(values, list):
                raise Exception(
                    "Expected list or tuple of types for each column of values"
                )
            if rows is not None and not isinstance(rows, list):
                raise Exception(
                    "Expected list or tuple of types for each index dimension"
                )
            if cols is not None and not isinstance(cols, list):
                raise Exception(
                    "Expected list or tuple of types for each columns-index dimension"
                )
            dt = tspb.DataType(
                dataframe=tspb.DataFrameType(
                    arrays=values,
                    rows_index=rows,
                    cols_index=cols,
                )
            )
            return dt
        elif cclass is tspb.MultiMapType:
            if values is not None and rows is not None and cols is None:
                if isinstance(rows, list):
                    csubtype = tspb.MultiMapContainerType.MULTIMAP
                    rows = rows[0]
                if values != tspb.ScalarType.STRING:
                    raise Exception("Expected string as multimap key type")
                values = rows
            elif values is not None and rows is None and cols is None:
                if isinstance(values, list):
                    raise Exception(
                        "Expected tuple or list with one or two types for multimap"
                    )
                values = values
            dt = tspb.DataType(
                multimap=tspb.MultiMapType(
                    container=csubtype,
                    values=values,
                )
            )
            return dt
    raise UnknownAnnotation(annotation)


SCALAR_TYPES = collections.ChainMap(STRING_SCALAR_TYPE, SCALAR_FIELD_TYPE)
TYPE_TO_CONTAINER = {
    list: (tspb.SeriesType, tspb.SeriesContainerType.LIST),
    set: (tspb.SeriesType, tspb.SeriesContainerType.LIST),
    tuple: (tspb.SeriesType, tspb.SeriesContainerType.LIST),
    pandas.Series: (tspb.SeriesType, tspb.SeriesContainerType.SERIES),
    numpy.ndarray: (tspb.SeriesType, tspb.SeriesContainerType.NDARRAY),
    pandas.DataFrame: (tspb.DataFrameType, None),
    dict: (tspb.MultiMapType, None),
    collections.OrderedDict: (tspb.MultiMapType, tspb.MultiMapContainerType.ORDEREDMAP),
    typing.Dict: (tspb.MultiMapType, None),  # noqa: UP006 (a key, as an annotation may name it)
    typing.Mapping: (tspb.MultiMapType, None),
    Exception: (tspb.ErrorType, None),
    wtpb.Error: (tspb.ErrorType, None),
}
STRING_CONTAINER_TYPE = {}
for k, v in TYPE_TO_CONTAINER.items():
    sk = str(k).split(".")[-1].lower()
    STRING_CONTAINER_TYPE[k] = v
CONTAINER_TYPES = collections.ChainMap(TYPE_TO_CONTAINER, STRING_CONTAINER_TYPE)


def parse_str_annotation(sannotation: str) -> tuple[str, list[str] | None]:
    """A type hint written as text, such as "list[int]", split into its type's name and its arguments' text."""
    # TODO quick hack, use proper tokenizer
    parts = sannotation.split("[")
    annotation = parts[0]
    args = None
    if len(parts) > 0:
        args = "".join(parts[1:])[:-1].split(",")
    return annotation, args


def args_to_typelists(args: Sequence[Any] | None) -> tuple[int | list[int | None] | None, int | list[int | None] | None, int | list[int | None] | None]:
    """Convert args to list of scalar types and list of dimensions
    args can have the following form

    [ScalarType]
    [[ScalarType]]
    [[ScalarType], [ScalarType]]
    """
    ARGS_GROUP = (list, typing.List, typing.Tuple, tuple)  # noqa: UP006 (the aliases too, as annotations may name them)
    if args is None or len(args) == 0:
        return None, None, None
    tlist = []
    for i in range(3):
        if len(args) > i:
            sts = args[i]
            if isinstance(sts, (typing.GenericAlias, typing._GenericAlias)):
                sts = typing.get_args(sts)
            if isinstance(sts, ARGS_GROUP):
                tlist.append([SCALAR_TYPES.get(x) for x in sts])
            else:
                tlist.append(SCALAR_TYPES.get(sts))
        else:
            tlist.append(None)
    values, rows, cols = tlist[0], tlist[1], tlist[2]
    return values, rows, cols


def is_timeseries(tlist: Sequence[int | None] | None) -> bool | None:
    """Whether the index types tlist are a time series' three: a time, then two texts. None without index types."""
    if tlist is None:
        return None
    if len(tlist) != 3:
        return False
    if not compatible_scalar_types(tlist[0], tspb.ScalarType.TIMESTAMP):
        return False
    if not compatible_scalar_types(tlist[1], tspb.ScalarType.STRING):
        return False
    if not compatible_scalar_types(tlist[2], tspb.ScalarType.STRING):
        return False
    return True
