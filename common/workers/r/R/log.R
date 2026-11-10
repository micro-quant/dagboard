# A call's log: the lines a brick writes to stdout and stderr(), and its messages and warnings, as
# the log entries of its FunctionResponse, with the values of the call's secure env vars masked, as
# bridge-core's running/output.py and running/warning.py keep them for Python. The log also records
# the lines of the brick's code on the stack where an error comes from.

# The values of the call's secure env vars, as they're masked in its error and logs: each as it
# is, URL-encoded, and escaped as print() writes it inside its quotes, which is also how JSON
# escapes line breaks, tabs, quotes and backslashes, the longest first.
# A value that spans lines, such as a PEM key or a JSON key file, has each of its lines masked too,
# as bridge-core's mask_secrets (running/text.py) does, since a call's logs hold a line to an entry,
# where the whole value never is. A line shorter than 8 characters, such as a JSON file's "}", is
# too common to mask.
mask_secrets <- function(text, secrets) {
  secrets <- secrets[secrets != ""]
  lines <- as.character(unlist(lapply(secrets[grepl("[\r\n]", secrets)], function(secret) trimws(strsplit(secret, "\r\n|\r|\n")[[1]]))))
  lines <- lines[nchar(lines) >= 8]
  escaped <- function(x) c(x, escaped_inside(encodeString(x, quote = "\"")))
  secrets <- unique(c(escaped(secrets), vapply(secrets, URLencode, "", reserved = TRUE), escaped(lines)))
  for (secret in secrets[order(nchar(secrets), decreasing = TRUE)]) {
    text <- gsub(secret, "***", text, fixed = TRUE)
  }
  text
}

# Quoted strings' text, without their quotes
escaped_inside <- function(quoted) substr(quoted, 2, nchar(quoted) - 1)

# A log of what a call writes: stdout's lines, and messages and warnings as stderr's, in order
new_log <- function() {
  log <- new.env()
  log$entries <- character()
  log$taken <- 0L
  log$taken_stderr <- 0L
  log$lines <- character()
  log
}

log_entry <- function(log, message, type) {
  message <- utf8_text(message)
  log$entries <- c(log$entries, sprintf("%s\037%s\037%s", json_timestamp(as.double(Sys.time())), type, message))
}

# Moves the lines stdout has written since the last time into the log, then those written to
# stderr(), as by cat(file = stderr()). Each stream keeps its own order, and a line it hasn't ended
# waits for its end or the call's.
log_stdout <- function(log, lines, stderr_lines = character()) {
  new <- lines[seq_along(lines) > log$taken]
  log$taken <- length(lines)
  for (line in new) log_entry(log, line, "STDOUT")
  new <- stderr_lines[seq_along(stderr_lines) > log$taken_stderr]
  log$taken_stderr <- length(stderr_lines)
  for (line in new) log_entry(log, line, "STDERR")
}

log_json <- function(log, secrets) {
  vapply(strsplit(log$entries, "\037", fixed = TRUE), function(parts) {
    message <- mask_secrets(terminal_line(paste(parts[-(1:2)], collapse = "\037")), secrets)
    json_object(timestamp = parts[[1]], type = json_string(parts[[2]]), message = json_string(message))
  }, "")
}

# What a terminal shows of a line at its end, as bridge-core's terminal_line (running/output.py):
# the text after its last carriage return, since a progress bar such as txtProgressBar's redraws
# its line with "\r" and no line end. A "\r" at the line's end, as from a Windows line end, ends it
# like "\n" alone. A message's text can hold several lines, each taken on its own.
terminal_line <- function(text) {
  text <- gsub("\r+(\n|$)", "\\1", text, perl = TRUE)
  gsub("[^\n]*\r", "", text, perl = TRUE)
}

# Runs f() with stdout, what's written to stderr(), messages and warnings going to the log, and
# records where an error comes from: the lines of the brick's code on the stack, with the functions
# they're in. Messages and warnings are caught before they're written, so that each is one entry;
# the rest of stderr() goes to a connection of the call's as the message sink.
#
# A brick may leave a sink of its own open, such as sink(nullfile()) to hide what it prints, on top
# of the log's. The sinks above the log's are removed first, so that sink() removes the log's own
# and its connection is no longer a sink when it's closed: closing it while it still is one fails
# in the on.exit code, where nothing catches the error, and leaves webR's session unusable. The
# message sink there was before the call is put back, whichever the brick left, for the same reason.
with_log <- function(log, srcfile, f) {
  lines <- character()
  stderr_lines <- character()
  con <- textConnection("lines", open = "w", local = TRUE)
  stderr_con <- textConnection("stderr_lines", open = "w", local = TRUE)
  depth <- sink.number()
  message_sink <- sink.number(type = "message")
  sink(con)
  sink(stderr_con, type = "message")
  on.exit({
    while (sink.number() > depth) sink()
    sink(getConnection(message_sink), type = "message")
    close(con)
    close(stderr_con)
    log_stdout(log, lines, stderr_lines)
  })
  frames <- NULL
  tryCatch(
    withCallingHandlers(
      list(value = f()),
      message = function(m) {
        log_stdout(log, lines, stderr_lines)
        log_entry(log, sub("\n$", "", utf8_text(conditionMessage(m))), "STDERR")
        invokeRestart("muffleMessage")
      },
      warning = function(w) {
        log_stdout(log, lines, stderr_lines)
        call <- conditionCall(w)
        message <- utf8_text(conditionMessage(w))
        text <- if (is.null(call)) paste("Warning:", message) else sprintf("Warning in %s: %s", utf8_text(deparse(call, nlines = 1)[[1]]), message)
        log_entry(log, text, "STDERR")
        invokeRestart("muffleWarning")
      },
      # before the stack unwinds
      error = function(e) {
        frames <<- brick_frames(srcfile)
      }
    ),
    error = function(e) list(error = e, frames = frames)
  )
}

# The calls on the stack made from the brick's code: where each is, and the function it's in
brick_frames <- function(srcfile) {
  calls <- sys.calls()
  frames <- list()
  for (j in seq_along(calls)[-1]) {
    ref <- attr(calls[[j]], "srcref")
    if (is.null(ref) || !identical(attr(ref, "srcfile"), srcfile)) next
    caller <- calls[[j - 1]][[1]]
    frames[[length(frames) + 1]] <- list(line = ref[[1]], fn = if (is.name(caller)) as.character(caller) else deparse(caller, nlines = 1)[[1]])
  }
  frames
}
