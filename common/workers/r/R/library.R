# attach_library(), the bridge's call that attaches an R library's package code (src/library.ts),
# so that the library's bricks call its functions as those of an installed package.

# An R library's package code, attached: R/'s files, in the order R collates them, run in
# an environment attached as package:<name>, so that the library's bricks, whose code runs under the
# global environment, call its functions as they would with the package installed and attached.
# Attaching it again replaces it. A file that fails fails as an "import".
attach_library <- function(name, paths, sources) {
  where <- paste0("package:", name)
  path <- ""
  tryCatch(
    {
      if (where %in% search()) detach(where, character.only = TRUE)
      env <- attach(NULL, name = where, warn.conflicts = FALSE)
      for (i in seq_along(sources)) {
        path <- paths[[i]]
        for (e in parse(text = sources[[i]], keep.source = FALSE)) eval(e, env)
      }
      answer_ok(json_string(""))
    },
    error = function(e) answer_failure("import", sprintf("%s's %s failed to load: %s", name, path, conditionMessage(e)))
  )
}
