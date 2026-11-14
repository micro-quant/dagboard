// The workspace's lock's history: the states its lock has had, each the git libraries' commits the
// workspace's dagboards pinned, as the lock's `commits` lists them, and a rollback to one of them.
// The workspace keeps the history itself, so it reads the same wherever the workspace is kept. A
// rollback moves each library whose commit differs back to that state's, as a library's update
// moves it (library-updates.ts): every dagboard that uses the library at another commit is checked
// there, and only those that pass move, so the lock follows them.

/** A git library's commit in one of the lock's states. */
export interface LockedLibraryVersion {
  /** The repo, `<host>/<owner>/<repo>`, in lower case. */
  repo: string;
  /** The commit's full sha. */
  commit: string;
  /** The version tag the commit was kept with, if any. */
  tag?: string;
}

/** One of the lock's states. */
export interface LockVersion {
  /** Its id, which RollBackLockRequest names. */
  id: string;
  /** When the lock was last in this state, in RFC 3339. */
  at: string;
  /** Whether the lock is in this state now. */
  current?: boolean;
  /** Its git libraries' commits, by repo, then commit. The user's own commits on a library aren't listed. */
  libraries: LockedLibraryVersion[];
  /**
   * The user's own commits on its libraries, its forks, by repo, then commit, which replace their
   * library in the dagboards that pin them. None where it has none.
   */
  forks?: LockedLibraryVersion[];
}

/** The lock's states, the one it was in last first, each once. */
export interface LockHistory {
  versions: LockVersion[];
}

/** The lock's state to roll back to, by its id, as LockHistory lists it. */
export interface RollBackLockRequest {
  version: string;
}

/**
 * A rollback prepared: the libraries whose commit differs from the state's, each with that commit,
 * which the workspace keeps again, as trusted as it was then. Each is then checked and applied as a
 * library's update is (CheckLibraryUpdateRequest, ApplyLibraryUpdateRequest), in this order. A
 * library no dagboard uses now, and one the state didn't have, aren't named.
 */
export interface LockRollback {
  version: string;
  libraries: LibraryRollback[];
}

/** A git library to move back, to the commit `to`. */
export interface LibraryRollback {
  /** The repo, in lower case. */
  repo: string;
  to: string;
  /** The version tag `to` was kept with, if any. */
  tag?: string;
  /**
   * The user's own commits on the library that the workspace's dagboards pin now and the state
   * didn't, the forks that replaced it since, which the update moves off too (CheckLibraryUpdateRequest's
   * `forks`). None where there are none. A rollback never moves a dagboard onto a fork.
   */
  forks?: string[];
}
