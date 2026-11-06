// What the edition adds to the shared shell's Learn more: its pages, its links out, its legal
// documents and what About says of it.
import type { LegalDocument } from '@microquant/contracts/legal';

/**
 * A page of the edition's that Learn more lists after Docs, such as the single-user app's Pro &
 * Enterprise.
 */
interface LearnMorePage {
  title: string;
  icon: string;
  /** Its route. */
  to: string;
  /** What the badge on its right says, such as Upcoming. */
  badge?: string;
}

/** A link out that Learn more lists after Show tips again, such as Discord, which opens in a new tab. */
interface LearnMoreLink {
  title: string;
  icon: string;
  href: string;
}

/** What the edition adds to the shared shell's Learn more and its pages. */
export interface LearnMoreSlot {
  /** Its own pages, after Docs. */
  pages?: LearnMorePage[];
  /** Its links out, after Show tips again. */
  links?: LearnMoreLink[];
  /**
   * microQuant's legal documents for the edition (`legalDocuments` of `@microquant/contracts/legal`),
   * each a page at `legalPage(path)`, in About's order. Learn more lists the Terms of Service and the
   * Privacy Policy among them. Without them, there are no legal pages.
   */
  legal?: readonly LegalDocument[];
  /** What About says of where the edition runs, after what it builds. */
  about?: string;
}
