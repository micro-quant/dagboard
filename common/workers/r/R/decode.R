# Decoding: what a brick receives for a wire_types.Value, by the type it declares, as bridge-core's
# encoder.py decodes for Python. The host gives R each value as columns (src/wire.ts): R doesn't
# read protobuf. A value is a list with its kind, and a column a list with its type and values, NA
# for a missing element:
#   list(kind = "none")
#   list(kind = "scalar", values = <column of one>)
#   list(kind = "series", values = <column>, index = list(<level>, ...))
#   list(kind = "dataframe", rows = list(<level>, ...), cols = list(<level>, ...), arrays = list(<column>, ...))
#   list(kind = "multimap", names = <character>, values = <column>)
#   list(kind = "error", code = <character>, message = <character>)
# A column is list(type, values), with nanos for times and refs for bytes, and floats as their
# doubles' bytes, with the positions of the missing ones. A level of an index is list(name, size,
# values = <column or NULL>), a range from 0 when it has no values.

decode_value <- function(v, type = NULL) {
  switch(v$kind,
    none = NULL,
    scalar = {
      x <- decode_column(v$values, type$scalar)
      # a scalar's bytes are a raw vector, not a list of one
      if (is.list(x)) x[[1]] else x
    },
    series = decode_series(v, type$series),
    dataframe = decode_dataframe(v, type$dataframe),
    multimap = decode_multimap(v, type$multimap),
    error = stop("an error value can't be a brick's input", call. = FALSE),
    stop(sprintf("can't decode a value of kind %s", v$kind), call. = FALSE)
  )
}

# The empty vector a column of the declared scalar type gives
empty_of <- function(st) {
  if (is.null(st)) {
    return(logical())
  }
  switch(st,
    FLOAT = , EPOCH = double(),
    INT = integer(),
    STRING = , URL = , MARKDOWN = , HTML = , ISO8601 = character(),
    BOOL = logical(),
    DATE = structure(double(), class = "Date"),
    BYTES = list(),
    .POSIXct(double(), tz = "UTC")
  )
}

# A column's values as an R vector: by the wire's type, with numbers and times as the declared type
# asks. The engines let an int and a float through as one group, so a column declared numeric can
# come as ints, and one declared integer as floats; each is read as declared where that holds the
# values, as encoder.py's read_scalar_type does: ints as doubles, and floats as integers when each
# is whole. An R integer declared numeric would overflow to NA in arithmetic past 2^31.
decode_column <- function(c, st = NULL) {
  values <- wire_column(c, st)
  if (identical(st, "FLOAT") && (is.integer(values) || bit64::is.integer64(values))) {
    return(as.double(values))
  }
  if (identical(st, "INT") && c$type == "float") {
    return(whole_numbers(values))
  }
  values
}

# Doubles that are each whole, or NA, as R's integers, or bit64's integer64 past their range, as
# decode_ints reads such ints; any other doubles as they are
whole_numbers <- function(values) {
  present <- values[!is.na(values)]
  if (!all(is.finite(present) & present == trunc(present) & abs(present) < 2^63)) {
    return(values)
  }
  if (all(abs(present) <= .Machine$integer.max)) as.integer(values) else bit64::as.integer64(values)
}

# A column's values by the wire's type, with times as the declared type asks
wire_column <- function(c, st = NULL) {
  switch(c$type,
    empty = empty_of(st),
    float = {
      values <- readBin(c$values, "double", n = length(c$values) %/% 8, size = 8, endian = "little")
      values[c$missing] <- NA
      values
    },
    int = decode_ints(c$values),
    string = as.character(c$values),
    bool = as.logical(c$values),
    timestamp = decode_times(c$values, c$nanos, st),
    # a missing file is NULL, as a Python brick gets None
    bytes = Map(function(value, ref) if (is.null(value)) NULL else structure(value, type_ref = ref), c$values, c$refs),
    stop(sprintf("can't decode a column of type %s", c$type), call. = FALSE)
  )
}

# int64s: R's integers, or bit64's integer64 when the host sent their decimal strings, since one is
# outside R's integers (wire.ts). integer64's NA is int64's smallest, so a column that holds that
# one is doubles instead, which hold it, and the others exactly up to 2^53.
decode_ints <- function(values) {
  if (!is.character(values)) {
    return(values)
  }
  wide <- suppressWarnings(bit64::as.integer64(values))
  if (any(is.na(wide) & !is.na(values))) as.double(values) else wide
}

# Times as the declared type asks: a POSIXct holds a time of today to about a microsecond, so an
# instant with nanoseconds, a TIMESTAMP or a DATETIME64, is a nanotime, nanoseconds since 1970 in
# an integer64, when one of them has nanoseconds a POSIXct can't hold
decode_times <- function(seconds, nanos, st) {
  seconds <- as.double(seconds)
  nanos <- as.double(nanos)
  st <- st %||% "TIMESTAMP"
  if (st %in% c("TIMESTAMP", "DATETIME64") && any(nanos %% 1000 != 0, na.rm = TRUE)) {
    total <- bit64::as.integer64(seconds) * bit64::as.integer64(1000000000L) + bit64::as.integer64(nanos)
    return(nanotime::as.nanotime(total))
  }
  switch(st,
    DATE = structure(floor(seconds / 86400), class = "Date"),
    EPOCH = seconds + nanos / 1e9,
    ISO8601 = rfc3339(seconds, nanos),
    .POSIXct(seconds + nanos / 1e9, tz = "UTC")
  )
}

# A level of an index: its values, or its positions from 0 for a range, as pandas labels a level of
# a MultiIndex that has no values of its own, such as an ndarray's dimensions
decode_level <- function(level, st = NULL) {
  if (is.null(level$values)) seq_len(as.integer(level$size)) - 1L else decode_column(level$values, st)
}

# The levels' full product, in C order, as a data.frame's columns: wire_types holds each level's
# distinct values once, and a Series' values over every combination of them (encoder.py)
level_product <- function(levels, names) {
  sizes <- vapply(levels, length, 1L)
  total <- prod(sizes)
  columns <- list()
  for (i in seq_along(levels)) {
    inner <- prod(sizes[-seq_len(i)])
    columns[[names[[i]]]] <- rep(rep(levels[[i]], each = inner), length.out = total)
  }
  columns
}

# The names of a data.frame's columns for its index levels, as pandas' reset_index() names them
index_names <- function(levels) {
  names <- vapply(levels, function(level) level$name %||% "", "")
  blank <- names == ""
  names[blank] <- if (length(levels) == 1) "index" else paste0("level_", which(blank) - 1)
  names
}

is_range <- function(levels) {
  length(levels) == 0 || (length(levels) == 1 && is.null(levels[[1]]$values))
}

# A data.frame of columns, keeping a list column, such as one of files' bytes, as one column:
# as.data.frame() would spread a list into a column for each of its elements
frame_of <- function(columns) {
  df <- as.data.frame(lapply(columns, function(c) if (is.list(c)) seq_along(c) else c), stringsAsFactors = FALSE, optional = TRUE)
  for (i in which(vapply(columns, is.list, TRUE))) df[[i]] <- columns[[i]]
  df
}

# Values in C order, as the wire holds an ndarray's, as an array of these sizes, which R holds in
# column-major order. Each element is taken from its place, so that the values keep their class,
# as a POSIXct, a Date or an integer64 has it: array() drops it, which would give the times'
# seconds or the dates' days as plain numbers, and send such an array back as floats.
shaped <- function(values, sizes) {
  places <- aperm(array(seq_along(values), dim = rev(sizes)))
  out <- values[as.vector(places)]
  dim(out) <- sizes
  out
}

# A series: a vector, its names a single unnamed index of strings. A series with any other index
# is a data.frame of its index levels and its values, the levels named in its "index" attribute.
decode_series <- function(v, st) {
  container <- st$container %||% "SERIES"
  values <- decode_column(v$values, st$values)
  levels <- v$index
  if (container == "LIST") {
    return(values)
  }
  if (container == "NDARRAY") {
    sizes <- vapply(levels, function(level) as.integer(level$size), 1L)
    if (length(sizes) == 0) {
      return(values)
    }
    return(shaped(values, sizes))
  }
  if (is_range(levels)) {
    return(values)
  }
  index_types <- st$index %||% list()
  decoded <- Map(function(level, i) decode_level(level, index_types[i][[1]]), levels, seq_along(levels))
  if (length(levels) == 1 && is.character(decoded[[1]]) && (levels[[1]]$name %||% "") == "") {
    names(values) <- decoded[[1]]
    return(values)
  }
  index <- index_names(levels)
  # appended, so that a level named "value", as value_counts() names one, stays a column of its own
  columns <- c(level_product(decoded, index), list(value = values))
  df <- frame_of(columns)
  attr(df, "index") <- index
  df
}

# A data.frame: its columns, named by the columns' index, after the levels of its rows' index when
# that isn't a range, which its "index" attribute names. A column index of several levels names
# each column with its levels' values joined by ".", and its "columns" attribute holds the levels,
# a vector of each column's value for each, named as the rows' levels are.
decode_dataframe <- function(v, dt) {
  arrays <- Map(function(a, i) decode_column(a, dt$arrays[i][[1]]), v$arrays, seq_along(v$arrays))
  cols <- v$cols
  column_levels <- NULL
  if (is_range(cols)) {
    names(arrays) <- as.character(seq_along(arrays) - 1)
  } else {
    labels <- lapply(cols, decode_level)
    product <- level_product(labels, seq_along(labels))
    names(arrays) <- do.call(paste, c(lapply(product, as.character), sep = "."))
    # a column index of several levels: each column's value of each level, which
    # encode-dataframe.R reads
    if (length(cols) > 1) {
      column_levels <- unname(product)
      names(column_levels) <- index_names(cols)
    }
  }
  rows <- v$rows
  index <- character()
  if (!is_range(rows)) {
    row_types <- dt$rowsIndex %||% list()
    levels <- Map(function(level, i) decode_level(level, row_types[i][[1]]), rows, seq_along(rows))
    index <- index_names(rows)
    arrays <- c(level_product(levels, index), arrays)
  }
  df <- frame_of(arrays)
  if (length(arrays) == 0 && length(rows) == 1) {
    df <- data.frame(row.names = seq_len(rows[[1]]$size))
  }
  if (length(index) > 0) attr(df, "index") <- index
  if (!is.null(column_levels)) attr(df, "columns") <- column_levels
  df
}

# A map: a named list, one value for each name; a multimap's values for each name in a vector, as a
# map's are too when a name repeats, as in a Python dict of lists, so that none is lost; and an
# ordered multimap's pairs as a list that repeats the names
decode_multimap <- function(v, mt) {
  container <- mt$container %||% "MAP"
  values <- decode_column(v$values, mt$values)
  names <- as.character(v$names)
  if (container == "ORDEREDMULTIMAP") {
    out <- lapply(seq_along(names), function(i) values[[i]])
    names(out) <- names
    return(out)
  }
  keys <- unique(names)
  if (container == "MULTIMAP" || length(keys) < length(names)) {
    out <- lapply(keys, function(key) values[names == key])
  } else {
    out <- lapply(seq_along(names), function(i) values[[i]])
  }
  names(out) <- keys
  out
}
