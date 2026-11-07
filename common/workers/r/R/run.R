# The bridge's calls, which the host makes with webR's evalRString (src/bridge.ts): describing a
# brick, running it on its inputs, and checking its syntax, as bridge-core's meta.py, runner.py
# and syntax.py do for Python. Each answers JSON text: {"ok": <protojson>}, or {"failure": {kind,
# message}} for the bridge's own failures, which the host raises: "import" when a brick's code
# fails to load, as runner.BrickImportError, "interrupted" when webR interrupts the call, and
# "internal" otherwise.

# The function a brick's file defines, as Python's bricks define handle()
ENTRY_POINT <- "handle"

# The kinds a brick's brick_kind may name; a brick without one is a Logic Brick
BRICK_KINDS <- "link"
# What brick_cache may say about dagmem's cache: "auto", which leaving it out means too, "never" or
# "always"
BRICK_CACHES <- c("auto", "never", "always")

# An error message's text is cut to this length; the stack trace keeps all of it
MAX_ERROR_TEXT_LENGTH <- 300

answer_ok <- function(json) json_object(ok = json)

answer_failure <- function(kind, message) {
  json_object(failure = json_object(kind = json_string(kind), message = json_string(message)))
}

# A call's answer, or "interrupted" when webR interrupts it. The stack unwinds to here, running the
# on.exit code on the way, such as the log's sink's. A non-interactive R quits at an interrupt that
# nothing catches.
interruptible <- function(answer) {
  tryCatch(answer, interrupt = function(i) answer_failure("interrupted", "the call was interrupted"))
}

# A brick's code, loaded: the environment its top level ran in, its function, and its tags. The
# code runs in a new environment whose parent is the global one, keeping its source for the line
# numbers of its errors.
load_brick <- function(code, name = "brick") {
  srcfile <- srcfilecopy(paste0("/", gsub(".", "/", name, fixed = TRUE), ".R"), code)
  exprs <- parse(text = code, keep.source = TRUE, srcfile = srcfile)
  env <- new.env(parent = globalenv())
  for (e in exprs) eval(e, env)
  fn <- get0(ENTRY_POINT, envir = env, inherits = FALSE)
  if (!is.function(fn)) {
    stop(sprintf("Code does not contain expected entrypoint: '%s <- function(...)'", ENTRY_POINT), call. = FALSE)
  }
  lines <- getSrcLines(srcfile, 1, .Machine$integer.max)
  first <- defining_line(exprs)
  tags <- read_roxygen(if (is.na(first)) character() else roxygen_block(lines, first))
  list(env = env, fn = fn, tags = tags, srcfile = srcfile, lines = lines)
}

# The first line of the top-level expression that last assigns the entry point
defining_line <- function(exprs) {
  refs <- attr(exprs, "srcref")
  line <- NA_integer_
  for (i in seq_along(exprs)) {
    e <- exprs[[i]]
    if (is.call(e) && length(e) == 3 && is.name(e[[1]]) && as.character(e[[1]]) %in% c("<-", "=") && identical(e[[2]], as.name(ENTRY_POINT))) {
      line <- refs[[i]][[1]]
    }
  }
  line
}

# A brick's inputs' types, by name: its tags' types, or what its default gives
input_types <- function(brick) {
  params <- brick$tags$params
  defaults <- formals(brick$fn)
  types <- list()
  for (name in setdiff(names(defaults), "...")) {
    types[name] <- list(params[[name]]$type)
  }
  types
}

# A default's value, in a list of one, or an empty list when it has none, or it fails. A default
# that uses another of the brick's parameters, as in function(x, n = length(x)), can only be
# computed in the call, so it's described as NULL, an optional input, and compute leaves its
# argument out for R to evaluate the default as written. Any other that fails, such as
# stop("d is required"), leaves the input required.
default_of <- function(brick, name) {
  formals <- formals(brick$fn)
  default <- formals[[name]]
  if (missing(default) || identical(default, quote(expr = ))) {
    return(list())
  }
  tryCatch(list(eval(default, brick$env)), error = function(e) {
    if (any(all.names(default) %in% setdiff(names(formals), c(name, "...")))) list(NULL) else list()
  })
}

# Whether the brick's parameter has a default
has_default <- function(brick, name) {
  formals <- formals(brick$fn)
  if (!(name %in% names(formals))) {
    return(FALSE)
  }
  default <- formals[[name]]
  !(missing(default) || identical(default, quote(expr = )))
}

# The DataType of the value R's own types give x, as protojson in an R list
inferred_type <- function(x) {
  if (is.null(x)) {
    return(NULL)
  }
  type <- infer_type(x)
  if (names(type)[[1]] == "scalar") {
    st <- vector_type(x)
    return(if (is.null(st)) NULL else list(scalar = st))
  }
  type
}

# A type in protojson
json_type <- function(type) {
  kind <- names(type)[[1]]
  body <- type[[1]]
  if (kind == "scalar") {
    return(json_object(scalar = json_string(body)))
  }
  fields <- lapply(body, function(v) if (is.list(v)) json_array(json_string(unlist(v))) else json_string(v))
  json_field(kind, do.call(json_object, fields))
}

# The brick's FunctionMetadata, in protojson
describe_brick <- function(brick) {
  types <- input_types(brick)
  fixtures <- get0("input_fixtures", envir = brick$env, inherits = FALSE)
  inputs <- vapply(names(types), function(name) {
    type <- types[[name]]
    default <- default_of(brick, name)
    default_value <- NULL
    if (length(default) == 1) {
      # an error names the parameter, as meta.py's does, so that a brick with several says which
      default_value <- tryCatch(encode_value(default[[1]], type), error = function(e) {
        stop(sprintf("parameter %s: the default can't be sent: %s", name, conditionMessage(e)), call. = FALSE)
      })
      type <- type %||% inferred_type(default[[1]])
    }
    fixture <- NULL
    if (!is.null(fixtures[[name]])) {
      fixture <- tryCatch(encode_value(fixtures[[name]], type), error = function(e) NULL)
    }
    spec <- json_object(
      dataType = if (!is.null(type)) json_type(type),
      defaultValue = default_value,
      fixture = fixture
    )
    json_object(name = json_string(name), spec = spec)
  }, "")
  returns <- brick$tags$returns
  if (!is.null(returns) && is.null(names(returns))) names(returns) <- ""
  # By position, since [[""]] finds nothing
  outputs <- vapply(seq_along(returns), function(i) {
    json_object(name = json_string(names(returns)[[i]]), dataType = json_type(returns[[i]]))
  }, "")
  json_object(
    inputs = json_array(inputs),
    outputs = json_array(outputs),
    doc = if (brick$tags$doc != "") json_string(brick$tags$doc),
    kind = if ((kind <- brick_kind(brick$env)) != "") json_string(kind),
    secrets = if (length(secrets <- brick_secrets(brick$env)) > 0) json_array(json_string(secrets)),
    cache = if ((cache <- brick_cache(brick$env)) != "") json_string(cache)
  )
}

brick_kind <- function(env) {
  kind <- get0("brick_kind", envir = env, inherits = FALSE)
  if (is.null(kind)) {
    return("")
  }
  if (!is.character(kind) || length(kind) != 1 || !(kind %in% BRICK_KINDS)) {
    stop(sprintf("brick_kind is %s: it should be \"link\", for a Link Brick, or left out for a Logic Brick", deparse1(kind)), call. = FALSE)
  }
  kind
}

# "never", "always", or "" for auto, from brick_cache
brick_cache <- function(env) {
  cache <- get0("brick_cache", envir = env, inherits = FALSE)
  if (is.null(cache)) {
    return("")
  }
  if (!is.character(cache) || length(cache) != 1 || !(cache %in% BRICK_CACHES)) {
    stop(sprintf("brick_cache is %s: it should be \"never\", \"always\", or left out", deparse1(cache)), call. = FALSE)
  }
  if (cache == "auto") "" else cache
}

brick_secrets <- function(env) {
  secrets <- get0("brick_secrets", envir = env, inherits = FALSE)
  if (is.null(secrets)) {
    return(character())
  }
  if (is.list(secrets)) secrets <- unlist(secrets)
  if (!is.character(secrets)) {
    stop("brick_secrets should list the names of the secrets the brick reads, such as c(\"TWELVEDATA_API_KEY\")", call. = FALSE)
  }
  bad <- secrets[!grepl("^[A-Za-z_][A-Za-z0-9_]*$", secrets)]
  if (length(bad) > 0) {
    stop(sprintf("brick_secrets lists %s: a secret's name is letters, digits and _, such as TWELVEDATA_API_KEY", deparse1(bad[[1]])), call. = FALSE)
  }
  unique(secrets)
}

# ExtractTmpFnMetadata: the code's brick, described. Its top level runs with no env vars of the call.
describe <- function(code) {
  wd <- getwd()
  on.exit(restore_wd(wd))
  tryCatch(answer_ok(describe_brick(load_brick(code))), error = function(e) answer_failure("internal", conditionMessage(e)))
}

# ValidateSyntax: "" when the code parses, or where it doesn't, as bridge_core.syntax says it: the
# line, and the column within it in characters, from 1, which is where the editor marks it. The
# parse keeps its data, the code's tokens, which R keeps for the part it read when it fails.
syntax <- function(code) {
  srcfile <- srcfilecopy("<text>", code)
  text <- tryCatch(
    {
      parse(text = code, keep.source = TRUE, srcfile = srcfile)
      ""
    },
    error = function(e) {
      text <- conditionMessage(e)
      m <- regmatches(text, regexec("^<text>:([0-9]+):([0-9]+): ([^\n]*)", text))[[1]]
      if (length(m) == 0) {
        return(paste("SyntaxError at line 1, column 1:", sub("\n.*$", "", text)))
      }
      at <- syntax_position(code, as.integer(m[[2]]), as.integer(m[[3]]), getParseData(srcfile))
      sprintf("SyntaxError at line %d, column %d: %s", at[[1]], at[[2]], m[[4]])
    }
  )
  answer_ok(json_string(text))
}

# The line and the column in characters of a parse error that R gives at `line` and `column`.
# R places the end of input, where an unclosed brace or parenthesis, or a trailing operator, leaves
# the code, at column 0 of the line after the last, which the editor doesn't have. The error is
# placed just after the code's last token instead, which `tokens`, the parse's data, give: comments
# and blank lines after it aren't code.
syntax_position <- function(code, line, column, tokens) {
  lines <- strsplit(code, "\n", fixed = TRUE)[[1]]
  if (column > 0L && line <= length(lines)) {
    return(c(line, character_column(lines[[line]], column)))
  }
  if (is.data.frame(tokens)) {
    tokens <- tokens[tokens$terminal & tokens$token != "COMMENT", , drop = FALSE]
  }
  if (!is.data.frame(tokens) || nrow(tokens) == 0) {
    # Without the parse's data, the end of the last line that isn't blank
    filled <- which(grepl("[^[:space:]]", lines))
    if (length(filled) == 0) {
      return(c(1L, 1L))
    }
    last <- filled[[length(filled)]]
    return(c(last, length(utf8ToInt(lines[[last]])) + 1L))
  }
  last <- order(tokens$line2, tokens$col2, decreasing = TRUE)[[1]]
  line <- tokens$line2[[last]]
  c(line, character_column(lines[[line]], tokens$col2[[last]]) + 1L)
}

# The character of `text` at R's `column`, from 1. R's parser counts a character as one column,
# whatever its bytes, but a tab as reaching the next multiple of 8, where the editor counts it as one
# character. A column past the line's end stays as far past it.
character_column <- function(text, column) {
  chars <- utf8ToInt(text)
  if (anyNA(chars)) {
    return(column)
  }
  at <- 0L
  for (i in seq_along(chars)) {
    at <- at + 1L
    if (chars[[i]] == 9L) at <- (at + 7L) %/% 8L * 8L
    if (at >= column) {
      return(i)
    }
  }
  length(chars) + column - at
}

# The values of the call's secure env vars, as they're masked in its error and logs: each, and
# each URL-encoded, the longest first
mask_secrets <- function(text, secrets) {
  secrets <- secrets[secrets != ""]
  secrets <- unique(c(secrets, vapply(secrets, URLencode, "", reserved = TRUE)))
  for (secret in secrets[order(nchar(secrets), decreasing = TRUE)]) {
    text <- gsub(secret, "***", text, fixed = TRUE)
  }
  text
}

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

# Sets the call's env vars, and returns a function that puts back every env var as it was before
# the call, as bridge-core's call_env (running/environment.py) does, so that one the brick sets,
# such as TZ, doesn't reach the bricks after it
set_env <- function(names, values) {
  before <- env_vars()
  if (length(names) > 0) do.call(Sys.setenv, as.list(stats::setNames(values, names)))
  function() {
    now <- env_vars()
    added <- setdiff(names(now), names(before))
    if (length(added) > 0) Sys.unsetenv(added)
    changed <- names(before)[is.na(now[names(before)]) | now[names(before)] != before]
    if (length(changed) > 0) do.call(Sys.setenv, as.list(before[changed]))
  }
}

# Makes wd the working directory again, as bridge-core's call_env does, since a brick may change it
# with setwd: the host writes the data files that bricks read under it, at data/<path>, so every
# call must start there, whatever a call before it did. A folder removed since stays left, as there
# is nowhere to go back to, and nothing fails in the on.exit code that calls it.
restore_wd <- function(wd) {
  if (!identical(tryCatch(getwd(), error = function(e) NULL), wd)) try(setwd(wd), silent = TRUE)
  invisible(NULL)
}

# Every env var, as a named character vector
env_vars <- function() {
  vars <- Sys.getenv()
  stats::setNames(as.character(vars), names(vars))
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

# A brick's error as the node's: its message, with where it was raised, and the stack trace, as
# bridge-core's format_error_message and format_stacktrace (running/errors.py) give them
error_json <- function(e, frames, brick, fn_name, secrets) {
  call <- conditionCall(e)
  text <- utf8_text(conditionMessage(e))
  text <- if (is.null(call)) paste("Error:", text) else sprintf("Error in %s: %s", utf8_text(deparse(call, nlines = 1)[[1]]), text)
  text <- mask_secrets(text, secrets)
  if (nchar(text) > MAX_ERROR_TEXT_LENGTH) text <- paste0(substr(text, 1, MAX_ERROR_TEXT_LENGTH - 3), "...")
  line <- if (length(frames) > 0) frames[[1]]$line else 0L
  trace <- "Traceback (most recent call last):"
  for (frame in frames) {
    trace <- c(trace, sprintf("  File \"%s\", Line %d, in %s", brick$srcfile$filename, frame$line, frame$fn), paste0("    ", trimws(brick$lines[[frame$line]])))
  }
  trace <- c(trace, text)
  json_object(
    code = json_string("2"),
    message = json_string(sprintf("%s (line %d in %s)", text, line, fn_name)),
    details = json_object(stacktrace = json_string(mask_secrets(paste0(paste(trace, collapse = "\n"), "\n"), secrets)), error_on_line = json_string(as.character(line)))
  )
}

# Its results as the outputs: a named list gives named outputs, unless it declares one output
encode_results <- function(results, returns) {
  single <- !is.null(returns) && (is.null(names(returns)) || identical(names(returns), ""))
  if (single) {
    values <- list(results)
    names(values) <- ""
    types <- list(returns[[1]])
  } else if (is.list(results) && !is.data.frame(results) && !is.null(names(results)) && all(names(results) != "")) {
    values <- results
    types <- lapply(names(values), function(name) returns[[name]])
  } else {
    values <- list(results)
    names(values) <- ""
    types <- list(NULL)
  }
  # Text that isn't UTF-8 is refused, rather than sent with its bytes as <e9>: it most often comes
  # from a file read in another encoding, which the hint names
  items <- withCallingHandlers(
    vapply(seq_along(values), function(i) {
      json_object(name = json_string(names(values)[[i]]), value = encode_value(values[[i]], types[[i]]))
    }, ""),
    mq_non_utf8 = function(c) {
      encode_failure(
        "the result has text that isn't UTF-8, %s: read a file in another encoding with its encoding named, such as read.csv(path, fileEncoding = \"latin1\")",
        json_string(c$text)
      )
    }
  )
  json_object(items = json_array(items))
}

# ComputeTmpFn: runs the brick in code on its inputs, values as decode.R reads them, with the
# call's env vars set and its output in its logs. The logs come back with an error only when
# with_stdouterr is set, and always with the outputs, as in runner.py.
compute <- function(code, fn_name, inputs, env_names, env_values, env_secure, with_stdouterr) {
  secrets <- env_values[env_secure]
  restore <- set_env(env_names, env_values)
  wd <- getwd()
  on.exit({
    restore()
    restore_wd(wd)
  })
  log <- new_log()
  loaded <- with_log(log, NULL, function() load_brick(code, fn_name))
  if (!is.null(loaded$error)) {
    return(answer_failure("import", mask_secrets(conditionMessage(loaded$error), secrets)))
  }
  brick <- loaded$value
  outcome <- tryCatch(
    {
      types <- input_types(brick)
      args <- Map(function(value, name) decode_value(value, types[[name]]), inputs, names(inputs))
      # None for a parameter with a default leaves its argument out, so that R evaluates the
      # default as written: an engine sends a None default, as described for one computed from
      # another parameter (default_of). A NULL default still gives NULL.
      left_out <- vapply(names(args), function(name) is.null(args[[name]]) && has_default(brick, name), TRUE)
      list(args = args[!left_out])
    },
    error = function(e) list(failure = conditionMessage(e))
  )
  if (!is.null(outcome$failure)) {
    return(answer_failure("internal", outcome$failure))
  }
  # the call names its arguments, so that a stack trace shows handle(x = x), not their values
  frame <- list2env(outcome$args, parent = brick$env)
  call <- as.call(c(as.name(ENTRY_POINT), lapply(stats::setNames(names(outcome$args), names(outcome$args)), as.name)))
  run <- with_log(log, brick$srcfile, function() eval(call, frame))
  logs <- json_array(log_json(log, secrets))
  if (!is.null(run$error)) {
    error <- error_json(run$error, run$frames, brick, fn_name, secrets)
    return(answer_ok(json_object(logs = if (with_stdouterr) logs, error = error)))
  }
  outputs <- tryCatch(encode_results(run$value, brick$tags$returns), error = function(e) answer_failure("internal", conditionMessage(e)))
  if (startsWith(outputs, "{\"failure\"")) {
    return(outputs)
  }
  answer_ok(json_object(logs = logs, outputs = outputs))
}

# An R library's package code, attached: R/'s files, in the order R collates them, run in
# an environment attached as package:<name>, so that the library's bricks, whose code runs under the
# global environment, call its functions as they would with the package installed and attached.
# Attaching it again replaces it. A file that fails fails as an "import".
attach_library <- function(name, paths, sources) {
  where <- paste0("package:", name)
  path <- ""
  tryCatch(
    {
      if (where %in% search()) detach(where, character.only = TRUE)
      env <- attach(NULL, name = where, warn.conflicts = FALSE)
      for (i in seq_along(sources)) {
        path <- paths[[i]]
        for (e in parse(text = sources[[i]], keep.source = FALSE)) eval(e, env)
      }
      answer_ok(json_string(""))
    },
    error = function(e) answer_failure("import", sprintf("%s's %s failed to load: %s", name, path, conditionMessage(e)))
  )
}
