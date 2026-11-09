"""Describes a brick from its signature, type hints and docstring, and from its module's
input_fixtures, brick_kind, brick_cache and brick_secrets, as FunctionMetadata.

The parts of the description are in the bridge_core.describing package. Callers import every name
from here, so this module re-exports the names of those modules too."""

import inspect
import logging
import types
import typing
from collections.abc import Callable
from typing import Any

import dag_pb2 as dagpb
import faasd_pb2 as faasdpb

from bridge_core.describing.annotations import (
    CONTAINER_TYPES,
    SCALAR_TYPES,
    STRING_CONTAINER_TYPE,
    TYPE_TO_CONTAINER,
    annotation_to_data_type,
    args_to_typelists,
    is_timeseries,
    parse_str_annotation,
)
from bridge_core.describing.errors import InconsistentDataType, UnknownAnnotation
from bridge_core.describing.settings import (
    BRICK_CACHES,
    BRICK_KINDS,
    SECRET_NAME,
    brick_cache,
    brick_kind,
    brick_secrets,
)
from bridge_core.describing.specs import (
    parameter_to_spec,
    return_annotation_to_specs,
    typeddict_hints,
)
from bridge_core.encoder import obj_to_value

__all__ = [
    "BRICK_CACHES",
    "BRICK_KINDS",
    "CONTAINER_TYPES",
    "SCALAR_TYPES",
    "SECRET_NAME",
    "STRING_CONTAINER_TYPE",
    "TYPE_TO_CONTAINER",
    "InconsistentDataType",
    "UnknownAnnotation",
    "annotation_to_data_type",
    "args_to_typelists",
    "brick_cache",
    "brick_kind",
    "brick_secrets",
    "extract_fnmeta",
    "extract_metadata",
    "is_timeseries",
    "naming_parameter",
    "parameter_to_spec",
    "parse_str_annotation",
    "return_annotation_to_specs",
    "typeddict_hints",
]

log = logging.getLogger(__name__)


def extract_metadata(module: types.ModuleType | None, entry_point: str) -> faasdpb.FunctionMetadata | None:
    """Describes the brick that module defines as entry_point, or None without a module. Raises if it has none."""
    if not module:
        return None
    fn = module.__dict__.get(entry_point)
    if fn is None:
        raise Exception(
            f"Code does not contain expected entrypoint: 'def {entry_point}(...)'"
        )
    if not callable(fn):
        raise Exception(f"Entrypoint, '{entry_point}', must be a function")
    meta = extract_fnmeta(fn, module)
    return meta


def extract_fnmeta(fn: Callable[..., Any], module: types.ModuleType) -> faasdpb.FunctionMetadata:
    """Describes fn, its inputs, outputs and docstring, with its module's fixtures, kind, secrets and cache."""
    if fn.__doc__ is not None:
        doc = fn.__doc__
    else:
        doc = None
    try:
        hints = typing.get_type_hints(fn)
    except BaseException:
        hints = {}
    signature = inspect.signature(fn)
    input_specs = {}
    for _, [k, param] in enumerate(signature.parameters.items()):
        annotation = hints.get(k, param.annotation)
        try:
            input_specs[k] = parameter_to_spec(param, annotation)
        except Exception as err:
            raise naming_parameter(err, k)
    ret_annotation = hints.get("return", signature.return_annotation)
    if ret_annotation:
        output_specs = return_annotation_to_specs(ret_annotation, getattr(fn, "__globals__", None))
    else:
        output_specs = None
    input_fixtures = module.__dict__.get("input_fixtures", None)
    if input_fixtures is not None:
        for k, spec in input_specs.items():
            dt = spec.data_type
            fixture = input_fixtures.get(k)
            if fixture is not None:
                try:
                    fixture_value, dt = obj_to_value(fixture, dt, "the fixture")
                    if fixture_value is not None:
                        spec.fixture.CopyFrom(fixture_value)
                except Exception as err:
                    log.warning(
                        "Cannot encode input_fixtures[%r] of %s: %s",
                        k,
                        fn.__name__,
                        err,
                    )
    fnmeta = faasdpb.FunctionMetadata(
        doc=doc,
        inputs=[
            dagpb.NamedInputSpec(name=k, spec=spec) for k, spec in input_specs.items()
        ],
        outputs=[
            faasdpb.NamedDataType(name=k, data_type=dt)
            for k, dt in output_specs.items()
        ],
        kind=brick_kind(module),
        secrets=brick_secrets(module),
        cache=brick_cache(module),
    )
    return fnmeta


def naming_parameter(err: Exception, name: str) -> Exception:
    """err, whose text now starts with the parameter it is about, so that a brick with several says which one
    can't be described. It keeps its class, which callers may catch, such as UnknownAnnotation."""
    text = str(err)
    err.args = (f"parameter {name}: {text}" if text else f"parameter {name}",)
    return err
