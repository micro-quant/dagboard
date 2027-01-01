// The dagboard.ai site's pages that the app's release carries, which the host serves outside
// the app's router: the docs, at /docs/ and /docs/<page>/, microQuant's legal documents, at
// /legal/<path>/, the gallery, at /samples/, and the landing page, at the root. A link to one loads
// it, as a page of its own.
import type { PageLink, SitePages } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { WEBSITE_PATH } from './home-path.ts';
import { legalPage } from './legal.ts';

/** The docs' and the legal documents' pages, as the shared shell's `sitePages` slot. */
export const SITE_PAGES: SitePages = {
  docs: (page) => (page === undefined ? '/docs/' : `/docs/${page}/`),
  legal: legalPage,
};

/** The gallery, which the sidebar's Samples, the home's and the prompt's links, and a sample that didn't open link. */
export const GALLERY: PageLink = { to: '/samples/', reloadDocument: true };

/**
 * The landing page, which the sidebar's Visit website links. A device that has opened the app is sent
 * from it to the app's home, but not from this link, whose fragment says it's the app's.
 */
export const LANDING: PageLink = { to: WEBSITE_PATH, reloadDocument: true };
