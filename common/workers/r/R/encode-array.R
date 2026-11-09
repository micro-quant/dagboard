# Encoding a column's elements as a wire_types.Array, the oneof field of their scalar type with its
# null mask: doubles as floats when float32 holds them, int64s, times as their seconds and
# nanoseconds since 1970, and bytes with their type_ref. encode.R says which type a vector has.

# A column's elements as a wire_types.Array's parts: the oneof's field, each item's protojson, and
# which items are missing. NULL when there's nothing to encode, a vector with no type, such as an
# empty list; an empty vector of a type has its field with no items, as encoder.py sends it.
array_parts <- function(x, st = NULL) {
  st <- st %||% vector_type(x)
  x <- as_scalar_type(x, st)
  if (is.null(st)) {
    return(NULL)
  }
  if (length(x) == 0) {
    field <- if (st == "FLOAT") "floats" else if (st == "INT") "ints" else if (st %in% STRING_TYPES) "strings" else if (st == "BOOL") "bools" else if (is_time_type(st)) "timestamps" else "bytes"
    return(list(field = field, items = character(), missing = logical()))
  }
  missing <- if (is.list(x)) vapply(x, is_missing_element, TRUE) else is.na(x) & !(is.double(x) & is.nan(x))
  if (st == "FLOAT") {
    # a classed double, such as a difftime or an I() vector, goes as its plain numbers, in its units
    x <- as.double(unclass(x))
    x[missing] <- NaN
    list(field = if (fits_float32(x)) "floats" else "doubles", items = json_double(x), missing = missing)
  } else if (st == "INT") {
    list(field = "ints", items = encode_ints(x, missing), missing = missing)
  } else if (st %in% STRING_TYPES) {
    x[missing] <- ""
    list(field = "strings", items = json_string(x), missing = missing)
  } else if (st == "BOOL") {
    x[missing] <- FALSE
    list(field = "bools", items = json_bool(x), missing = missing)
  } else if (is_time_type(st)) {
    time <- time_parts(x)
    time$seconds[missing] <- 0
    if (!is.null(time$nanos)) time$nanos[missing] <- 0
    list(field = "timestamps", items = json_timestamp(time$seconds, time$nanos), missing = missing)
  } else if (st == "BYTES") {
    list(field = "bytes", items = vapply(seq_along(x), function(i) if (missing[[i]]) "{}" else encode_bytes(x[[i]]), ""), missing = missing)
  } else {
    encode_failure("can't encode a %s as %s", class(x)[[1]], st)
  }
}

# An object with a field whose name is in a variable
json_field <- function(name, value) paste0("{", json_string(name), ":", value, "}")

# A wire_types.Array, with its null mask. Elements that are all missing, with no type of their own,
# such as NA or a list of NULLs, are strings, every one masked, as encoder.py sends them.
encode_array <- function(x, st = NULL) {
  if (is.null(st) && length(x) > 0 && is.null(vector_type(x))) st <- "STRING"
  parts <- array_parts(x, st)
  if (is.null(parts)) {
    return("{}")
  }
  values <- json_field(parts$field, json_object(items = json_array(parts$items)))
  if (!any(parts$missing)) {
    return(values)
  }
  masked <- paste0("\"", which(parts$missing) - 1, "\":\"NULL\"")
  paste0(substr(values, 1, nchar(values) - 1), ",\"masked\":{", paste(masked, collapse = ","), "}}")
}

# Whether every finite double has a float32 equal, so that floats hold them, as encode_floats
# chooses in encoder.py
fits_float32 <- function(x) {
  finite <- x[is.finite(x)]
  if (length(finite) == 0) {
    return(TRUE)
  }
  rounded <- readBin(writeBin(finite, raw(), size = 4), "double", size = 4, n = length(finite))
  all(rounded == finite)
}

# int64s: R's integers, bit64's integer64, and whole doubles, which hold an int64 exactly up to
# 2^53
encode_ints <- function(x, missing) {
  if (is.double(x) && !inherits(x, "integer64")) {
    outside <- !missing & (x >= 2^63 | x < -2^63)
    if (any(outside)) encode_failure("%s is outside an int64", sprintf("%.0f", x[outside][[1]]))
  }
  x[missing] <- 0L
  json_int64(x)
}

# A time as json_timestamp() takes it: its seconds since 1970, and for a nanotime its whole seconds
# and the nanoseconds past them, which a double can't hold
time_parts <- function(x) {
  if (!inherits(x, "nanotime")) {
    return(list(seconds = time_seconds(x), nanos = NULL))
  }
  ns <- bit64::as.integer64(x)
  billion <- bit64::as.integer64(1000000000L)
  seconds <- ns %/% billion
  list(seconds = as.double(seconds), nanos = as.double(ns - seconds * billion))
}

# A time's seconds since 1970, as a double
time_seconds <- function(x) {
  if (inherits(x, "Date")) {
    return(as.double(unclass(x)) * 86400)
  }
  if (inherits(x, "POSIXlt")) {
    x <- as.POSIXct(x)
  }
  if (inherits(x, "POSIXct")) {
    return(as.double(unclass(x)))
  }
  if (inherits(x, "nanotime")) {
    return(as.double(bit64::as.integer64(x)) / 1e9)
  }
  encode_failure("a %s isn't a time", class(x)[[1]])
}

encode_bytes <- function(b) {
  json_object(typeRef = json_string(attr(b, "type_ref") %||% ""), value = json_base64(b))
}
