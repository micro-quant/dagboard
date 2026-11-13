"""The decoder for each kind of wire value: a Value as what a brick that declares a DataType
receives."""

from __future__ import annotations

from typing import Any

import type_system_pb2 as tspb
import wire_types_pb2 as wtpb

from bridge_core.encoding.dataframes import decode_dataframe
from bridge_core.encoding.errors import CannotConvertValue
from bridge_core.encoding.multimaps import declared_multimap_type, decode_multimap
from bridge_core.encoding.scalars import decode_scalar
from bridge_core.encoding.series import decode_series


def value_to_obj(value: wtpb.Value | None, data_type: tspb.DataType | None = None) -> Any:
    """Decodes a wire value as what a brick that declares data_type receives."""
    if value is None or value.ByteSize() == 0:
        return None
    if data_type is None:
        # An input the metadata doesn't list: decode it as the wire has it
        data_type = tspb.DataType()
    v = extract_union_value(value, recursive=False)
    if isinstance(v, wtpb.Scalar):
        return decode_scalar(extract_union_value(v, recursive=False), data_type.scalar)
    if isinstance(v, wtpb.Series):
        return decode_series(v, data_type.series)
    if isinstance(v, wtpb.DataFrame):
        return decode_dataframe(v, data_type.dataframe)
    if isinstance(v, wtpb.MultiMap):
        return decode_multimap(v, declared_multimap_type(data_type))
    if isinstance(v, wtpb.google_dot_protobuf_dot_empty__pb2.Empty):
        return None
    raise CannotConvertValue(value)


def extract_union_value(obj: Any, field: str = "union", recursive: bool = True) -> Any:
    """The value a protobuf message holds in its oneof field, down through nested oneofs when
    recursive, or obj itself when it has no such field."""
    try:
        field_name = obj.WhichOneof(field)
    except ValueError:
        return obj
    value = getattr(obj, field_name, None)
    if recursive and hasattr(value, "WhichOneof"):
        return extract_union_value(value, field=field, recursive=recursive)
    return value
