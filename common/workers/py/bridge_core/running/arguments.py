"""The arguments that call a brick with its inputs, by name, for its own parameters and for its
*args and **kwargs."""

from __future__ import annotations

import inspect
from collections.abc import Callable, Mapping, Sequence
from typing import Any


def call_arguments(
    fn: Callable[..., Any], inputs: Mapping[str, Any]
) -> tuple[Sequence[Any], Mapping[str, Any], dict[str, Any]]:
    """The arguments that call fn with inputs, by name: (args, kwargs, spread), for fn(*args, **kwargs, **spread).
    Each input is a keyword, but those of *args and **kwargs parameters, which describe as a list and a map:
    the list's values go by position, after the inputs of the parameters before it, or their defaults, and the
    map's items are keywords of their own. Where a parameter before *args has neither, its values are left out,
    so that the call says which input is missing."""
    try:
        parameters = list(inspect.signature(fn).parameters.values())
    except (TypeError, ValueError):
        return (), inputs, {}
    kwargs = dict(inputs)
    args, spread = [], {}
    for at, parameter in enumerate(parameters):
        if parameter.kind is inspect.Parameter.VAR_POSITIONAL and parameter.name in kwargs:
            values = kwargs.pop(parameter.name)
            before = []
            for earlier in parameters[:at]:
                if earlier.name in kwargs:
                    before.append(kwargs[earlier.name])
                elif earlier.default is not inspect.Parameter.empty:
                    before.append(earlier.default)
                else:
                    break
            else:
                for earlier in parameters[:at]:
                    kwargs.pop(earlier.name, None)
                args = [*before, *(values or ())]
        elif parameter.kind is inspect.Parameter.VAR_KEYWORD and parameter.name in kwargs:
            spread = dict(kwargs.pop(parameter.name) or {})
    return args, kwargs, spread
