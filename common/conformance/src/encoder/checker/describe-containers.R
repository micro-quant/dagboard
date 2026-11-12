# checker.R's second part: the descriptions of the containers, whose elements describe.R writes.

.ndarray <- function(x, type) {
  shape <- dim(x) %||% length(x)
  flat <- if (length(shape) > 1) as.vector(aperm(x)) else as.vector(x)
  .with_kind("ndarray", sub("^\\{", paste0("{\"shape\":", .array(shape), ","), .elements(flat, type)))
}

# An index level's description: a column of a data.frame, unnamed when its name is the one
# decode.R gives an unnamed level, as pandas' reset_index() does
.level <- function(values, name, i, n) {
  unnamed <- name == (if (n == 1) "index" else paste0("level_", i - 1))
  body <- .elements(values)
  if (unnamed) body else sub("^\\{", paste0("{\"name\":", .string(name), ","), body)
}

.levels <- function(df, index) {
  .array(vapply(seq_along(index), function(i) .level(df[[index[[i]]]], index[[i]], i, length(index)), ""))
}

.series <- function(x, type) {
  if (is.data.frame(x)) {
    index <- attr(x, "index") %||% names(x)[-ncol(x)]
    values <- x[[setdiff(names(x), index)]]
    levels <- .levels(x, index)
  } else if (!is.null(names(x))) {
    values <- unname(x)
    levels <- .array(.elements(names(x)))
  } else {
    values <- x
    levels <- .array(.object(range = length(x)))
  }
  .with_kind("series", sub("^\\{", paste0("{\"index\":", levels, ","), .elements(values, type)))
}

.dataframe <- function(x) {
  index <- intersect(attr(x, "index") %||% character(), names(x))
  # by position, since a column name can repeat
  positions <- which(!(names(x) %in% index))
  columns <- names(x)[positions]
  rows <- if (length(index) > 0) {
    .levels(x, index)
  } else if (.row_names_info(x) > 0) {
    .array(.elements(rownames(x)))
  } else {
    .array(.object(range = nrow(x)))
  }
  levels <- attr(x, "columns")
  cols <- if (length(columns) == 0) {
    .object(range = 0)
  } else if (is.list(levels) && length(levels) > 0 && all(lengths(levels) == length(columns))) {
    # a column index of several levels, which decode.R keeps in the "columns" attribute
    names <- names(levels) %||% rep("", length(levels))
    vapply(seq_along(levels), function(i) .level(levels[[i]], names[[i]], i, length(levels)), "")
  } else {
    .elements(columns)
  }
  .object(
    kind = .string("dataframe"),
    index = rows,
    columns = .array(cols),
    arrays = .array(vapply(positions, function(i) .elements(x[[i]]), "", USE.NAMES = FALSE))
  )
}

.common_dtype <- function(elements, type) {
  dtypes <- unique(vapply(elements, function(e) .dtype(e, type), ""))
  dtypes <- setdiff(dtypes, "object")
  if (length(dtypes) == 1) dtypes else "object"
}

.map <- function(x, kind, type) {
  elements <- unname(as.list(x))
  dtype <- .common_dtype(elements, type)
  items <- vapply(seq_along(elements), function(i) {
    .array(c(.string(names(x)[[i]]), .values(elements[[i]], dtype)))
  }, "")
  .object(kind = .string(kind), dtype = .string(dtype), items = .array(items))
}

.multimap <- function(x, type) {
  elements <- unname(as.list(x))
  dtype <- .common_dtype(elements, type)
  items <- vapply(seq_along(elements), function(i) {
    .array(c(.string(names(x)[[i]]), .array(.values(elements[[i]], dtype))))
  }, "")
  .object(kind = .string("multimap"), dtype = .string(dtype), items = .array(items))
}
