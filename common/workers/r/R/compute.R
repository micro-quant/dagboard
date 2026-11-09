# compute(), the bridge's call for ComputeTmpFn: a brick run on its inputs, with the call's env vars
# (environment.R) and its log (log.R), as bridge-core's runner runs a Python brick. A brick's error
# is the node's, with its stack trace, and its results are the outputs (encode.R).

# An error message's text is cut to this length; the stack trace keeps all of it
MAX_ERROR_TEXT_LENGTH <- 300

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
  # a POSIXlt is a list, which names() gives its times' names, so a named one would be taken for
  # a named list of results
  results <- as_ct(results)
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
  # After the call, R's session is put back as it was before it (run.R): its env vars, its working
  # directory, and the connections it opened, closed, which R's collector would otherwise close
  # during a later brick, warning "closing unused connection" in that brick's logs
  before <- session_state()
  on.exit(put_back_session(before))
  set_env(env_names, env_values)
  log <- new_log()
  loaded <- with_log(log, NULL, function() load_brick(code, fn_name))
  if (!is.null(loaded$error)) {
    return(answer_failure("import", mask_secrets(conditionMessage(loaded$error), secrets)))
  }
  brick <- loaded$value
  outcome <- tryCatch(
    {
      types <- input_types(brick)
      args <- Map(function(value, name) decode_value(value, input_type(brick, types, name, value)), inputs, names(inputs))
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
