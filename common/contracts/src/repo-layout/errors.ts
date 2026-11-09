// The repo layout's error: a layout that can't hold a name, or a lock or `pyproject.toml` that
// isn't as the layout writes it. The app answers it as INVALID_ARGUMENT.

/** A layout that can't hold a name, or a `pyproject.toml` that names no library. */
export class RepoLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RepoLayoutError';
  }
}
