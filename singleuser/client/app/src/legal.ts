// microQuant's legal documents: the single-user edition's of the one list that studio and the
// site read too (@microquant/contracts/legal), kept in Termly as microquant.io's are, each
// the dagboard.ai site's page at /legal/<path>/, which the app's release carries and which shows the
// document in a frame.
import { legalDocuments, type LegalDocument } from '@microquant/contracts/legal';

// TERMLY is the one origin besides the app's that the app's pages may frame (vite/headers.ts)
export { TERMLY, type LegalDocument } from '@microquant/contracts/legal';

/** The documents, in About's order. */
export const LEGAL: readonly LegalDocument[] = legalDocuments('su');

/** The page of the document at `path`, the site's. */
export const legalPage = (path: string) => `/legal/${path}/`;
