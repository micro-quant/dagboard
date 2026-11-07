"""A brick's stdout and stderr, captured while it runs into its call's logs, a line to an entry,
and written to the app's logger after it."""

import contextlib
import io
import sys
from logging import getLogger

import faasd_pb2
from google.protobuf import timestamp_pb2

from bridge_core.running.text import mask_log_entries, printable


class CallLog:
    """The lines a brick writes to stdout and stderr while it runs, each kept as a LogEntry of its own, as R's bricks
    log theirs (log_stdout in common/workers/r/R/run.R). print writes each argument, separator and line end on its
    own, so what's written is held until its line ends: print("Total:", 42) is the one entry "Total: 42", and print()
    an empty one. What a stream wrote without ending its line becomes an entry when the other stream writes, so that
    stdout and stderr keep their order, and when the call ends."""

    def __init__(self, log_entries):
        self.log_entries = log_entries
        self.pending_type = None
        self.pending = []
        self.pending_time = None

    def write(self, text, log_type):
        if text and self.pending_type is not None and self.pending_type != log_type:
            self.flush()
        *lines, rest = text.split("\n")
        for line in lines:
            self.pending.append(line)
            self.pending_type = log_type
            self.end_line()
        if rest:
            self.start(log_type)
            self.pending.append(rest)

    def start(self, log_type):
        if self.pending_type is None:
            self.pending_type = log_type
            self.pending_time = now()

    def end_line(self):
        self.log_entries.append(
            faasd_pb2.LogEntry(
                message=printable(terminal_line("".join(self.pending))),
                timestamp=self.pending_time or now(),
                type=self.pending_type,
            )
        )
        self.pending = []
        self.pending_type = None
        self.pending_time = None

    def flush(self):
        """Makes what was written since the last line end an entry."""
        if self.pending_type is not None:
            self.end_line()


def terminal_line(line):
    """What a terminal shows of line at its end: the text after its last carriage return. A progress bar redraws
    its line with "\\r" and no line end, so its line holds every frame, where the last is what's meant. A "\\r" at
    the line's end, as from a Windows line end, ends the line like "\\n" alone."""
    return line.rstrip("\r").rpartition("\r")[2]


def now():
    """The time now, as a protobuf Timestamp."""
    timestamp = timestamp_pb2.Timestamp()
    timestamp.GetCurrentTime()
    return timestamp


class LogWriter(io.TextIOBase):
    """Stands in for stdout or stderr while a brick runs, and writes to the call's CallLog.

    Something the brick set up can keep the LogWriter after its call, such as the StreamHandler that logging.warning()
    or logging.basicConfig() adds to the root logger on the sys.stderr of that moment. So once the call has ended, what
    it's given goes on to the stdout or stderr of the time instead, which is the log of the call running then, if any,
    rather than to the ended call's log."""

    def __init__(self, call_log, log_type):
        self.call_log = call_log
        self.log_type = log_type
        self.ended = False

    def writable(self):
        return True

    def write(self, text):
        if not self.ended:
            self.call_log.write(text, self.log_type)
        else:
            stream = sys.stdout if self.log_type == faasd_pb2.LogEntry.STDOUT else sys.stderr
            if stream is not self and stream is not None:
                stream.write(text)
        return len(text)

    def flush(self):
        pass


@contextlib.contextmanager
def call_output(log_entries):
    """Makes stdout and stderr write to the call's log_entries while it runs, a line to an entry."""
    call_log = CallLog(log_entries)
    writers = [LogWriter(call_log, faasd_pb2.LogEntry.STDOUT), LogWriter(call_log, faasd_pb2.LogEntry.STDERR)]
    try:
        with contextlib.redirect_stdout(writers[0]), contextlib.redirect_stderr(writers[1]):
            yield
    finally:
        for writer in writers:
            writer.ended = True
        call_log.flush()


def log_call(log_entries, env_vars, app_name, fn_name):
    """Masks the secure env vars' values in the call's logs, and writes them to the app.<app_name>.<fn_name> logger
    too. It runs after the redirect, so that a log handler writing to sys.stderr doesn't add entries, and it logs the
    entries the call had, so that one added while it logs isn't logged in turn."""
    mask_log_entries(log_entries, env_vars)
    app_log = getLogger(".".join(part for part in ("app", app_name, fn_name) if part))
    for log_entry in list(log_entries):
        extra = {"timestamp": log_entry.timestamp.seconds + log_entry.timestamp.nanos / 1e9}
        if log_entry.type == faasd_pb2.LogEntry.STDOUT:
            app_log.info(log_entry.message, extra=extra)
        else:
            app_log.error(log_entry.message, extra=extra)
