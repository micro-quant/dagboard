# A call's environment: its env vars, set for it and put back after it, and the working directory
# it starts in, as bridge-core's call_env (running/environment.py) keeps them for Python.

# Sets the call's env vars. compute() puts back every env var as it was before the call after it
# (put_back_session in run.R), as bridge-core's call_env (running/environment.py) does, so that one
# the brick sets, such as TZ, doesn't reach the bricks after it
set_env <- function(names, values) {
  if (length(names) > 0) do.call(Sys.setenv, as.list(stats::setNames(values, names)))
  invisible(NULL)
}

# Puts back every env var as `before`, a named character vector of them, has it
restore_env <- function(before) {
  now <- env_vars()
  added <- setdiff(names(now), names(before))
  if (length(added) > 0) Sys.unsetenv(added)
  changed <- names(before)[is.na(now[names(before)]) | now[names(before)] != before]
  if (length(changed) > 0) do.call(Sys.setenv, as.list(before[changed]))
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
