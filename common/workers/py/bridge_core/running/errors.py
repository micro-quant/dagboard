"""What a call gives back when its brick raises: the stack trace, as Python's traceback shows it
but for the runner's own frame and with a temporary brick's frames named after it, the line of the
brick's code it was raised on, and the message shown to whoever computed the brick."""

from __future__ import annotations

import traceback
from collections.abc import Iterable, Sequence
from typing import TYPE_CHECKING

from bridge_core.running.brick_code import brick_code_objects, brick_path
from bridge_core.running.text import mask_secrets, printable

if TYPE_CHECKING:
    import types

    import runtime_pb2

# the exception text in an error message is cut to this length; the full text stays in the stacktrace
MAX_ERROR_TEXT_LENGTH = 300


def format_stacktrace(e: Exception, fn_name: str, code: str | None) -> tuple[list[str], int]:
    """
    Formats the stack trace of what fn raised, without the runner's own frame, and the line of the brick's code it
    was raised on.

    A temporary brick's code is compiled as "<string>", so traceback finds no file for its frames, and shows neither
    the brick nor the line. Its frames are named after the brick, as /<fn_name with / for .>.py, with the line from
    code. Code that exec, eval or dataclasses compiled while the brick ran is named "<string>" too, but its line
    numbers count in another text: its frames stay as Python shows them. A brick's own frame is told apart
    by its code object, one of those compiled from code.

    As Python's own traceback does, it shows first the exceptions that e was raised from or while handling, each
    followed by the sentence that links it to the next, each exception's notes after its line, and a frame repeated
    in a row RECURSIVE_CUTOFF times, as in a RecursionError, with the further repeats counted rather than shown.
    """
    brick_codes = brick_code_objects(code) if code is not None else frozenset()
    lines = code.split("\n") if code is not None else []
    formatted_stacktrace = []
    for exception, link in reversed(exception_chain(e)):
        # the raised exception's first frame is the runner's own call of fn, which isn't shown
        skip = 1 if exception is e else 0
        formatted_stacktrace.extend(exception_lines(exception, skip, fn_name, brick_codes, lines))
        if link is not None:
            formatted_stacktrace.extend(["", link, ""])
    tb = traceback.extract_tb(e.__traceback__)
    # the call itself raised, as for a missing or unexpected input, so no line of the brick's code ran
    error_on_line = (tb[1].lineno or 0) if len(tb) > 1 else 0
    return formatted_stacktrace, error_on_line


# Python's sentences after an exception that another was raised from, or while handling
CAUSE = "The above exception was the direct cause of the following exception:"
CONTEXT = "During handling of the above exception, another exception occurred:"
# As in traceback: past this many repeats in a row, a frame is counted rather than shown
RECURSIVE_CUTOFF = 3


def exception_chain(e: BaseException) -> list[tuple[BaseException, str | None]]:
    """e, then the exception it was raised from or while handling, and so on, newest first, each with the sentence
    that follows it in the stack trace: none for e, and for an earlier one how it led to the one before it in the
    list. An exception met again ends the chain, as in traceback."""
    chain = []
    seen = set()
    current, link = e, None
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        chain.append((current, link))
        if current.__cause__ is not None:
            current, link = current.__cause__, CAUSE
        elif current.__context__ is not None and not current.__suppress_context__:
            current, link = current.__context__, CONTEXT
        else:
            current = None
    return chain


def exception_lines(
    exception: BaseException,
    skip: int,
    fn_name: str,
    brick_codes: frozenset[types.CodeType],
    lines: Sequence[str],
) -> list[str]:
    """One exception's part of the stack trace: its frames from the skip-th on, then its line and notes."""
    formatted = ["Traceback (most recent call last):"]
    tb = traceback.extract_tb(exception.__traceback__)
    frame_codes = [frame.f_code for frame, _ in traceback.walk_tb(exception.__traceback__)]
    last, count = None, 0
    for frame, frame_code in list(zip(tb, frame_codes))[skip:]:
        place = (frame.filename, frame.lineno, frame.name)
        if place != last:
            formatted.extend(repeated_line(count))
            last, count = place, 0
        count += 1
        if count > RECURSIVE_CUTOFF:
            continue
        is_brick = frame.filename == "<string>" and frame_code in brick_codes
        filename = brick_path(fn_name) if is_brick else frame.filename
        formatted.append(f'  File "{filename}", Line {frame.lineno}, in {frame.name}')
        if frame.line:
            formatted.append(f"    {frame.line}")
        if is_brick and frame.lineno and 0 < frame.lineno <= len(lines):
            formatted.append(f"    {lines[frame.lineno - 1].lstrip()}")
    formatted.extend(repeated_line(count))
    text = exception_text(exception)
    formatted.append(f"{exception.__class__.__name__}: {text}" if text else exception.__class__.__name__)
    notes = getattr(exception, "__notes__", None)
    if isinstance(notes, (list, tuple)):
        formatted.extend(note if isinstance(note, str) else exception_text(note) for note in notes)
    return formatted


def repeated_line(count: int) -> list[str]:
    """The line that counts a frame's repeats past RECURSIVE_CUTOFF, if any, in traceback's words."""
    more = count - RECURSIVE_CUTOFF
    return [f"  [Previous line repeated {more} more time{'s' if more > 1 else ''}]"] if more > 0 else []


def exception_text(value: object) -> str:
    """str(value), or what traceback shows when that fails."""
    try:
        return str(value)
    except Exception:
        return "<exception str() failed>"


def format_error_message(
    e: Exception, error_on_line: int, fn_name: str, env_vars: Iterable[runtime_pb2.EnvironmentVariable]
) -> str:
    """
    The message shown to whoever computed the function, for example in a dagboard: the exception's own text,
    then where it was raised.

    The values of secure environment variables are masked, because the exception text can contain them (an API
    key in a request URL, for example). Masking comes before truncating, so that no part of a secret is left.
    """
    text = printable(str(e))
    text = f"{e.__class__.__name__}: {text}" if text else e.__class__.__name__
    text = mask_secrets(text, env_vars)
    if len(text) > MAX_ERROR_TEXT_LENGTH:
        text = text[: MAX_ERROR_TEXT_LENGTH - 3] + "..."
    return f"{text} (line {error_on_line} in {fn_name})"
