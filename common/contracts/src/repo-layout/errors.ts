// The repo layout's errors: a layout that can't hold a name, or a lock, `pyproject.toml` or format
// file that isn't as the layout writes it, which the app answers as INVALID_ARGUMENT; and a format
// file written in a newer format than this code reads, which it answers as FAILED_PRECONDITION.

/** A layout that can't hold a name, or a `pyproject.toml` that names no library. */
export class RepoLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RepoLayoutError';
  }
}

/**
 * A workspace file whose `format` is newer than the newest this code reads, as a newer release
 * of the app writes it. It isn't a RepoLayoutError, since the file isn't wrong: the app that reads
 * it is too old, so the app answers it as FAILED_PRECONDITION rather than INVALID_ARGUMENT.
 */
export class NewerFormatError extends Error {
  /** The file's path, such as `settings.json`. */
  readonly file: string;
  /** The format the file has. */
  readonly format: number;
  /** The newest format this code reads. */
  readonly newest: number;

  constructor(file: string, format: number, newest: number) {
    super(`${file} was made by a newer dagboard.ai: it has format ${format}, and this app reads up to ${newest}`);
    this.name = 'NewerFormatError';
    this.file = file;
    this.format = format;
    this.newest = newest;
  }
}
