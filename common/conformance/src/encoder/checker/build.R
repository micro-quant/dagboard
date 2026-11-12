# checker.R's last part: build(), which makes the value a description describes, read by json.R.

# Building

build <- function(text) .build(.json_parse(text))

.build <- function(d) {
  switch(d$kind,
    list = .vector(d$values, d$dtype),
    ndarray = {
      values <- .vector(d$values, d$dtype)
      shape <- as.integer(unlist(d$shape))
      if (length(shape) > 1) aperm(array(values, dim = rev(shape))) else array(values, dim = shape)
    },
    series = .build_series(d),
    dataframe = .build_dataframe(d),
    map = , orderedmap = , pairs = {
      out <- lapply(d$items, function(item) .vector(list(item[[2]]), d$dtype))
      out <- lapply(out, function(v) if (is.list(v) && length(v) == 1) v[[1]] else v)
      names(out) <- vapply(d$items, function(item) item[[1]], "")
      out
    },
    multimap = {
      out <- lapply(d$items, function(item) .vector(item[[2]], d$dtype))
      names(out) <- vapply(d$items, function(item) item[[1]], "")
      out
    },
    .build_scalar(d)
  )
}

.FLOATS <- c("NaN" = NaN, "Infinity" = Inf, "-Infinity" = -Inf, "-0" = -0)

# A time's whole seconds since 1970 and the nanoseconds past them
.parse_time <- function(s) {
  m <- regmatches(s, regexec("^(\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d)(\\.\\d+)?(Z|[+-]\\d\\d:\\d\\d)?$", s))[[1]]
  seconds <- as.double(as.POSIXct(m[[2]], format = "%Y-%m-%dT%H:%M:%S", tz = "UTC"))
  nanos <- if (m[[3]] == "") 0 else as.double(substr(paste0(substring(m[[3]], 2), "000000000"), 1, 9))
  zone <- m[[4]]
  if (zone != "" && zone != "Z") {
    sign <- if (startsWith(zone, "-")) -1 else 1
    seconds <- seconds - sign * (as.double(substr(zone, 2, 3)) * 3600 + as.double(substr(zone, 5, 6)) * 60)
  }
  c(seconds, nanos)
}

# Times as a POSIXct, or as a nanotime when one has nanoseconds a POSIXct can't hold, as decode.R
# gives them
.times <- function(values) {
  parts <- vapply(values, function(v) if (is.null(v)) c(NA_real_, 0) else .parse_time(v), c(0, 0))
  seconds <- parts[1, ]
  nanos <- parts[2, ]
  if (any(nanos %% 1000 != 0, na.rm = TRUE)) {
    billion <- bit64::as.integer64(1000000000L)
    return(nanotime::as.nanotime(bit64::as.integer64(seconds) * billion + bit64::as.integer64(nanos)))
  }
  .POSIXct(seconds + nanos / 1e9, tz = "UTC")
}

# int64s as R's integers when each fits one, as bit64's integer64 when each fits one, and as doubles
# otherwise, the nearest R has to an int outside int64. integer64's NA is int64's smallest, which
# isn't one.
.ints <- function(values) {
  text <- vapply(values, function(v) if (is.null(v)) NA_character_ else as.character(v), "")
  numbers <- as.double(text)
  if (all(is.na(numbers) | abs(numbers) <= .Machine$integer.max)) {
    return(as.integer(numbers))
  }
  wide <- suppressWarnings(bit64::as.integer64(text))
  if (any(is.na(wide) & !is.na(text))) numbers else wide
}

.unbase64 <- function(s) {
  chars <- strsplit(gsub("=", "", s, fixed = TRUE), "")[[1]]
  if (length(chars) == 0) {
    return(raw())
  }
  sextets <- match(chars, .base64_chars) - 1
  bits <- as.vector(vapply(sextets, function(v) as.integer(intToBits(v))[6:1], integer(6)))
  bits <- bits[seq_len(length(bits) %/% 8 * 8)]
  bytes <- matrix(bits, nrow = 8)
  as.raw(colSums(bytes * c(128, 64, 32, 16, 8, 4, 2, 1)))
}

.raw <- function(e) structure(.unbase64(e$value), type_ref = e$typeRef)

# The values of a description's container as an R vector of their dtype, NA for a missing one
.vector <- function(values, dtype) {
  missing <- vapply(values, is.null, TRUE)
  fill <- function(f, na) vapply(values, function(v) if (is.null(v)) na else f(v), na)
  switch(dtype,
    float = fill(function(v) if (is.character(v)) .FLOATS[[v]] else as.double(v), NA_real_),
    int = .ints(values),
    string = fill(as.character, NA_character_),
    bool = fill(as.logical, NA),
    timestamp = , datetime = .times(values),
    date = as.Date(fill(as.character, NA_character_)),
    bytes = lapply(values, function(v) if (is.null(v)) NULL else .raw(v)),
    object = lapply(values, .build_scalar),
    stop("no dtype ", dtype)
  )
}

.build_scalar <- function(d) {
  switch(d$kind,
    none = NULL,
    bytes = .raw(d),
    .vector(list(d$value), d$kind)
  )
}

# An index's levels as columns, named as decode.R names them
.level_columns <- function(levels) {
  n <- length(levels)
  columns <- lapply(levels, function(level) .vector(level$values, level$dtype))
  names(columns) <- vapply(seq_len(n), function(i) levels[[i]]$name %||% (if (n == 1) "index" else paste0("level_", i - 1)), "")
  columns
}

.build_series <- function(d) {
  values <- .vector(d$values, d$dtype)
  levels <- d$index
  if (length(levels) == 1 && !is.null(levels[[1]]$range)) {
    return(values)
  }
  if (length(levels) == 1 && is.null(levels[[1]]$name) && levels[[1]]$dtype == "string") {
    names(values) <- .vector(levels[[1]]$values, "string")
    return(values)
  }
  columns <- .level_columns(levels)
  index <- names(columns)
  columns$value <- values
  df <- as.data.frame(columns, stringsAsFactors = FALSE, optional = TRUE)
  attr(df, "index") <- index
  df
}

.build_dataframe <- function(d) {
  arrays <- lapply(d$arrays, function(a) {
    v <- .vector(a$values, a$dtype)
    if (is.list(v)) I(v) else v
  })
  labels <- lapply(d$columns, function(level) if (is.null(level$range)) as.character(.vector(level$values, level$dtype)) else as.character(seq_len(level$range) - 1))
  names(arrays) <- if (length(labels) == 0) character() else do.call(paste, c(labels, sep = "."))
  # a column index of several levels goes in the "columns" attribute, as decode.R puts it
  column_levels <- if (length(d$columns) > 1) .level_columns(d$columns)
  index <- character()
  if (!(length(d$index) == 1 && !is.null(d$index[[1]]$range))) {
    rows <- .level_columns(d$index)
    index <- names(rows)
    arrays <- c(rows, arrays)
  }
  df <- as.data.frame(arrays, stringsAsFactors = FALSE, optional = TRUE)
  if (length(index) > 0) attr(df, "index") <- index
  if (!is.null(column_levels)) attr(df, "columns") <- column_levels
  df
}
