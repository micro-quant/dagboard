// A source of bricks and dagboards, as List answers it, with its kind and access, the browser
// workspace's namespace, and the app's own libraries, which are built-in sources, or, where the
// app has default sources, git sources a new workspace starts with (default-sources.ts).

import type { RepoHost, StorageDrive, StorageFolderHandle } from '../storage.ts';

/**
 * Where a source is: `browser`, the workspace in this browser, which is today's workspace;
 * `folder`, a local or network folder, which may be a local git clone; `cloud`, a drive's folder;
 * `git`, a GitHub or GitLab repo at a commit, which the app's default sources are too.
 */
export const SOURCE_KINDS = ['browser', 'folder', 'cloud', 'git'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** The kinds the user may add: every one but the browser workspace's, which is always there. */
export type AddableSourceKind = Exclude<SourceKind, 'browser'>;

/** What the app may do with a source's bricks and dagboards. */
export type SourceAccess = 'read-only' | 'read-write';

/** The browser workspace's namespace. Its bricks keep their stored ids, `_private/<name>`. */
export const BROWSER_NAMESPACE = 'workspace';

/** The bucket the browser workspace's bricks and dagboards are stored in: `_private/<name>`. */
export const BROWSER_BUCKET = '_private';

/** A source, as List answers it. */
export interface Source {
  /** Its canonical URI when it's published, such as `github.com/acme/rates`, else its local name. */
  namespace: string;
  kind: SourceKind;
  /** What the app calls it. */
  title: string;
  access: SourceAccess;
  /** The library its `pyproject.toml` names in `[tool.bricks]`: files written before relative references name its bricks so. */
  library: string;
  /**
   * A default source's libraries, by name, such as `examples` and `rexamples`, whose bricks the
   * app names `<library>/<module.path>`, as a source's. Only a default source has them.
   */
  libraries?: string[];
  /**
   * Whether it's one of the app's default sources, a git source that a new workspace starts with
   * (default-sources.ts): trusted, since the app names its repo, and its libraries' bricks keep their
   * ids at whichever release it's read. The user may remove it, and add it back. Default: false.
   */
  default?: true;
  /** Whether its namespace is a published source's URI, which the same source has in every workspace. */
  published: boolean;
  /** Where it is, for the user: a folder's name, or a repo's URL and ref. The browser's has none, unless the workspace is kept in a folder too. */
  location?: string;
  /** When the user added it, in RFC 3339. The browser's has none. */
  added?: string;
  /** A folder source's handle, which the window asks the browser to let the app write to again with, once it no longer may, as after a reload. */
  handle?: StorageFolderHandle;
  /**
   * Whether its code came from outside the app, as a git repo's does, rather than from the user:
   * its bricks run in runtime hosts of their own, and copying them out of it is
   * the user trusting them.
   */
  untrusted?: true;
  /** Whether it's a private repo, which the app reads with the user's own token for its host, or the repo's own. */
  private?: true;
  /**
   * A git source's repo, on GitHub, GitLab or a git server by its URL, which a token of its own may
   * read and push, in place of the host's, where the window keeps one for it.
   */
  repo?: SourceRepo;
  status: SourceStatus;
  /**
   * The sample dagboards its `dagboards/index.json` lists, in the index's order, for a source read
   * as a whole, such as a git repo: only those whose dagboard it has. None when it has no
   * index, or none the app can read.
   */
  samples?: SourceSample[];
}

/**
 * A git repo: its host, GitHub, GitLab or a git server by its URL's origin, and its path there, as
 * `<owner>/<name>` on GitHub, a project's path on GitLab, or the path of the repo's URL on a git server.
 */
export interface SourceRepo {
  host: RepoHost;
  path: string;
}

/**
 * A sample dagboard of a source, as its `dagboards/index.json` lists it, in the default library's
 * index format (the samples' repo's dagboards/README.md): the gallery shows it in a section of the
 * source's, and it opens as the source's dagboards do.
 */
export interface SourceSample {
  /** Its dagboard's id, which is its title. */
  id: string;
  /** What it shows, in one line. */
  line?: string;
  tags?: string[];
  /** Where its data comes from, and the data's licence. */
  credit?: string;
  licence?: string;
}

/** What the app last read of a source. */
export interface SourceStatus {
  /** Whether the app may write there now: false for a read-only source, and for one whose write access has lapsed, such as a folder's permission. */
  writable: boolean;
  /** When the app last read it, in RFC 3339. */
  lastRead?: string;
  /** The version it read, such as a git source's commit. */
  version?: string;
  /** Why the app couldn't read it, until it can again. */
  error?: string;
  /**
   * A cloud folder source's drive, while the app can read it only once the user signs in to that
   * drive again, as after the drive's sign-in expired: the window offers the sign-in.
   */
  signIn?: StorageDrive;
  /**
   * A git source's host, while the app needs the user's token for it, or a new one for a token the
   * host refused: to push the saves made in a read-write source, or to read the private repo. The
   * window offers the host's token field.
   */
  askToken?: SourceTokenAsk;
  /**
   * A folder source's on the device, while the browser asks again before the app may use the
   * folder, as after a reload: the window offers to allow it, with the source's handle, for reading
   * alone where the source is read-only.
   */
  asksAccess?: true;
  /** A read-write git source's: the branch its saves are committed and pushed to. */
  pushesTo?: string;
  /** A folder source's that's a local git clone: the branch its HEAD names, which the user commits to with their own git. None when HEAD is detached. */
  branch?: string;
  /** A local git clone's: the source's files that its HEAD's commit doesn't hold as the folder has them, by path. */
  uncommitted?: string[];
}

/**
 * The token a git source waits for: its host's, or the repo's own where the window keeps one, to
 * push its saves, or to read its private repo, and whether the host refused the one the window gave,
 * as a wrong or expired one, or showed it no such repo, either of which a new one replaces.
 */
export interface SourceTokenAsk {
  host: RepoHost;
  to: 'push' | 'read';
  refused?: true;
  /**
   * The host took the token the window gave, but showed it no such repo: the token may not see the
   * repo yet, as one for an organization that waits on the organization's approval, or one without
   * access to the repo.
   */
  unseen?: true;
}

/** No fields yet. */
export type ListSourcesRequest = Record<string, never>;

export interface ListSourcesResponse {
  sources: Source[];
  /** The kinds of source the app can add here, in SOURCE_KINDS' order. */
  kinds: AddableSourceKind[];
  /**
   * Libraries built into the app's runtimes, outside its sources. Default: none.
   * @deprecated The single-user edition lists none: its libraries are its default sources, which `sources` lists.
   */
  builtIn?: BuiltInSource[];
  /**
   * The app's default sources that the workspace doesn't have, as the user removed them, which
   * AddDefaults adds back at the release the app names. Default: none.
   */
  missingDefaults?: MissingDefaultSource[];
}

/** One of the app's default sources that the workspace doesn't have. */
export interface MissingDefaultSource {
  /** Its namespace, once it's added. */
  name: string;
  title: string;
  /** Its repo, `<host>/<owner>/<repo>`, and the release tag it's added at. */
  repo: string;
  ref: string;
  /** The libraries it holds, by name. */
  libraries: string[];
}

/**
 * A library built into an app's runtime's assets, such as `brickutils`: trusted, there from the
 * start, at the app release's tag, and never removed. Its updates come with the app's releases. Its
 * bricks are `_root.lib/<library>/<module.path>`, which a file names `<library>/<module.path>`, and
 * its name is no other source's (localNameProblem).
 * @deprecated The single-user edition builds no library into its runtimes: its libraries are its default sources.
 */
export interface BuiltInSource {
  library: string;
  /** Its version, the app release's, such as `2026.10.1` or `1.0.0` (parseLibraryVersion), if its file says. */
  version?: string;
  /** The tag of that release, `library/<tag version>`, such as `library/v1.0.0`, for a version that's the library's. */
  tag?: string;
}
