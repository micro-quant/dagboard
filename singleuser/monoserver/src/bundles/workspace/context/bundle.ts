// A bundle as the workspace reads it, in either format, and what the workspace has before it imports one.

import type { BundleIds } from '@microquant/contracts/bundles';
import type { PinnedCommit } from '@microquant/contracts/repo-layout';
import type { Bundle } from '../../format.ts';
import type { Repo } from '../../repo.ts';
import type { Sources } from '../../sources.ts';

// A bundle as read, in either format, with a repo's library and the folder of its package, its
// files, a backup's sources, and a repo's widget packages, the git libraries' commits its lock pins,
// and the pack of those it carries
export type ReadBundle = Bundle & {
  library?: string; folder?: string; files: Map<string, Uint8Array>; backup: boolean; sources: Sources; widgets: Repo['widgets']; commits: PinnedCommit[]; pack?: Uint8Array;
  environment?: string;
};

/** The commits a bundle carries the git objects of, `<repo>@<commit>`, each with its tree. */
export const carried = ({ commits, pack }: Pick<ReadBundle, 'commits' | 'pack'>): (PinnedCommit & { tree: string })[] =>
  pack === undefined ? [] : commits.filter((pin): pin is PinnedCommit & { tree: string } => pin.tree !== undefined);

// The ids the workspace has, before an import. Settings are by settingKey, and widget packages by name.
export interface Existing {
  dagboards: Set<string>;
  functions: Set<string>;
  data: Set<string>;
  settings: Set<string>;
  widgets: Set<string>;
}

export const ids = (): BundleIds => ({ dagboards: [], functions: [], data: [], settings: [] });
