# The bridge's calls, which the host makes with webR's evalRString (src/bridge.ts): describing a
# brick, running it on its inputs, and checking its syntax, as bridge-core's meta.py, runner.py
# and syntax.py do for Python. Each answers JSON text: {"ok": <protojson>}, or {"failure": {kind,
# message}} for the bridge's own failures, which the host raises: "import" when a brick's code
# fails to load, as runner.BrickImportError, "interrupted" when webR interrupts the call, and
# "internal" otherwise.
#
# This file holds the answers, and the catch of webR's interrupt that every call goes through. The
# calls, and what they share, are in the files beside it, which load after it (R_FILES in
# src/bridge.ts) into the same environment:
#   brick.R: a brick's code, loaded, and its inputs' types and defaults;
#   describe.R: describe(), for ExtractTmpFnMetadata;
#   syntax.R: syntax(), for ValidateSyntax;
#   compute.R: compute(), for ComputeTmpFn, with the brick's error and its results as the outputs;
#   log.R: a call's log of what the brick writes, with its secrets masked, and its error's stack;
#   environment.R: a call's env vars and working directory, put back after it;
#   library.R: attach_library(), which attaches an R library's package code.

answer_ok <- function(json) json_object(ok = json)

answer_failure <- function(kind, message) {
  json_object(failure = json_object(kind = json_string(kind), message = json_string(message)))
}

# A call's answer, or "interrupted" when webR interrupts it. The stack unwinds to here, running the
# on.exit code on the way, such as the log's sink's. A non-interactive R quits at an interrupt that
# nothing catches.
#
# R takes an interrupt wherever it next checks for one, which can be in the code that sets up or
# puts back what a call changes in R's session: the log's sinks and connections (log.R), and the
# brick's env vars and working directory (environment.R). Cut short there, that code leaves them as
# the call had them, so they're put back here as they were before the call, for the next call not to
# run with them.
interruptible <- function(answer) {
  before <- NULL
  tryCatch(
    {
      before <- session_state()
      answer
    },
    interrupt = function(i) {
      if (!is.null(before)) put_back_session(before)
      answer_failure("interrupted", "the call was interrupted")
    }
  )
}

# What a call can change in R's session and puts back as it ends
session_state <- function() {
  list(
    sinks = sink.number(), message_sink = sink.number(type = "message"), connections = getAllConnections(),
    env = env_vars(), wd = tryCatch(getwd(), error = function(e) NULL)
  )
}

# Puts R's session back as `before` has it: the sinks above it are removed before the connections
# opened since are closed, since closing one that's still a sink fails
put_back_session <- function(before) {
  while (sink.number() > before$sinks) sink()
  if (sink.number(type = "message") != before$message_sink) sink(getConnection(before$message_sink), type = "message")
  for (con in setdiff(getAllConnections(), before$connections)) try(close(getConnection(con)), silent = TRUE)
  restore_env(before$env)
  if (!is.null(before$wd)) restore_wd(before$wd)
}
