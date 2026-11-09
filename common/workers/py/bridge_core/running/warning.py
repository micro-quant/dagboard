"""The warnings a brick raises, shown in its call's logs on every call, and a temporary brick's
under its name."""

from __future__ import annotations

import contextlib
import sys
import warnings
from collections.abc import Callable, Iterator
from typing import TextIO

from bridge_core.running.brick_code import brick_code_objects, brick_path


@contextlib.contextmanager
def call_warnings(fn_name: str, code: str | None) -> Iterator[None]:
    """Shows the warnings the brick raises in the call's logs, on every call, as R's bricks do (with_log in
    common/workers/r/R/log.R).

    Python shows a warning once per place in the code, under the default filters, and remembers where in the module's
    __warningregistry__. A library brick's module is imported once for the process, so its warnings would show on its
    first call only. Entering catch_warnings changes the filters' version, which makes every registry start again, so
    each call shows a warning the first time it raises it, as the first call did, and the filters stay as they are.
    The warnings are written to the call's stderr, whatever showwarning the host set, such as logging's.

    A temporary brick's warning names its file as format_stacktrace does, /<fn_name with / for .>.py, with the line
    from code, rather than "<string>"."""
    with warnings.catch_warnings():
        warnings.showwarning = call_showwarning(fn_name, code)
        yield


def call_showwarning(fn_name: str, code: str | None) -> Callable[..., None]:
    """A warnings.showwarning that writes to sys.stderr, the call's log while it runs. A temporary brick's own
    warnings are shown under its name, and others as Python shows them."""
    lines = code.split("\n") if code is not None else []

    def showwarning(
        message: Warning | str,
        category: type[Warning],
        filename: str,
        lineno: int,
        file: TextIO | None = None,
        line: str | None = None,
    ) -> None:
        if code is not None and filename == "<string>" and warned_from_brick(code, lineno):
            filename = brick_path(fn_name)
            if line is None and 0 < lineno <= len(lines):
                line = lines[lineno - 1]
        try:
            (file or sys.stderr).write(warnings.formatwarning(message, category, filename, lineno, line))
        except OSError:
            # as warnings' own showwarning: the file is gone
            pass

    return showwarning


def warned_from_brick(code: str, lineno: int) -> bool:
    """Whether the "<string>" code that a warning names at lineno is the brick's own: the nearest frame at that place,
    from where the warning is shown outwards, runs a code object compiled from code. Code that exec or eval compiled is
    "<string>" too."""
    frame = sys._getframe(1)
    while frame is not None:
        if frame.f_code.co_filename == "<string>" and frame.f_lineno == lineno:
            return frame.f_code in brick_code_objects(code)
        frame = frame.f_back
    return False
