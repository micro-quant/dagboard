# Encoding a table: a data.frame's columns, its rows indexed by the columns its "index" attribute
# names or by its row names, and its columns by their names or the levels of its "columns"
# attribute.

# A data.frame: its columns, after the columns its "index" attribute names, which index its rows,
# or after its own row names. Its columns' index is their names, or the levels its "columns"
# attribute holds, as decode.R gives them, each level's distinct values once, as encoder.py
# encodes a MultiIndex.
encode_dataframe <- function(x, dt) {
  if (!is.data.frame(x)) encode_failure("a table must be a data.frame, not a %s", class(x)[[1]])
  x <- spread_columns(x)
  index <- intersect(attr(x, "index") %||% character(), names(x))
  # by position, since a column name can repeat, and a column can have an index level's name, as
  # set_index(drop = False) gives it
  positions <- setdiff(seq_along(x), index_positions(x, index))
  columns <- names(x)[positions]
  row_types <- dt$rowsIndex %||% list()
  if (length(index) > 1) x <- align_rows(x, index)
  if (length(index) > 0) {
    levels <- if (length(index) == 1) list(x[[index]]) else lapply(index, function(name) unique(x[[name]]))
    rows <- unlist(Map(function(level, name, i) encode_level(level, level_name(name, i, length(index)), row_types[i][[1]]), levels, index, seq_along(index)))
  } else if (.row_names_info(x) > 0) {
    # integers, as R keeps them after subset(), na.omit() or x[order(...), ], as the labels pandas
    # keeps after a filter or a sort, and text for a table's names of its rows
    labels <- attr(x, "row.names")
    rows <- encode_level(if (is.integer(labels)) labels else rownames(x), NULL, row_types[1][[1]])
  } else {
    rows <- encode_range(nrow(x))
  }
  types <- dt$arrays %||% list()
  if (length(types) > 0 && length(types) != length(columns)) {
    encode_failure("the table has %d columns, not the %d its type declares", length(columns), length(types))
  }
  column_levels <- attr(x, "columns")
  has_levels <- length(columns) > 0 && is_column_levels(column_levels, length(columns))
  # each column the wire sends, by its place in columns: those of several levels in the order of
  # their product, NA for a combination the table lacks, which is a column of NaN
  slots <- if (has_levels && length(column_levels) > 1) product_slots(column_levels, "the table's columns repeat a combination of their levels") else seq_along(columns)
  arrays <- vapply(slots, function(i) {
    if (is.na(i)) {
      return(encode_array(rep(NaN, nrow(x)), "FLOAT"))
    }
    column <- x[[positions[[i]]]]
    # a column with no type of its own, empty or all missing, is strings, as encoder.py makes it
    encode_array(column, types[i][[1]] %||% vector_type(column) %||% "STRING")
  }, "")
  cols <- if (length(columns) == 0) {
    character()
  } else if (has_levels) {
    level_names <- names(column_levels) %||% rep("", length(column_levels))
    unlist(Map(function(level, name, i) encode_level(unique(level), level_name(name, i, length(column_levels))), column_levels, level_names, seq_along(column_levels)))
  } else {
    encode_level(columns)
  }
  json_object(dataframe = json_object(
    rowsIndex = encode_index(rows),
    colsIndex = encode_index(cols),
    arrays = json_array(arrays)
  ))
}

# A data.frame with each matrix or data.frame column spread into a column for each of its own, as
# aggregate() gives a matrix column for a function that returns several numbers: the wire's
# columns each hold a value for each row. Each is named as data.frame() names it, the column's name
# and its own column's name or number joined by ".", and a column of one keeps its name, as after
# scale(). The data.frame's other attributes, such as its "index", stay.
spread_columns <- function(x) {
  nested <- vapply(x, function(column) is.data.frame(column) || length(dim(column)) == 2, TRUE)
  if (!any(nested)) {
    return(x)
  }
  columns <- list()
  for (i in seq_along(x)) {
    column <- x[[i]]
    name <- names(x)[[i]]
    if (!nested[[i]]) {
      columns <- c(columns, stats::setNames(list(column), name))
      next
    }
    parts <- if (is.data.frame(column)) as.list(spread_columns(column)) else lapply(seq_len(ncol(column)), function(j) column[, j])
    # one with no columns has nothing to send, as data.frame() leaves it out
    if (length(parts) == 0) next
    own <- if (is.data.frame(column)) names(parts) else colnames(column) %||% seq_along(parts)
    names(parts) <- if (length(parts) == 1) name else paste(name, own, sep = ".")
    columns <- c(columns, parts)
  }
  attrs <- attributes(x)
  attrs$names <- names(columns)
  attributes(columns) <- attrs
  columns
}

# A data.frame whose rows are indexed by several columns, its rows in the order of the product of
# each index column's distinct values, as the wire reads them. A combination it lacks is a
# row of missing values, NaN for doubles as encode_series fills a series; a repeated one is refused.
align_rows <- function(x, index) {
  rows <- product_slots(
    lapply(index, function(name) x[[name]]),
    sprintf("the table's rows repeat a combination of its index %s", paste(index, collapse = ", "))
  )
  if (nrow(x) == length(rows) && identical(rows, seq_along(rows))) {
    return(x)
  }
  aligned <- x[rows, , drop = FALSE]
  product <- level_product(lapply(index, function(name) unique(x[[name]])), index)
  for (name in index) aligned[[name]] <- product[[name]]
  for (i in setdiff(seq_along(x), index_positions(x, index))) {
    column <- aligned[[i]]
    if (is.double(column) && !inherits(column, "integer64") && !inherits(column, c("Date", "POSIXt"))) {
      column[is.na(rows)] <- NaN
      aligned[[i]] <- column
    }
  }
  attr(aligned, "index") <- attr(x, "index")
  attr(aligned, "columns") <- attr(x, "columns")
  rownames(aligned) <- NULL
  aligned
}

# Whether a "columns" attribute holds levels for a data.frame's n columns: a list of vectors,
# each with a value for every column. One a brick's changes to its columns left behind doesn't.
is_column_levels <- function(levels, n) {
  is.list(levels) && length(levels) > 0 && all(vapply(levels, function(level) is.atomic(level) && length(level) == n, TRUE))
}
