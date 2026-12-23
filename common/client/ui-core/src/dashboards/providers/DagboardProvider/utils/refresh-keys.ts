// The keys that a dagboard's refreshes go by: a brick's node id, or 'all' for the whole dagboard

/** A brick's refresh, by its node id, or the whole dagboard's */
export type RefreshKey = number | "all";

/** The key of a refresh of `nodeId`, or of the whole dagboard when it's undefined */
export const refreshKeyOf = (nodeId?: number): RefreshKey => nodeId ?? "all";

/** Whether `keys` hold the refresh `key`, or a whole one, which covers every brick's */
export const covers = (
  keys: { has(key: RefreshKey): boolean },
  key: RefreshKey,
): boolean => keys.has("all") || keys.has(key);

/** The refreshes running, by their keys, counting those of the same key that overlap */
export class RunningRefreshes {
  private readonly counts = new Map<RefreshKey, number>();

  /** Notes that a refresh started, and returns what notes its end */
  start(key: RefreshKey): () => void {
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    return () => {
      const left = (this.counts.get(key) ?? 1) - 1;
      if (left > 0) {
        this.counts.set(key, left);
      } else {
        this.counts.delete(key);
      }
    };
  }

  /** Whether a refresh of `key` is running */
  has(key: RefreshKey): boolean {
    return this.counts.has(key);
  }
}
