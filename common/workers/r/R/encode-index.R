# Encoding an index, a series' or a table's: its dimensions, each a range or a level's values, and
# for several levels, which item has each combination of their values in the order of their
# product, as the wire reads them.

# A dimension of an index: a range, or a level's values
encode_range <- function(n) if (n == 0) "{}" else json_object(size = as.character(n))

encode_level <- function(values, name = NULL, st = NULL) {
  json_object(
    name = if (!is.null(name) && name != "") json_string(name),
    values = encode_array(values, st),
    size = if (length(values) > 0) as.character(length(values))
  )
}

# An index level's name on the wire, from its column's name: none for the name decode.R gives an
# unnamed level, as pandas' reset_index() names it: index alone, and level_<i> among several
level_name <- function(name, i, n) {
  if (name == (if (n == 1) "index" else paste0("level_", i - 1))) NULL else name
}

encode_index <- function(dimensions) json_object(dimensions = json_array(dimensions))

# For each combination of the levels' distinct values, in the order of their product, the position
# of the item that has it, or NA when none has. Each level is a vector over the same items. Items
# that repeat a combination are refused, with the message failure.
product_slots <- function(levels, failure) {
  distinct <- lapply(levels, unique)
  sizes <- vapply(distinct, length, 1)
  position <- rep(1, length(levels[[1]]))
  for (i in seq_along(levels)) position <- position + (match(levels[[i]], distinct[[i]]) - 1) * prod(sizes[-seq_len(i)])
  if (anyDuplicated(position)) encode_failure("%s", failure)
  match(seq_len(prod(sizes)), position)
}

# Where the columns that index a data.frame's rows are: the first column of each name, as decode.R
# puts the index's levels before the columns, so a later column of the same name is a column
index_positions <- function(x, index) match(index, names(x))
