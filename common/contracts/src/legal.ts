// microQuant's legal documents: one list, legal/documents.json, that the single-user
// app's legal pages and the dagboard.ai site's read, so they don't drift, and that the multi-user
// edition adds its own documents to. The documents are kept and published in Termly,
// and each page shows its document in a frame.
import list from '../legal/documents.json' with { type: 'json' };

/** Where the documents are: the one origin that the pages frame them from, which their CSPs allow. */
export const TERMLY = 'https://app.termly.io';

/** An edition of microQuant: the multi-user one, studio, or the single-user one, the app and the site. */
export type Edition = 'mu' | 'su';

/** A legal document. */
export type LegalDocument = {
  /** Its page's path, such as `terms`: `/legal/terms` in studio and the app, `/terms/` on the site. */
  path: string;
  title: string;
  /** Its address on Termly. */
  document: string;
  /** Its version, from 1. It goes up when a change to the document must be accepted again. */
  version: number;
  /** The editions it applies to. */
  editions: Edition[];
  /** The tiers it applies to, by plan id, such as `pro`. Without it, every tier. */
  tiers?: string[];
  /**
   * Set while the document is a placeholder for counsel's text, at the address `PLACEHOLDER_DOCUMENT_ID`
   * names: it's on no page, and what it gates stays off unless the server allows placeholders. Counsel's text replaces
   * it with its address on Termly, a version up, and without this.
   */
  placeholder?: true;
};

/** The list in legal/documents.json, in the order the pages list them. */
export type LegalList = { documents: LegalDocument[] };

/** The documents in legal/documents.json, placeholders included. */
export const LEGAL_DOCUMENTS: readonly LegalDocument[] = (list as LegalList).documents;

/** The id on Termly of a placeholder's address, which no document of Termly's has. */
export const PLACEHOLDER_DOCUMENT_ID = '00000000-0000-0000-0000-000000000000';

/** Whether `doc` applies to `edition`, and, given a tier, to that tier too. */
export const appliesTo = (doc: LegalDocument, edition: Edition, tier?: string): boolean =>
  doc.editions.includes(edition) && (tier === undefined || doc.tiers === undefined || doc.tiers.includes(tier));

/**
 * The documents of `documents`, the list by default, that apply to `edition`, and, given a tier, to that tier too, in
 * their order: those the pages show, without the placeholders.
 */
export const legalDocuments = (edition: Edition, tier?: string, documents: readonly LegalDocument[] = LEGAL_DOCUMENTS): LegalDocument[] =>
  documents.filter((doc) => doc.placeholder === undefined && appliesTo(doc, edition, tier));

/** The document at `path` in `documents`, the list by default, placeholder or not. */
export const legalDocument = (path: string, documents: readonly LegalDocument[] = LEGAL_DOCUMENTS): LegalDocument | undefined =>
  documents.find((doc) => doc.path === path);

/** The page of the document at `path` in studio, whose shell has it. */
export const legalPage = (path: string) => `/legal/${path}`;

const KEYS = new Set(['path', 'title', 'document', 'version', 'editions', 'tiers', 'placeholder']);
const ID = /^[a-z][a-z0-9-]*$/;
// Such as /document/terms-of-service/c0bd65e2-668f-436f-888f-61b9d29427e1
const TERMLY_DOCUMENT = /^\/document\/[a-z-]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether `address` is a document on Termly. */
function onTermly(address: string): boolean {
  try {
    const url = new URL(address);
    return url.origin === TERMLY && TERMLY_DOCUMENT.test(url.pathname) && url.search === '' && url.hash === '';
  } catch {
    return false;
  }
}

/** The plans that a multi-user document's tiers must name, by id: the plans table, or any list of plans. */
export type PlanIds = { plans: readonly { id: string }[] };

/** What's wrong with a list, one line per problem: empty when the pages can show it. */
export function legalProblems(legal: LegalList, plans: PlanIds): string[] {
  const problems: string[] = [];
  if (legal.documents.length === 0) problems.push('the list has no documents');
  const seen: SeenDocuments = { paths: new Set(), addresses: new Set() };
  const planIds = new Set(plans.plans.map((plan) => plan.id));
  for (const doc of legal.documents) {
    problems.push(...documentProblems(doc, seen, planIds));
  }
  return problems;
}

/** The paths and Termly addresses of the documents checked so far, which no two may share. */
type SeenDocuments = { paths: Set<string>; addresses: Set<string> };

// What's wrong with one document of the list, in the order legalProblems reports it
function documentProblems(doc: LegalDocument, seen: SeenDocuments, planIds: ReadonlySet<string>): string[] {
  const name = String(doc.path);
  const problems: string[] = [];
  for (const key of Object.keys(doc)) {
    if (!KEYS.has(key)) problems.push(`${name} has ${key}, which a document doesn't have`);
  }
  if (typeof doc.path !== 'string' || !ID.test(doc.path)) {
    problems.push(`the path ${name} isn't lower-case letters, digits and hyphens`);
  } else if (seen.paths.has(doc.path)) {
    problems.push(`the path ${name} is listed twice`);
  }
  seen.paths.add(doc.path);
  if (typeof doc.title !== 'string' || doc.title.trim() === '') problems.push(`${name} has no title`);
  problems.push(...addressProblems(doc, name, seen.addresses));
  if (!(Number.isSafeInteger(doc.version) && doc.version >= 1)) {
    problems.push(`${name}'s version ${String(doc.version)} isn't a whole number of 1 or more`);
  }
  const editions: unknown[] = Array.isArray(doc.editions) ? doc.editions : [];
  problems.push(...editionProblems(editions, name));
  if (doc.tiers !== undefined) problems.push(...tierProblems(doc.tiers, editions, name, planIds));
  return problems;
}

// The document's address on Termly, and whether it's a placeholder's
function addressProblems(doc: LegalDocument, name: string, addresses: Set<string>): string[] {
  const problems: string[] = [];
  if (typeof doc.document !== 'string' || !onTermly(doc.document)) {
    problems.push(`${name}'s document isn't a document on Termly: ${String(doc.document)}`);
  } else if (addresses.has(doc.document)) {
    problems.push(`${name}'s document is another one's too`);
  }
  addresses.add(doc.document);
  if (doc.placeholder !== undefined && doc.placeholder !== true) {
    problems.push(`${name}'s placeholder is ${String(doc.placeholder)}, not true`);
  } else if (typeof doc.document === 'string') {
    const atPlaceholder = doc.document.endsWith(`/${PLACEHOLDER_DOCUMENT_ID}`);
    if (doc.placeholder && !atPlaceholder) problems.push(`${name} is a placeholder, at an address that isn't one`);
    if (!doc.placeholder && atPlaceholder) problems.push(`${name} is at a placeholder's address, and isn't marked as one`);
  }
  return problems;
}

function editionProblems(editions: readonly unknown[], name: string): string[] {
  const problems: string[] = [];
  if (editions.length === 0) problems.push(`${name} applies to no edition`);
  for (const edition of editions) {
    if (edition !== 'mu' && edition !== 'su') problems.push(`${name} applies to ${String(edition)}, which isn't an edition`);
  }
  if (new Set(editions).size !== editions.length) problems.push(`${name} names an edition twice`);
  return problems;
}

// A multi-user document's tiers must be plans: the single-user edition's tiers aren't in a table
function tierProblems(value: unknown, editions: readonly unknown[], name: string, planIds: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const tiers: unknown[] = Array.isArray(value) ? value : [];
  if (tiers.length === 0) problems.push(`${name} applies to no tier`);
  if (new Set(tiers).size !== tiers.length) problems.push(`${name} names a tier twice`);
  const multiUserOnly = editions.length === 1 && editions[0] === 'mu';
  for (const tier of tiers) {
    if (typeof tier !== 'string' || !ID.test(tier)) {
      problems.push(`${name}'s tier ${String(tier)} isn't lower-case letters, digits and hyphens`);
    } else if (multiUserOnly && !planIds.has(tier)) {
      problems.push(`${name} applies to ${tier}, which isn't a plan`);
    }
  }
  return problems;
}
