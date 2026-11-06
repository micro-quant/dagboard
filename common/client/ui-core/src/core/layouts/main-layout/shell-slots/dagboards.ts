// What the edition's parts of a dagboard's page and the dagboard list are given: the open
// dagboard, the dagboard list's groupings, and the dagboard that the not-found page looked for.
import type { DashboardSearchData } from '@microquant/model/dashboards/types/DashboardSearchData';

/**
 * The dagboard open on its page, for the edition's items of its ⋯: where it's kept, its tags, and
 * how to drop the page's unsaved changes, for an item that writes the stored dagboard anew.
 */
export interface OpenDagboard {
  org: string;
  bucket: string;
  id: string;
  tags: readonly string[];
  /** Puts the page back to the stored dagboard as it read it, without its unsaved changes. */
  discardChanges: () => void;
}

/** A grouping of the dagboard list, by a field of each dagboard's, as the Group by picker offers it. */
export interface DagboardGrouping {
  value: keyof DashboardSearchData;
  label: string;
}

/** The dagboard that the not-found page looked for, as the route named it. */
export interface NotFoundDagboard {
  /** Its bucket, such as `_private`, where the route named one. */
  bucket?: string;
  /** Its name, where the route named one. */
  name?: string;
  /** The scope's private bucket, the user's own. */
  privateBucket: string;
}
