// The edition's tab of the Share dialog, and what it shares.
import type { ComponentType } from 'react';

/** What a Share dialog shares, and where it's kept: its org and its bucket. */
export interface ShareTarget {
  org: string;
  bucket: string;
  /**
   * The dagboard or brick shared, which the tab names it by, kept in the bucket. Without
   * it, the tab shares the bucket itself, as a space of the dagboard list does.
   */
  item?: {
    kind: 'dagboard' | 'brick';
    title: string;
    /**
     * A dagboard's bricks, by their function ids, which a share with people outside the org lets
     * them run.
     */
    functions?: string[];
  };
}

/** A tab that an edition adds to the Share dialog. */
export interface ShareTabSlot {
  /** The tab's label, such as People. */
  label: string;
  /** What the tab shows, for what's shared. */
  Panel: ComponentType<ShareTarget>;
}
