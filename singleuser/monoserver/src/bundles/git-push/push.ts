// What a push sends: the files of the workspace as a repo to share, for one commit on a repo's
// default branch, or the user's own commits, for a branch of a repo of theirs.

/** What a push sends, and how. */
export interface Push {
  /** The files a repo to share holds, by path in the repo. */
  files: Map<string, Uint8Array>;
  /** Whether a path is in the workspace's own folders, whose files the workspace no longer has are deleted. */
  owned(path: string): boolean;
  message: string;
  /** The user's token for the host. */
  token: string;
  /** The commit of the workspace's last push to the branch, if any. */
  last?: string;
  /** Pushes on top of the branch as it is, though it moved since `last`, or has a workspace this one never pushed. */
  onTop?: boolean;
}

/** One of the user's commits, which a branch push sends on top of the one before it. */
export interface BranchCommit {
  /** Its message, as git keeps it, with the newline it ends with. */
  message: string;
  /** When it was made, which git keeps in whole seconds. */
  time: Date;
  /** Its tree's SHA-1, which the host's tree must have too. */
  tree: string;
  /** The files it adds or changes, by path, with their mode, and those it deletes, as null. */
  files: ReadonlyMap<string, { mode: string; bytes: Uint8Array } | null>;
  /** Those of `files` that the commit before it hasn't, which GitLab creates rather than updates. Default: none. */
  added?: ReadonlySet<string>;
}

/** What a branch push sends, and where. */
export interface BranchPush {
  /** The commit the branch starts on, which the repo must have. */
  base: string;
  branch: string;
  /** The commits, oldest first. */
  commits: readonly BranchCommit[];
  /** The commits' author and committer. */
  author: { name: string; email: string };
  /** The user's token for the host. */
  token: string;
}
