// The edition's docs, as Learn more's Docs and Search read them, and where the host serves the
// docs and legal pages outside the router.

/** A page of the edition's docs, at /docs/<path>, with the line that describes it. */
export interface DocPage {
  path: string;
  title: string;
  description: string;
}

/** An <h2> or <h3> heading of a docs page, with the id that links to it. */
export interface DocHeading {
  depth: number;
  text: string;
  id: string;
}

/**
 * A docs page as the edition renders it: its title, its headings, and its HTML, with no title, whose
 * links are placed in the app (`data-to`) or name what it opens (`data-action`).
 */
export interface RenderedDoc {
  title: string;
  headings: DocHeading[];
  html: string;
}

/** The edition's docs, which Learn more's Docs opens at /docs, and Search finds. */
export interface DocsSlot {
  /** The first page, at /docs, which lists the others. */
  home: DocPage;
  /** The others, in their menu's order. */
  pages: readonly DocPage[];
  /** Loads a page, when it opens. Without it, the docs are the host's pages (`sitePages`). */
  load?: (page: DocPage) => Promise<RenderedDoc>;
  /** Loads every page's headings, by its path, once the user types in Search. */
  loadHeadings: () => Promise<Record<string, DocHeading[]>>;
}

/**
 * The paths of the edition's docs and legal pages when the host serves them outside the router, such
 * as the single-user app's, which are the dagboard.ai site's. A link to one loads it.
 */
export interface SitePages {
  /** The path of the docs' page at `page`, or of their first page without it. */
  docs: (page?: string) => string;
  /** The path of the legal document at `path`. */
  legal: (path: string) => string;
}
