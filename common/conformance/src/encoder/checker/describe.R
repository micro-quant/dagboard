# checker.R's first part: describe(), which writes a value in the description that README.md
# defines, as JSON, and the JSON of each kind of element. describe-containers.R describes the
# containers.

# Describing

describe <- function(x, kind, type = "") {
  switch(kind,
    scalar = .scalar(x, type),
    list = .with_kind("list", .elements(x, type)),
    ndarray = .ndarray(x, type),
    series = .series(x, type),
    dataframe = .dataframe(x),
    map = , orderedmap = , pairs = .map(x, kind, type),
    multimap = .multimap(x, type),
    stop("no description of a ", kind)
  )
}

.object <- function(...) {
  fields <- list(...)
  fields <- fields[!vapply(fields, is.null, TRUE)]
  paste0("{", paste0(.string(names(fields)), ":", unlist(fields), collapse = ","), "}")
}

.array <- function(items) paste0("[", paste(items, collapse = ","), "]")

.string <- function(s) {
  out <- vapply(enc2utf8(as.character(s)), function(one) {
    if (is.na(one)) {
      return("null")
    }
    one <- gsub("\\", "\\\\", one, fixed = TRUE)
    one <- gsub("\"", "\\\"", one, fixed = TRUE)
    one <- gsub("\n", "\\n", one, fixed = TRUE)
    one <- gsub("\r", "\\r", one, fixed = TRUE)
    one <- gsub("\t", "\\t", one, fixed = TRUE)
    chars <- utf8ToInt(one)
    if (any(chars < 32)) {
      one <- paste(vapply(chars, function(c) if (c < 32) sprintf("\\u%04x", c) else intToUtf8(c), ""), collapse = "")
    }
    paste0("\"", one, "\"")
  }, "", USE.NAMES = FALSE)
  out
}

.with_kind <- function(kind, body) sub("^\\{", paste0("{\"kind\":", .string(kind), ","), body)

# The element type of a vector, as a description names it
.dtype <- function(x, type = "") {
  # an empty vector has its type, except logical() and list(), which are R's empties of none
  if (length(x) == 0 && (is.null(x) || (is.logical(x) && !inherits(x, "integer64")) || (is.list(x) && !is.data.frame(x)))) {
    return("object")
  }
  if (inherits(x, "Date")) {
    return("date")
  }
  if (inherits(x, "POSIXt")) {
    return(if (identical(type, "DATETIME")) "datetime" else "timestamp")
  }
  if (inherits(x, "nanotime")) {
    return("timestamp")
  }
  if (inherits(x, "integer64")) {
    return("int")
  }
  if (is.factor(x) || is.character(x)) {
    return("string")
  }
  if (is.logical(x)) {
    return("bool")
  }
  if (is.integer(x)) {
    return("int")
  }
  if (is.double(x)) {
    return(if (identical(type, "INT")) "int" else "float")
  }
  if (is.raw(x)) {
    return("bytes")
  }
  if (is.list(x) && all(vapply(x, function(e) is.raw(e) || is.null(e), TRUE))) {
    return("bytes")
  }
  "object"
}

.time <- function(t) {
  s <- as.double(t)
  whole <- floor(s)
  micros <- round((s - whole) * 1e6)
  carry <- micros >= 1e6
  whole[carry] <- whole[carry] + 1
  micros[carry] <- 0
  base <- format(.POSIXct(whole, tz = "UTC"), "%Y-%m-%dT%H:%M:%S", tz = "UTC")
  fraction <- ifelse(micros > 0, sub("0+$", "", sprintf(".%06d", as.integer(micros))), "")
  ifelse(is.na(s), "null", paste0("\"", base, fraction, "Z\""))
}

# A nanotime's times, to the nanosecond
.nanotime <- function(t) {
  ns <- bit64::as.integer64(t)
  billion <- bit64::as.integer64(1000000000L)
  whole <- ns %/% billion
  nanos <- as.double(ns - whole * billion)
  base <- format(.POSIXct(as.double(whole), tz = "UTC"), "%Y-%m-%dT%H:%M:%S", tz = "UTC")
  fraction <- ifelse(nanos > 0, sub("0+$", "", sprintf(".%09.0f", nanos)), "")
  ifelse(is.na(ns), "null", paste0("\"", base, fraction, "Z\""))
}

.float <- function(x) {
  x <- as.double(x)
  out <- sprintf("%.17g", x)
  out[is.nan(x)] <- "\"NaN\""
  out[!is.nan(x) & is.na(x)] <- "null"
  out[x %in% Inf] <- "\"Infinity\""
  out[x %in% -Inf] <- "\"-Infinity\""
  out[!is.na(x) & x == 0 & 1 / x < 0] <- "\"-0\""
  out
}

.base64_chars <- c(LETTERS, letters, 0:9, "+", "/")

.base64 <- function(bytes) {
  bytes <- as.integer(bytes)
  n <- length(bytes)
  if (n == 0) {
    return("")
  }
  padded <- c(bytes, rep(0L, (3 - n %% 3) %% 3))
  groups <- matrix(padded, nrow = 3)
  numbers <- groups[1, ] * 65536 + groups[2, ] * 256 + groups[3, ]
  chars <- rbind(numbers %/% 262144, (numbers %/% 4096) %% 64, (numbers %/% 64) %% 64, numbers %% 64)
  out <- .base64_chars[as.vector(chars) + 1]
  pad <- (3 - n %% 3) %% 3
  if (pad > 0) out[(length(out) - pad + 1):length(out)] <- "="
  paste(out, collapse = "")
}

.bytes <- function(b) {
  if (is.null(b)) "null" else .object(typeRef = .string(attr(b, "type_ref") %||% ""), value = .string(.base64(b)))
}

# Each element of x, as JSON, by its dtype
.values <- function(x, dtype) {
  if (length(x) == 0) {
    return(character())
  }
  switch(dtype,
    float = .float(x),
    int = ifelse(is.na(x), "null", paste0("\"", if (inherits(x, "integer64")) as.character(x) else sprintf("%.0f", as.double(x)), "\"")),
    string = .string(as.character(x)),
    bool = ifelse(is.na(x), "null", ifelse(x, "true", "false")),
    timestamp = , datetime = if (inherits(x, "nanotime")) .nanotime(x) else .time(x),
    date = ifelse(is.na(x), "null", paste0("\"", format(x, "%Y-%m-%d"), "\"")),
    bytes = vapply(x, .bytes, ""),
    object = vapply(x, function(e) .scalar(e, ""), "")
  )
}

.elements <- function(x, type = "") {
  dtype <- .dtype(x, type)
  # integer64 and nanotime keep their class, and need nothing else to be read
  if (!inherits(x, "integer64")) attributes(x) <- attributes(x)[intersect(names(attributes(x)), c("class", "tzone", "levels"))]
  .object(dtype = .string(dtype), values = .array(.values(x, dtype)))
}

.scalar <- function(x, type) {
  if (is.null(x)) {
    return(.object(kind = .string("none")))
  }
  if (is.raw(x)) {
    return(.with_kind("bytes", .bytes(x)))
  }
  if (length(x) != 1) {
    stop("a scalar has one value, not ", length(x))
  }
  if (is.na(x) && !is.nan(x)) {
    return(.object(kind = .string("none")))
  }
  dtype <- .dtype(x, type)
  .object(kind = .string(dtype), value = .values(x, dtype))
}
