"""The data type of a brick's type hint: a scalar, a series, a dataframe, a map or an error,
from a type, a generic alias or a hint written as text."""

import ast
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

# The scalar types of one of a hint's type arguments: one type, a list of them for a tuple or list of
# types, or None without the argument. An unknown type is None in the list.
ScalarTypes = int | list[int | None] | None


def annotation_to_data_type(annotation: Any) -> tspb.DataType | None:
    """The data type of a type hint, or None without one. Raises UnknownAnnotation for a hint the wire has no type
    for."""
    if annotation is None or annotation is _empty:
        return None
    hint = annotation
    annotation, args = split_annotation(annotation)
    scalar_type = SCALAR_TYPES.get(annotation)
    if scalar_type is not None:
        return tspb.DataType(scalar=scalar_type)
    container_class, container = CONTAINER_TYPES.get(annotation, (None, None))
    if container_class is None:
        raise UnknownAnnotation(annotation)
    values, rows, cols = args_to_typelists(args)
    # A series of several value types is a dataframe, with a column of each
    if container_class is tspb.SeriesType and isinstance(values, list):
        container_class = tspb.DataFrameType
    if container_class is tspb.SeriesType:
        return series_data_type(container, values, rows)
    if container_class is tspb.DataFrameType:
        return dataframe_data_type(values, rows, cols)
    if container_class is tspb.MultiMapType:
        return multimap_data_type(container, values, rows, cols, hint)
    raise UnknownAnnotation(annotation)


def split_annotation(annotation: Any) -> tuple[Any, Sequence[Any] | None]:
    """A type hint's type and its type arguments, or None without them. A hint written as text, such as
    "list[int]", gives the texts of both, and a tuple or list of types, such as (int, str), stands for a list of
    them."""
    if isinstance(annotation, str):
        return parse_str_annotation(annotation)
    if isinstance(annotation, (typing.GenericAlias, typing._GenericAlias)):
        return typing.get_origin(annotation), typing.get_args(annotation)
    if isinstance(annotation, (tuple, list)):
        return list, annotation
    return annotation, None


def series_data_type(container: int | None, values: ScalarTypes, index: ScalarTypes) -> tspb.DataType:
    """A series' data type, from its container and its type arguments' scalar types: its values', and its index
    dimensions'. With index types, a container that isn't a series or a time series becomes one: a time series when
    they're a time series' three. A time series without index types gets those three."""
    if index is not None:
        if not isinstance(index, list):
            raise Exception(
                "Expected list or tuple of types for each index dimension"
            )
        if container not in (
            tspb.SeriesContainerType.SERIES,
            tspb.SeriesContainerType.TIMESERIES,
        ):
            if is_timeseries(index):
                container = tspb.SeriesContainerType.TIMESERIES
            else:
                container = tspb.SeriesContainerType.SERIES
        elif container == tspb.SeriesContainerType.TIMESERIES:
            if not is_timeseries(index):
                raise Exception("Unexpected timeseries dimensions")
    elif container == tspb.SeriesContainerType.TIMESERIES:
        index = [
            tspb.ScalarType.TIMESTAMP,
            tspb.ScalarType.STRING,
            tspb.ScalarType.STRING,
        ]
    return tspb.DataType(
        series=tspb.SeriesType(
            container=container,
            values=values,
            index=index,
        )
    )


def dataframe_data_type(columns: ScalarTypes, rows: ScalarTypes, cols: ScalarTypes) -> tspb.DataType:
    """A dataframe's data type, from its type arguments' scalar types: a list for each, of its columns' values, its
    rows index's dimensions and its columns index's dimensions."""
    if columns is not None and not isinstance(columns, list):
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
    return tspb.DataType(
        dataframe=tspb.DataFrameType(
            arrays=columns,
            rows_index=rows,
            cols_index=cols,
        )
    )


def multimap_data_type(
    container: int | None,
    first: ScalarTypes,
    second: ScalarTypes,
    third: ScalarTypes,
    hint: Any = None,
) -> tspb.DataType:
    """A map's data type, from its container and its type arguments' scalar types. With two, as in dict[str, float],
    the first is the keys', which must be text, and the second the values': a list of them, as in
    dict[str, list[float]], makes it a multimap, of several values for each key, of the list's first type. With one,
    it's the values'. The hint, as written, is shown in the error for keys that aren't text."""
    values = first
    if first is not None and second is not None and third is None:
        values = second
        if isinstance(second, list):
            container = tspb.MultiMapContainerType.MULTIMAP
            values = second[0]
        if first != tspb.ScalarType.STRING:
            raise Exception(non_text_keys_message(hint))
    elif first is not None and second is None and third is None:
        if isinstance(first, list):
            raise Exception(
                "Expected tuple or list with one or two types for multimap"
            )
    return tspb.DataType(
        multimap=tspb.MultiMapType(
            container=container,
            values=values,
        )
    )


def non_text_keys_message(hint: Any) -> str:
    """The error for a dict hint whose keys aren't text: the keys travel as names, so they must be. It shows the
    hint as written, and, when its value type is known, the same hint with text keys."""
    message = "A dict's keys must be text, since they travel as names"
    if hint is None:
        return message
    shown = hint_text(hint)
    _, args = split_annotation(hint)
    if args is not None and len(args) == 2:
        return f"{message}: write dict[str, {hint_text(args[1])}] in place of {shown}"
    return f"{message}, so {shown} can't be used: write dict[str, ...]"


def hint_text(hint: Any) -> str:
    """A type hint as it's written: a text as it is, a plain class by its name, and any other by its repr."""
    if isinstance(hint, str):
        return hint.strip()
    if isinstance(hint, type) and hint.__module__ == "builtins":
        return hint.__name__
    return str(hint)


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
    """A type hint written as text, such as "list[int]", split into its type's name and its arguments' text, or
    None without arguments, as "int" has none. The arguments are split only at the outer brackets' commas, so each
    keeps its own brackets: "dict[str, list[int]]" gives ("dict", ["str", "list[int]"]). Text that isn't a
    subscripted type, such as "int | None", is the name as a whole."""
    # Python's own parser reads the hint, so the brackets, commas and quotes inside an argument stay in it
    text = sannotation.strip()
    try:
        node = ast.parse(text, mode="eval").body
    except SyntaxError:
        return text, None
    if not isinstance(node, ast.Subscript):
        return text, None
    elements = node.slice.elts if isinstance(node.slice, ast.Tuple) else [node.slice]
    return ast.get_source_segment(text, node.value), [ast.get_source_segment(text, e) for e in elements]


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
