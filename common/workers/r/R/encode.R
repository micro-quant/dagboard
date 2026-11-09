# Encoding: the wire_types.Value that a brick's result gives, by the type it declares, as
# bridge-core's encoder.py encodes for Python, written as protojson (json.R). R's own types decide
# where nothing is declared:
#   NULL is none, and a length-one vector a scalar, NA a missing one;
#   numeric, integer, character (and factor), logical, Date and POSIXct vectors are lists, a named
#   one a series indexed by its names, and an array or matrix an ndarray, with bit64's integer64 as
#   ints, nanotime as timestamps, and a difftime or other classed double as its plain numbers;
#   a data.frame is a table, its rows indexed by the columns its "index" attribute names, or by its
#   row names when it has its own, ints when they are, as after subset();
#   a named list is a map, a multimap where a name has several values;
#   raw is bytes, with its "type_ref" attribute, and a condition an error value.
#
# This file holds the scalar types, a value's type where none is declared, and encode_value(), which
# encodes a result by its type. Each of the wire's other shapes is in a file beside it, which loads
# after it (R_FILES in src/bridge.ts) into the same environment:
#   encode-array.R: a column's elements as a wire_types.Array, with its numbers, times and bytes;
#   encode-index.R: an index's ranges and levels, and the order of its levels' product;
#   encode-series.R: a vector, an array or a data.frame as a series;
#   encode-dataframe.R: a data.frame as a table, its rows aligned to its index's product;
#   encode-multimap.R: a named list as a map.

encode_failure <- function(fmt, ...) {
  stop(structure(class = c("mq_encode_error", "error", "condition"), list(message = sprintf(fmt, ...), call = NULL)))
}

# The groups of scalar types that convert to each other, as encoder.py's COMPATIBLE_SCALARS
SCALAR_GROUPS <- c(
  FLOAT = 1, INT = 1, STRING = 2, URL = 2, BOOL = 3,
  TIMESTAMP = 4, DATETIME = 4, DATETIME64 = 4, DATE = 4, EPOCH = 4, ISO8601 = 4, BYTES = 5
)

STRING_TYPES <- c("STRING", "URL", "MARKDOWN", "HTML")

is_time_type <- function(st) st %in% c("TIMESTAMP", "DATETIME", "DATETIME64", "DATE", "EPOCH", "ISO8601")

is_missing_element <- function(e) is.null(e) || (is.atomic(e) && !is.raw(e) && length(e) == 1 && is.na(e))

# A POSIXlt, as strptime() and as.POSIXlt() give, as the POSIXct of its times: R keeps a POSIXlt as
# a list of its fields, which would otherwise be read as a list
as_ct <- function(x) if (inherits(x, "POSIXlt")) as.POSIXct(x) else x

# The scalar type of an R vector's elements, or NULL when it has none, such as an empty list
vector_type <- function(x) {
  if (is.factor(x) || is.character(x)) return("STRING")
  if (inherits(x, "Date")) return("DATE")
  if (inherits(x, "POSIXt") || inherits(x, "nanotime")) return("TIMESTAMP")
  if (inherits(x, "integer64")) return("INT")
  if (is.raw(x)) return("BYTES")
  if (is.logical(x)) return(if (length(x) > 0 && all(is.na(x))) NULL else "BOOL")
  if (is.integer(x)) return("INT")
  if (is.double(x)) return("FLOAT")
  if (is.list(x)) {
    x <- lapply(x, as_ct)
    present <- x[!vapply(x, is_missing_element, TRUE)]
    types <- unique(unlist(lapply(present, function(e) {
      if (!is.atomic(e) || (length(e) != 1 && !is.raw(e))) {
        encode_failure("a list's elements must be scalars, not a %s of length %d", class(e)[[1]], length(e))
      }
      vector_type(e)
    })))
    # ints and floats are floats, as encoder.py's infer_array_type types them, and combine() makes them
    if (setequal(types, c("INT", "FLOAT"))) types <- "FLOAT"
    if (length(types) > 1) encode_failure("a list mixes %s", paste(tolower(types), collapse = " and "))
    return(if (length(types) == 1) types else NULL)
  }
  encode_failure("can't encode a %s", class(x)[[1]])
}

# A list of scalars as one vector, NA where an element is missing. Numbers of R's several types are
# made one: doubles where any is a double, as vector_type() types them, and else bit64's integer64
# where any is one, which holds each int exactly.
combine <- function(elements) {
  elements <- lapply(elements, function(e) if (is.factor(e)) as.character(e) else as_ct(e))
  missing <- vapply(elements, is_missing_element, TRUE)
  if (all(missing)) {
    return(rep(NA, length(elements)))
  }
  types <- vapply(elements[!missing], function(e) vector_type(e) %||% "", "")
  if (all(types %in% c("INT", "FLOAT"))) {
    as_number <- if (any(types == "FLOAT")) as.double else if (any(vapply(elements[!missing], bit64::is.integer64, TRUE))) bit64::as.integer64 else identity
    elements[!missing] <- lapply(elements[!missing], as_number)
  }
  out <- elements[!missing][[1]][rep(NA_integer_, length(elements))]
  for (i in which(!missing)) out[i] <- elements[[i]]
  out
}

# x as a vector of the declared scalar type st, when its own type converts to it: a list of raws
# for bytes, and an atomic vector otherwise
as_scalar_type <- function(x, st) {
  have <- vector_type(x)
  if (identical(have, "BYTES") || identical(st, "BYTES")) {
    if (!is.null(have) && have != "BYTES") encode_failure("type %s instead of expected type BYTES", have)
    return(if (is.raw(x)) list(x) else x)
  }
  if (is.list(x)) x <- combine(x)
  if (is.factor(x)) x <- as.character(x)
  if (is.null(have) || is.null(st)) {
    return(x)
  }
  group <- SCALAR_GROUPS[st]
  if (!is.na(group) && !is.na(SCALAR_GROUPS[have]) && group != SCALAR_GROUPS[[have]]) {
    encode_failure("type %s instead of expected type %s", have, st)
  }
  if (st == "INT" && is.double(x) && !inherits(x, "integer64")) {
    bad <- !is.na(x) & (!is.finite(x) | x != floor(x))
    if (any(bad)) encode_failure("type FLOAT instead of expected type INT: %s isn't whole", format(x[bad][[1]]))
  }
  if (st == "FLOAT" && (is.integer(x) || inherits(x, "integer64"))) x <- as.double(x)
  x
}

# A wire_types.Scalar, or none for a missing one
encode_scalar <- function(x, st = NULL) {
  if (is.list(x) && !is.raw(x) && length(x) == 1) x <- x[[1]]
  if (length(x) != 1 && !is.raw(x)) encode_failure("a scalar must have one element, not %d", length(x))
  st <- st %||% vector_type(x)
  x <- as_scalar_type(x, st)
  if (is.null(st) || (!is.list(x) && is.na(x) && !is.nan(x))) {
    return(json_object(none = "{}"))
  }
  field <- if (st == "FLOAT") {
    json_object(float = json_double(x))
  } else if (st == "INT") {
    json_object(int = encode_ints(x, FALSE))
  } else if (st %in% STRING_TYPES) {
    json_object(string = json_string(x))
  } else if (st == "BOOL") {
    json_object(bool = json_bool(x))
  } else if (is_time_type(st)) {
    time <- time_parts(x)
    json_object(timestamp = json_timestamp(time$seconds, time$nanos))
  } else {
    json_object(bytes = encode_bytes(x[[1]]))
  }
  json_object(scalar = field)
}

# The type R's own types give x, where none is declared
infer_type <- function(x) {
  if (is.data.frame(x)) return(list(dataframe = list()))
  if (is.list(x) && !is.null(names(x))) return(list(multimap = list()))
  if (!is.atomic(x) && !is.list(x)) encode_failure("can't encode a %s", class(x)[[1]])
  if (length(dim(x)) > 1) return(list(series = list(container = "NDARRAY")))
  if (!is.null(names(x))) return(list(series = list(container = "SERIES")))
  if (length(x) == 1 && !is.list(x) || is.raw(x)) return(list(scalar = NULL))
  list(series = list(container = "LIST"))
}

# A wire_types.Value, by the declared type, or by x's own
encode_value <- function(x, type = NULL) {
  if (is.null(x)) {
    return(json_object(none = "{}"))
  }
  x <- as_ct(x)
  if (inherits(x, "condition")) {
    return(json_object(error = json_object(code = json_string("INTERNAL"), message = json_string(conditionMessage(x)))))
  }
  type <- type %||% infer_type(x)
  switch(names(type)[[1]],
    scalar = encode_scalar(x, type$scalar),
    series = encode_series(x, type$series),
    dataframe = encode_dataframe(x, type$dataframe),
    multimap = encode_multimap(x, type$multimap),
    none = json_object(none = "{}"),
    encode_failure("can't encode a %s as %s", class(x)[[1]], names(type)[[1]])
  )
}
