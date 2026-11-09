# Encoding a series: a vector, indexed by its names, an array or a matrix as an ndarray, in C order,
# or a data.frame whose last column holds the values of the index its other columns give.

# A vector, an array's elements in C order. A 1-d array, such as table() or tapply() gives, keeps
# its dimnames as its names.
flatten <- function(x) {
  if (length(dim(x)) > 1) {
    flat <- aperm(x)
    attributes(flat) <- NULL
    return(structure(flat, class = oldClass(x), tzone = attr(x, "tzone")))
  }
  if (!is.null(dim(x))) {
    labels <- dimnames(x)[[1]]
    dim(x) <- NULL
    names(x) <- labels
  }
  x
}

# The name of a 1-d array's dimnames, as table(g = ...) gives it, or NULL
dimnames_name <- function(x) {
  if (length(dim(x)) == 1 && !is.null(names(dimnames(x)))) names(dimnames(x))[[1]]
}

# A series: a vector, indexed by its names, or a data.frame, indexed by the columns its "index"
# attribute names, or by all but its last, which holds the values
encode_series <- function(x, st) {
  container <- st$container %||% "SERIES"
  if (is.data.frame(x) && container %in% c("LIST", "NDARRAY")) {
    encode_failure("a %s must be a vector, not a data.frame", tolower(container))
  }
  if (is.list(x) && !is.data.frame(x) && !is.null(names(x))) {
    encode_failure("a %s must be a vector or an unnamed list, not a named list", tolower(container))
  }
  if (container == "LIST") {
    return(json_object(series = json_object(values = encode_array(unname(flatten(x)), st$values))))
  }
  if (container == "NDARRAY") {
    sizes <- dim(x) %||% length(x)
    dims <- vapply(sizes, function(n) json_object(size = as.character(n)), "")
    return(json_object(series = json_object(index = encode_index(dims), values = encode_array(unname(flatten(x)), st$values))))
  }
  index_types <- st$index %||% list()
  if (!is.data.frame(x)) {
    label <- dimnames_name(x)
    x <- flatten(x)
    dim <- if (is.null(names(x))) encode_range(length(x)) else encode_level(names(x), label, index_types[1][[1]])
    return(json_object(series = json_object(index = encode_index(dim), values = encode_array(unname(x), st$values))))
  }
  index <- attr(x, "index") %||% names(x)[-ncol(x)]
  # by position, since the values' column may have an index level's name, as value_counts() gives it
  value_column <- setdiff(seq_along(x), index_positions(x, index))
  if (length(value_column) != 1 || length(index) == 0 || !all(index %in% names(x))) {
    encode_failure("a series as a data.frame has its index, then one column of values")
  }
  # a matrix or data.frame column, as aggregate() or scale() gives, spread as a table's columns are:
  # one column holds a value for each label, and several would send more values than labels
  parts <- spread_columns(x[value_column])
  if (length(parts) != 1) {
    encode_failure("a series as a data.frame has one column of values, and its column %s holds %d", names(x)[[value_column]], length(parts))
  }
  values <- parts[[1]]
  if (length(index) == 1) {
    levels <- list(x[[index]])
  } else {
    # its values over every combination of the levels' values, as align_series_index does in
    # encoder.py
    levels <- lapply(index, function(name) unique(x[[name]]))
    keys <- do.call(paste, c(lapply(index, function(name) as.character(x[[name]])), sep = "\r"))
    product <- level_product(levels, seq_along(levels))
    values <- values[match(do.call(paste, c(lapply(product, as.character), sep = "\r")), keys)]
    if (is.double(values) && !inherits(values, "integer64")) values[is.na(values)] <- NaN
  }
  dims <- unlist(Map(function(level, name, i) encode_level(level, level_name(name, i, length(index)), index_types[i][[1]]), levels, index, seq_along(index)))
  json_object(series = json_object(index = encode_index(dims), values = encode_array(values, st$values)))
}
