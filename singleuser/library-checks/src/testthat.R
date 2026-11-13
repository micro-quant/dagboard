# A small stand-in for testthat, with the expectations an R library's tests use, so that
# its tests/testthat/ files run in webR, which has no testthat, as they run with testthat in R:
# test_that() and the expect_*() functions, with testthat's edition 3 tolerance. Each file runs in
# an environment of its own under the global one, where the library is attached. run_tests() answers
# each test's outcome as JSON lines: its file, its name, and the failures' messages.

.mq_testthat <- local({
  failures <- character()

  fail <- function(message) {
    failures <<- c(failures, message)
    invisible(FALSE)
  }

  label <- function(expr) {
    text <- deparse(expr, width.cutoff = 60L)
    paste0(text[[1]], if (length(text) > 1) " ..." else "")
  }

  check <- function(ok, expr, message) {
    if (!isTRUE(ok)) fail(sprintf("%s %s", label(expr), message))
    invisible(ok)
  }

  tolerance <- sqrt(.Machine$double.eps)

  env <- environment()
  list(
    env = env,
    reset = function() failures <<- character(),
    failures = function() failures,
    expect_equal = function(object, expected, tolerance = env$tolerance, ...) {
      result <- all.equal(expected, object, tolerance = tolerance, ...)
      check(isTRUE(result), substitute(object), paste("isn't equal to what's expected:", paste(result, collapse = "; ")))
    },
    expect_identical = function(object, expected) {
      check(identical(object, expected), substitute(object), "isn't identical to what's expected")
    },
    expect_true = function(object) check(isTRUE(object), substitute(object), "isn't TRUE"),
    expect_false = function(object) check(isFALSE(object), substitute(object), "isn't FALSE"),
    expect_null = function(object) check(is.null(object), substitute(object), "isn't NULL"),
    expect_type = function(object, type) check(identical(typeof(object), type), substitute(object), sprintf("is a %s, not a %s", typeof(object), type)),
    expect_s3_class = function(object, class) check(inherits(object, class), substitute(object), sprintf("isn't a %s", class)),
    expect_named = function(object, expected) {
      check(identical(names(object), expected), substitute(object), sprintf("has the names %s", paste(names(object), collapse = ", ")))
    },
    expect_length = function(object, n) check(length(object) == n, substitute(object), sprintf("has length %d, not %d", length(object), n)),
    expect_setequal = function(object, expected) {
      check(setequal(object, expected), substitute(object), sprintf("has %s", paste(object, collapse = ", ")))
    },
    expect_gt = function(object, expected) check(all(object > expected), substitute(object), sprintf("isn't more than %s", format(expected))),
    expect_lt = function(object, expected) check(all(object < expected), substitute(object), sprintf("isn't less than %s", format(expected))),
    expect_error = function(object, regexp = NULL) {
      message <- tryCatch({
        object
        NULL
      }, error = function(e) conditionMessage(e))
      if (is.null(message)) {
        return(fail(sprintf("%s threw no error", label(substitute(object)))))
      }
      check(is.null(regexp) || grepl(regexp, message), substitute(object), sprintf("threw %s, which doesn't match %s", message, regexp))
    }
  )
})

test_that <- function(desc, code) {
  .mq_testthat$reset()
  error <- tryCatch({
    eval(substitute(code), new.env(parent = parent.frame()))
    NULL
  }, error = function(e) conditionMessage(e))
  failures <- .mq_testthat$failures()
  if (!is.null(error)) failures <- c(failures, paste("Error:", error))
  .mq_outcomes[[length(.mq_outcomes) + 1]] <<- list(test = desc, failures = failures)
  invisible(length(failures) == 0)
}

for (.mq_name in setdiff(names(.mq_testthat), c("env", "reset", "failures"))) assign(.mq_name, .mq_testthat[[.mq_name]])
rm(.mq_name)

# Runs each test file, as text, in an environment of its own, and answers the outcomes as JSON
run_tests <- function(paths, texts) {
  results <- character()
  for (i in seq_along(paths)) {
    .mq_outcomes <<- list()
    file_env <- new.env(parent = globalenv())
    error <- tryCatch({
      for (e in parse(text = texts[[i]], keep.source = FALSE)) eval(e, file_env)
      NULL
    }, error = function(e) conditionMessage(e))
    if (!is.null(error)) .mq_outcomes[[length(.mq_outcomes) + 1]] <<- list(test = "(the file)", failures = paste("Error:", error))
    for (outcome in .mq_outcomes) {
      results <- c(results, .mq_bridge$json_object(
        file = .mq_bridge$json_string(paths[[i]]), test = .mq_bridge$json_string(outcome$test),
        failures = if (length(outcome$failures) == 0) "[]" else .mq_bridge$json_array(.mq_bridge$json_string(outcome$failures))
      ))
    }
  }
  paste0("[", paste(results, collapse = ","), "]")
}
