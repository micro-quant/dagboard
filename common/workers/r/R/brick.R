# A brick's code, loaded for a call (run.R): its top level run in an environment of its own, its
# entry point and its roxygen tags (types.R), and its inputs' types and defaults, which describe()
# and compute() both read.

# The function a brick's file defines, as Python's bricks define handle()
ENTRY_POINT <- "handle"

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

# The type compute() decodes an input's value as: its tag's, or for a scalar the brick has no tag
# for, the type its default gives, as describe() declares the input, so that the brick gets what
# its metadata says, as runner.py decodes a Python input by its default's type: a Date, not a
# POSIXct, for a default of as.Date("2024-01-01"), and a double for a default of 2
input_type <- function(brick, types, name, value) {
  type <- types[[name]]
  if (!is.null(type) || !identical(value$kind, "scalar")) {
    return(type)
  }
  default <- default_of(brick, name)
  # a default with no type, such as a function, leaves the input's type unknown
  if (length(default) == 1) tryCatch(inferred_type(default[[1]]), error = function(e) NULL)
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
