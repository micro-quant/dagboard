"""A brick's logs: while its call runs, what its loggers log at INFO and above goes to the call's
logs, as faasd-worker's bricks do: each line as "LEVEL: message", on the call's stdout, or its
stderr from WARNING up. The bridge's own loggers stay out of it below WARNING."""

import contextlib
import logging
import sys
from collections.abc import Iterator
from typing import Any

# The level of a brick's loggers when the brick sets none, as in faasd-worker
BRICK_LEVEL = logging.INFO
# The bridge's own loggers, whose lines below WARNING stay out of a brick's logs
BRIDGE_LOGGERS = ("bridge_core", "app")


class _BrickHandler(logging.Handler):
    """The root logger's handler while a brick's call runs: it prints each line as faasd-worker
    prints a brick's, "LEVEL: message", to sys.stdout, or sys.stderr from WARNING up, which are the
    call's logs while it runs. The bridge's own lines below WARNING are left out."""

    def emit(self, record: logging.LogRecord) -> None:
        if record.levelno < logging.WARNING and _is_bridge_logger(record.name):
            return
        try:
            text = f"{record.levelname}: {record.getMessage()}"
            print(text, file=sys.stderr if record.levelno >= logging.WARNING else sys.stdout)
        except Exception:
            self.handleError(record)


def _is_bridge_logger(name: str) -> bool:
    """Whether logger `name` is one of BRIDGE_LOGGERS, or below one."""
    return any(name == prefix or name.startswith(prefix + ".") for prefix in BRIDGE_LOGGERS)


def _brick_basic_config(**kwargs: Any) -> None:
    """logging.basicConfig while a brick's call runs. The root logger has the call's handler, so
    Python's would do nothing, or with force=True take the call's logs away: a brick's lines go
    to its call's logs already, so it sets only the level the brick asks, as faasd-worker's does."""
    if "level" in kwargs:
        logging.root.setLevel(kwargs["level"])


def _reset_brick_loggers() -> None:
    """Puts every named logger but the bridge's own back as a brick that sets nothing finds it: no
    level, handlers or filters of its own, propagating, and not disabled, as faasd-worker's
    reset_brick_loggers does. Every temporary brick's module is named tmp, so getLogger(__name__)
    gives each the same logger, and a level or handler one brick set on it, or on any other, would
    reach every later brick in the worker, a handler added at import once more on each run."""
    for name, logger in list(logging.root.manager.loggerDict.items()):
        if not isinstance(logger, logging.Logger) or _is_bridge_logger(name):
            continue
        if logger.level != logging.NOTSET:
            logger.setLevel(logging.NOTSET)
        logger.disabled = False
        logger.propagate = True
        logger.filters = []
        logger.handlers = []


@contextlib.contextmanager
def brick_logging() -> Iterator[None]:
    """Runs a brick's call with its loggers at BRICK_LEVEL, unless the brick sets another, and their
    lines in the call's logs (_BrickHandler). Python's root logger, which every logger hands its
    lines to, is at WARNING with no handler otherwise, so a brick's INFO lines would be dropped.
    The call starts its named loggers as a brick that sets nothing finds them (_reset_brick_loggers).
    After the call, the root logger gets back the handlers, filters and level it had, and
    logging.disable and logging.basicConfig theirs, so that what a brick set doesn't reach the
    next call."""
    root = logging.root
    handlers, filters, level, disable = root.handlers[:], root.filters[:], root.level, root.manager.disable
    basic_config = logging.basicConfig
    _reset_brick_loggers()
    root.handlers, root.filters = [_BrickHandler()], []
    root.setLevel(BRICK_LEVEL)
    logging.basicConfig = _brick_basic_config
    try:
        yield
    finally:
        logging.basicConfig = basic_config
        root.handlers, root.filters = handlers, filters
        root.setLevel(level)
        logging.disable(disable)
