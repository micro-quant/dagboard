# describe(), the bridge's call for ExtractTmpFnMetadata: a brick's FunctionMetadata in protojson,
# from its tags and its defaults, as bridge-core's meta.py describes a Python brick, with the
# brick_kind, brick_secrets and brick_cache its code sets at its top level.

# The kinds a brick's brick_kind may name; a brick without one is a Logic Brick
BRICK_KINDS <- "link"
# What brick_cache may say about dagmem's cache: "auto", which leaving it out means too, "never" or
# "always"
BRICK_CACHES <- c("auto", "never", "always")

# The DataType of the value R's own types give x, as protojson in an R list
inferred_type <- function(x) {
  if (is.null(x)) {
    return(NULL)
  }
  type <- infer_type(x)
  if (names(type)[[1]] == "scalar") {
    st <- vector_type(x)
    return(if (is.null(st)) NULL else list(scalar = st))
  }
  type
}

# A type in protojson
json_type <- function(type) {
  kind <- names(type)[[1]]
  body <- type[[1]]
  if (kind == "scalar") {
    return(json_object(scalar = json_string(body)))
  }
  fields <- lapply(body, function(v) if (is.list(v)) json_array(json_string(unlist(v))) else json_string(v))
  json_field(kind, do.call(json_object, fields))
}

# The brick's FunctionMetadata, in protojson
describe_brick <- function(brick) {
  types <- input_types(brick)
  fixtures <- get0("input_fixtures", envir = brick$env, inherits = FALSE)
  inputs <- vapply(names(types), function(name) input_spec(brick, name, types[[name]], fixtures), "")
  outputs <- output_specs(brick$tags$returns)
  json_object(
    inputs = json_array(inputs),
    outputs = json_array(outputs),
    doc = if (brick$tags$doc != "") json_string(brick$tags$doc),
    kind = if ((kind <- brick_kind(brick$env)) != "") json_string(kind),
    secrets = if (length(secrets <- brick_secrets(brick$env)) > 0) json_array(json_string(secrets)),
    cache = if ((cache <- brick_cache(brick$env)) != "") json_string(cache)
  )
}

# An input's name and spec: its type, from its tag, or else the type its default gives, its
# default's value, and its fixture's, from the brick's input_fixtures
input_spec <- function(brick, name, type, fixtures) {
  default <- default_of(brick, name)
  default_value <- NULL
  if (length(default) == 1) {
    # an error names the parameter, as meta.py's does, so that a brick with several says which
    default_value <- tryCatch(encode_value(default[[1]], type), error = function(e) {
      stop(sprintf("parameter %s: the default can't be sent: %s", name, conditionMessage(e)), call. = FALSE)
    })
    type <- type %||% inferred_type(default[[1]])
  }
  fixture <- NULL
  if (!is.null(fixtures[[name]])) {
    fixture <- tryCatch(encode_value(fixtures[[name]], type), error = function(e) NULL)
  }
  spec <- json_object(
    dataType = if (!is.null(type)) json_type(type),
    defaultValue = default_value,
    fixture = fixture
  )
  json_object(name = json_string(name), spec = spec)
}

# The outputs' names and types, from the brick's @return: one unnamed output for a single type
output_specs <- function(returns) {
  if (!is.null(returns) && is.null(names(returns))) names(returns) <- ""
  # By position, since [[""]] finds nothing
  vapply(seq_along(returns), function(i) {
    json_object(name = json_string(names(returns)[[i]]), dataType = json_type(returns[[i]]))
  }, "")
}

brick_kind <- function(env) {
  kind <- get0("brick_kind", envir = env, inherits = FALSE)
  if (is.null(kind)) {
    return("")
  }
  if (!is.character(kind) || length(kind) != 1 || !(kind %in% BRICK_KINDS)) {
    stop(sprintf("brick_kind is %s: it should be \"link\", for a Link Brick, or left out for a Logic Brick", deparse1(kind)), call. = FALSE)
  }
  kind
}

# "never", "always", or "" for auto, from brick_cache
brick_cache <- function(env) {
  cache <- get0("brick_cache", envir = env, inherits = FALSE)
  if (is.null(cache)) {
    return("")
  }
  if (!is.character(cache) || length(cache) != 1 || !(cache %in% BRICK_CACHES)) {
    stop(sprintf("brick_cache is %s: it should be \"never\", \"always\", or left out", deparse1(cache)), call. = FALSE)
  }
  if (cache == "auto") "" else cache
}

brick_secrets <- function(env) {
  secrets <- get0("brick_secrets", envir = env, inherits = FALSE)
  if (is.null(secrets)) {
    return(character())
  }
  if (is.list(secrets)) secrets <- unlist(secrets)
  if (!is.character(secrets)) {
    stop("brick_secrets should list the names of the secrets the brick reads, such as c(\"TWELVEDATA_API_KEY\")", call. = FALSE)
  }
  bad <- secrets[!grepl("^[A-Za-z_][A-Za-z0-9_]*$", secrets)]
  if (length(bad) > 0) {
    stop(sprintf("brick_secrets lists %s: a secret's name is letters, digits and _, such as TWELVEDATA_API_KEY", deparse1(bad[[1]])), call. = FALSE)
  }
  unique(secrets)
}

# ExtractTmpFnMetadata: the code's brick, described. Its top level runs with no env vars of the call,
# and what it changes in R's session, such as Sys.setenv(TZ = ...) or setwd(), is put back after it
# (run.R), as compute() puts it back, so that it doesn't reach the bricks after it.
describe <- function(code) {
  before <- session_state()
  on.exit(put_back_session(before))
  tryCatch(answer_ok(describe_brick(load_brick(code))), error = function(e) answer_failure("internal", conditionMessage(e)))
}
