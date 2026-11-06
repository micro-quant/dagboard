// The spotlight's words, for an edition whose own differ from studio's.
import type { CategoryWords } from '../../../overlays/spotlight/spotlight-categories.ts';
import type { SpotlightSearchType } from '../../../overlays/spotlight/spotlight-context.ts';

/** The words of the spotlight, for an edition whose own differ from studio's. */
export interface SearchWords {
  /**
   * A category's name, as its group's title, its New button's label, such as "Dagboards" and "New
   * dagboard", and what it says with nothing in it, over `empty`. Studio's: "Dashboards" and "New
   * Dashboard", "Logic Bricks" and "New Logic Brick", and "Link Bricks", with no New button, and
   * "No Link Bricks yet".
   */
  categories?: Partial<Record<SpotlightSearchType, CategoryWords>>;
  /** What a category with nothing in it says. Studio's: "No results in this category...". */
  empty?: string;
  /** What a category says when nothing in it matches the search. Studio's: as `empty`. */
  noMatch?: string;
  /** The Appearance setting that picks the search's results, in Settings. Studio's: "Spotlight Results". */
  resultsLabel?: string;
}
