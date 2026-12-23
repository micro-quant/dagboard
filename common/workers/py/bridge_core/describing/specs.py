"""A brick's inputs, from its parameters' type hints and defaults, and its outputs, from its
return type hint."""

import inspect
import typing
from inspect import _empty, _ParameterKind
from typing import Any

import dag_pb2 as dagpb
import type_system_pb2 as tspb

from bridge_core.describing.annotations import annotation_to_data_type
from bridge_core.encoder import DEFAULT_OUTPUT_KEY, obj_to_value


def parameter_to_spec(parameter: inspect.Parameter | None, annotation: Any) -> dagpb.InputSpec | None:
    """The input spec of a brick's parameter, from its type hint and its default. A keyword-only parameter is
    described as an ordinary one, as each input is passed by name. *args is a list of the hint's type, and
    **kwargs a map of it. A positional-only parameter can't be passed by name, so it is refused."""
    if parameter is None or parameter is _empty:
        return
    if parameter.kind in (_ParameterKind.POSITIONAL_OR_KEYWORD, _ParameterKind.KEYWORD_ONLY):
        pass
    elif parameter.kind == _ParameterKind.VAR_POSITIONAL:
        annotation = list[annotation]
    elif parameter.kind == _ParameterKind.VAR_KEYWORD:
        annotation = dict[str, annotation]
    else:  # POSITIONAL_ONLY, the one kind left
        raise Exception(
            "it is positional-only, so an input can't be passed to it by name: remove the / that follows it"
        )
    dt = annotation_to_data_type(annotation)
    dv = None
    if parameter.default is not _empty:
        dv, dt = obj_to_value(parameter.default, dt, "the default")
    if dt is None:
        raise Exception("Function parameters must contain type hints")
    spec = dagpb.InputSpec(
        data_type=dt,
        default_value=dv,
    )
    return spec


def return_annotation_to_specs(
    return_annotation: Any, globalns: dict[str, Any] | None = None
) -> dict[str, tspb.DataType] | None:
    """The data types of a brick's outputs, by name, from its return type hint: a TypedDict's keys, or the one
    output for any other type."""
    outputs = {}
    if return_annotation is None:
        return None
    if typing.is_typeddict(return_annotation):
        annotations = typeddict_hints(return_annotation, globalns)
        for k, v in annotations.items():
            outputs[k] = annotation_to_data_type(v)
    elif return_annotation is typing.Tuple:  # noqa: UP006 (the alias, as an annotation may name it)
        # Returns a tuple of values -> {"0": first_value, "1": second_value, "2": third_value, ...}
        # TODO
        raise NotImplementedError()
    else:
        # Single return value -> {"": value}
        dt = annotation_to_data_type(return_annotation)
        if dt is not None:
            # TODO avoid copying
            outputs[DEFAULT_OUTPUT_KEY] = dt
    return outputs


def typeddict_hints(typeddict: type, globalns: dict[str, Any] | None) -> dict[str, Any]:
    """A TypedDict's annotations, resolved: under `from __future__ import annotations` it keeps each as a
    ForwardRef. They're resolved in the TypedDict's own module, else each in globalns, the brick's, since a
    brick's module isn't in sys.modules, and kept as written where neither resolves them."""
    try:
        return typing.get_type_hints(typeddict)
    except Exception:
        pass
    hints = {}
    for name, annotation in typeddict.__annotations__.items():
        text = annotation.__forward_arg__ if isinstance(annotation, typing.ForwardRef) else annotation
        if isinstance(text, str) and globalns is not None:
            try:
                annotation = eval(text, globalns)
            except Exception:
                pass
        hints[name] = annotation
    return hints
