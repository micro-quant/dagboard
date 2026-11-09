# Encoding a map: a named list's names and values, a multimap where a name has several values, and
# an empty map of the declared type.

# A map: a named list's names and values, in order, a name once for each of its values, so that a
# multimap's values are vectors and an ordered multimap's names repeat
encode_multimap <- function(x, mt) {
  if (!is.data.frame(x) && length(x) == 0) {
    return(empty_multimap(mt$values))
  }
  if (is.data.frame(x) || is.null(names(x)) || any(names(x) == "")) {
    encode_failure("a map must be a named list, not a %s", if (is.data.frame(x)) "data.frame" else "list without names")
  }
  elements <- if (is.list(x)) unname(x) else as.list(unname(x))
  counts <- vapply(elements, function(v) if (is.raw(v)) 1L else length(v), 1L)
  keys <- rep(names(x), counts)
  values <- do.call(c, lapply(elements, function(v) if (is.raw(v)) list(v) else as.list(v)))
  if (length(values) == 0) {
    return(empty_multimap(mt$values))
  }
  parts <- array_parts(values, mt$values)
  if (is.null(parts)) {
    return("{}")
  }
  # maps hold floats, never doubles
  field <- if (parts$field == "doubles") "floats" else parts$field
  # only a number (NaN) or a date (no value) can stand for a missing value in a map: another type's
  # would arrive as "", 0 or FALSE, so it's refused, as encoder.py refuses such a dict
  if (any(parts$missing) && !(field %in% c("floats", "timestamps"))) {
    kind <- c(strings = "text", ints = "integer", bools = "logical", bytes = "raw")[[field]]
    encode_failure("a map of %s values with NA among them, which only a map of numbers or dates can hold", kind)
  }
  # a map has no null mask: a missing date goes with no value, as the client sends a row whose date
  # is left empty, which the bridges and the client read back as missing, not 1970-01-01
  values <- paste0(",\"value\":", parts$items)
  if (field == "timestamps") values[parts$missing] <- ""
  items <- paste0("{\"name\":", json_string(keys), values, "}")
  json_object(multimap = json_field(field, json_object(items = json_array(items))))
}

# An empty map, of the values declared or of strings, so that the next brick gets an empty map
# rather than no value at all, as encoder.py sends an empty dict
empty_multimap <- function(st) {
  field <- array_parts(list(), st %||% "STRING")$field
  json_object(multimap = json_field(field, "{}"))
}
