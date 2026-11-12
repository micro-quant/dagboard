// The reasons the Sources methods' refusals give, in the ErrorInfo they carry.

/** The domain of the google.rpc.ErrorInfo that the refusals below carry. */
export const SOURCES_ERROR_DOMAIN = 'singleuser.sources';
/**
 * FAILED_PRECONDITION: a dagboard refers to another plain-file source's bricks. Its ErrorInfo's metadata has
 * `source`, the dagboard's source's namespace, and `bricks`, the bricks' ids, joined by commas.
 */
export const CROSS_SOURCE = 'CROSS_SOURCE';
/** FAILED_PRECONDITION: a write to a source that's read-only, or that the app may no longer write. Its metadata has `source`. */
export const READ_ONLY_SOURCE = 'READ_ONLY_SOURCE';
/**
 * FAILED_PRECONDITION: a copy out of an untrusted source (Source.untrusted) that doesn't say the
 * user trusts what it carries, which a dry run shows first. Its metadata has `source`.
 */
export const UNTRUSTED_SOURCE = 'UNTRUSTED_SOURCE';
/** FAILED_PRECONDITION: a change the app's own sources refuse, such as renaming a default source or removing one of its libraries alone. Its metadata has `source`. */
export const BUILT_IN_SOURCE = 'BUILT_IN_SOURCE';
/**
 * FAILED_PRECONDITION: a source to add, or a repo to read, that isn't a dagboard workspace: it has
 * none of the workspace's files (a lock in `.dagboard/`, a `pyproject.toml` with a `[tool.bricks]`
 * table, a dagboard in `dagboards/`), as a repo of plain code or an empty folder has none.
 * Its metadata has `source`, the place's name.
 */
export const NOT_A_WORKSPACE = 'NOT_A_WORKSPACE';
/**
 * NOT_FOUND: an object store request whose bucket names no source: neither the workspace's,
 * `_private` or another bucket starting with `_`, nor a source the user added, such as one removed
 * since. Its metadata has `source`, the bucket.
 */
export const UNKNOWN_SOURCE = 'UNKNOWN_SOURCE';
