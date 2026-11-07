"""The call's env vars as os.environ while a brick runs, and the env vars, working directory and
time zone put back after it, so that no call sees what one before it changed."""

import contextlib
import os
import time
from logging import getLogger

# the runner's logger, so that what a host's logging configuration says of the runner applies here
log = getLogger("bridge_core.runner")


@contextlib.contextmanager
def call_env(env_vars):
    """Makes the call's env vars, and no others, os.environ while it runs. Inside a call_env with the same vars, as in
    compute_tmp_fn, it only puts back what the brick changed.

    The C library keeps the time zone that time.tzset() last read from TZ, whatever os.environ holds after, so a brick
    that sets TZ and calls tzset would move every later call in the process to its zone. tzset is called again once
    os.environ is back, where Python has it: CPython on Unix has it, Pyodide doesn't.

    It puts back the working directory too, which a brick may change with os.chdir: the hosts write the data files
    that bricks read under it, at data/<path>, so every call must start there, whatever a call before it did."""
    environ = {env_var.name: env_var.value for env_var in env_vars}
    old_environ = dict(os.environ)
    old_cwd = working_directory()
    try:
        if old_environ != environ:
            set_environ(environ)
        yield
    finally:
        set_working_directory(old_cwd)
        set_environ(old_environ)
        if hasattr(time, "tzset"):
            time.tzset()


def working_directory():
    """The working directory, or None when it can't be read, as when a brick removed it."""
    try:
        return os.getcwd()
    except OSError:
        return None


def set_working_directory(cwd):
    """Makes cwd, if any, the working directory again, unless it still is. A folder removed since stays left, as
    there is nowhere to go back to."""
    if cwd is None or working_directory() == cwd:
        return
    try:
        os.chdir(cwd)
    except OSError as e:
        log.warning("could not go back to the working directory %s: %s", cwd, e)


def set_environ(environ):
    """Makes environ all of os.environ. os.environ.clear() would take time quadratic in its size, since it removes one
    var at a time and lists them all again for each."""
    for name in [name for name in os.environ if name not in environ]:
        del os.environ[name]
    os.environ.update(environ)
