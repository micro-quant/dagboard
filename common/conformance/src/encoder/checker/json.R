# checker.R's third part: a JSON reader, for the descriptions that build.R makes values of.

# Reading JSON: objects are named lists, arrays unnamed ones, null NULL

.json_parse <- function(text) {
  pattern <- "\"(?:[^\"\\\\]|\\\\.)*\"|-?[0-9][0-9.eE+-]*|true|false|null|[][{}:,]"
  tokens <- regmatches(text, gregexpr(pattern, text, perl = TRUE))[[1]]
  pos <- 1L
  take <- function() {
    token <- tokens[[pos]]
    pos <<- pos + 1L
    token
  }
  value <- function() {
    token <- take()
    if (token == "{") {
      out <- structure(list(), names = character())
      if (tokens[[pos]] == "}") {
        pos <<- pos + 1L
        return(out)
      }
      repeat {
        key <- .unstring(take())
        take()
        out[length(out) + 1] <- list(value())
        names(out)[length(out)] <- key
        if (take() == "}") break
      }
      return(out)
    }
    if (token == "[") {
      out <- list()
      if (tokens[[pos]] == "]") {
        pos <<- pos + 1L
        return(out)
      }
      repeat {
        out[length(out) + 1] <- list(value())
        if (take() == "]") break
      }
      return(out)
    }
    if (startsWith(token, "\"")) {
      return(.unstring(token))
    }
    switch(token, true = TRUE, false = FALSE, null = NULL, as.double(token))
  }
  value()
}

.unstring <- function(token) {
  s <- substr(token, 2, nchar(token) - 1)
  if (!grepl("\\", s, fixed = TRUE)) {
    return(s)
  }
  chars <- strsplit(s, "")[[1]]
  out <- integer()
  i <- 1
  while (i <= length(chars)) {
    c <- chars[[i]]
    if (c != "\\") {
      out <- c(out, utf8ToInt(c))
      i <- i + 1
      next
    }
    e <- chars[[i + 1]]
    if (e == "u") {
      code <- strtoi(paste(chars[(i + 2):(i + 5)], collapse = ""), 16L)
      # a surrogate pair is one character
      if (code >= 0xD800 && code < 0xDC00 && i + 7 <= length(chars) && chars[[i + 6]] == "\\" && chars[[i + 7]] == "u") {
        low <- strtoi(paste(chars[(i + 8):(i + 11)], collapse = ""), 16L)
        code <- 0x10000 + (code - 0xD800) * 1024 + (low - 0xDC00)
        i <- i + 6
      }
      out <- c(out, code)
      i <- i + 6
      next
    }
    out <- c(out, utf8ToInt(switch(e, b = "\b", f = "\f", n = "\n", r = "\r", t = "\t", e)))
    i <- i + 2
  }
  intToUtf8(out)
}
