# syntax(), the bridge's call for ValidateSyntax: where R's parser fails on a brick's code, at the
# line and the column the editor marks, as bridge-core's syntax.py says it for Python.

# ValidateSyntax: "" when the code parses, or where it doesn't, as bridge_core.syntax says it: the
# line, and the column within it in characters, from 1, which is where the editor marks it. The
# parse keeps its data, the code's tokens, which R keeps for the part it read when it fails.
syntax <- function(code) {
  srcfile <- srcfilecopy("<text>", code)
  text <- tryCatch(
    {
      parse(text = code, keep.source = TRUE, srcfile = srcfile)
      ""
    },
    error = function(e) {
      text <- conditionMessage(e)
      m <- regmatches(text, regexec("^<text>:([0-9]+):([0-9]+): ([^\n]*)", text))[[1]]
      if (length(m) == 0) {
        return(paste("SyntaxError at line 1, column 1:", sub("\n.*$", "", text)))
      }
      at <- syntax_position(code, as.integer(m[[2]]), as.integer(m[[3]]), getParseData(srcfile))
      sprintf("SyntaxError at line %d, column %d: %s", at[[1]], at[[2]], m[[4]])
    }
  )
  answer_ok(json_string(text))
}

# The line and the column in characters of a parse error that R gives at `line` and `column`.
# R places the end of input, where an unclosed brace or parenthesis, or a trailing operator, leaves
# the code, at column 0 of the line after the last, which the editor doesn't have. The error is
# placed just after the code's last token instead, which `tokens`, the parse's data, give: comments
# and blank lines after it aren't code.
syntax_position <- function(code, line, column, tokens) {
  lines <- strsplit(code, "\n", fixed = TRUE)[[1]]
  if (column > 0L && line <= length(lines)) {
    return(c(line, character_column(lines[[line]], column)))
  }
  if (is.data.frame(tokens)) {
    tokens <- tokens[tokens$terminal & tokens$token != "COMMENT", , drop = FALSE]
  }
  if (!is.data.frame(tokens) || nrow(tokens) == 0) {
    # Without the parse's data, the end of the last line that isn't blank
    filled <- which(grepl("[^[:space:]]", lines))
    if (length(filled) == 0) {
      return(c(1L, 1L))
    }
    last <- filled[[length(filled)]]
    return(c(last, length(utf8ToInt(lines[[last]])) + 1L))
  }
  last <- order(tokens$line2, tokens$col2, decreasing = TRUE)[[1]]
  line <- tokens$line2[[last]]
  c(line, character_column(lines[[line]], tokens$col2[[last]]) + 1L)
}

# The character of `text` at R's `column`, from 1. R's parser counts a character as one column,
# whatever its bytes, but a tab as reaching the next multiple of 8, where the editor counts it as one
# character. A column past the line's end stays as far past it.
character_column <- function(text, column) {
  chars <- utf8ToInt(text)
  if (anyNA(chars)) {
    return(column)
  }
  at <- 0L
  for (i in seq_along(chars)) {
    at <- at + 1L
    if (chars[[i]] == 9L) at <- (at + 7L) %/% 8L * 8L
    if (at >= column) {
      return(i)
    }
  }
  length(chars) + column - at
}
