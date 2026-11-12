# The checker bricks' shared code for the R bridge, as checker.py is the Python bridges'.
# The runner sends this file and its parts with one of two handle() functions after them, whose
# roxygen tags declare the data type a vector declares (r-checker.ts):
#
#   #' @param x <type>
#   #' @return character
#   handle <- function(x) describe(x, "<kind>", "<scalar type>")   what a brick declaring <type> receives
#
#   #' @param d character
#   #' @return <type>
#   handle <- function(d) build(d)                                 a brick returning <type>
#
# describe() writes a value in the language-neutral description that README.md defines, as JSON,
# and build() makes the value a description describes. R holds several kinds of value the same
# way, such as a list and a series with a range index, both a vector, so describe() takes the
# declared kind, and the scalar type it declares, which tells an int held as a double from a float
# and a datetime from a timestamp. A brick sees base R, and the bridge's bit64 and nanotime, which
# hold int64s outside R's integers and times with nanoseconds, so its parts read and write
# JSON themselves.
#
# Its parts are in checker/, and r-checker.ts sends them after this file, in this order:
# - describe.R: describe(), and the JSON of each kind of element;
# - describe-containers.R: the descriptions of the containers;
# - json.R: reading JSON;
# - build.R: build().
