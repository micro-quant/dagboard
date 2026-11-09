// Whether the tab is shown, which the syncs follow, and what changes in the workspace under the
// window, so it reads that again.

export interface TabVisibility {
  shown: boolean;
}

/** No fields. */
export type StorageChangesRequest = Record<string, never>;

export interface StorageChanges {
  /** The workspace's bricks that changed since the last answer, by their ids, such as `_private/double`. */
  bricks: string[];
  /** The workspace's dagboards that changed since the last answer, by their buckets and ids, such as `_private/Prices`. */
  dagboards?: string[];
  /** Set on the first answer alone, once the monoserver listens: anything may have changed before, so the window reads it all again. */
  listening?: true;
  /** Set when another tab added, changed or removed a source, so the window reads the sources again, and all the bricks and dagboards they show. */
  sources?: true;
  /** Set when another tab installed or removed a widget package, or changed their sources or the publishers allowed, so the window lists them again. */
  widgets?: true;
  /** Set when a sync stopped to ask the user, or no longer needs to, so the window reads the storage's status again. */
  status?: true;
}
