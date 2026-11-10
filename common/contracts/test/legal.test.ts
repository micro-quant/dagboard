import { describe, expect, it } from 'vitest';
import {
  appliesTo,
  LEGAL_DOCUMENTS,
  legalDocument,
  legalDocuments,
  legalPage,
  legalProblems,
  PLACEHOLDER_DOCUMENT_ID,
  TERMLY,
  type LegalDocument,
  type PlanIds,
} from '../src/legal.ts';

/** The plans that a multi-user document's tiers may name. */
const PLANS: PlanIds = { plans: ['free', 'plus', 'max', 'pro', 'enterprise'].map((id) => ({ id })) };

/** A document on Termly, for both editions, with `changes`. */
const doc = (changes: Partial<LegalDocument> = {}): LegalDocument => ({
  path: 'terms',
  title: 'Terms of Service',
  document: `${TERMLY}/document/terms-of-service/c0bd65e2-668f-436f-888f-61b9d29427e1`,
  version: 1,
  editions: ['mu', 'su'],
  ...changes,
});

/** The documents the pages show: those that aren't placeholders. */
const published = LEGAL_DOCUMENTS.filter((doc) => doc.placeholder === undefined);

/** A placeholder for counsel's text, for some tiers of the multi-user edition. */
const addendum = doc({
  path: 'external-sharing-addendum',
  title: 'External-sharing addendum',
  document: `${TERMLY}/document/external-sharing-addendum/${PLACEHOLDER_DOCUMENT_ID}`,
  editions: ['mu'],
  tiers: ['pro', 'enterprise'],
  placeholder: true,
});

const problemsOf = (...documents: LegalDocument[]) => legalProblems({ documents }, PLANS);

describe('the legal documents', () => {
  it('are a list the pages can show', () => {
    expect(legalProblems({ documents: [...LEGAL_DOCUMENTS] }, PLANS)).toEqual([]);
  });

  it("are today's four, in both editions and every tier, at version 1", () => {
    expect(published.map(({ path, title }) => [path, title])).toEqual([
      ['terms', 'Terms of Service'],
      ['privacy', 'Privacy Policy'],
      ['cookies', 'Cookie Policy'],
      ['disclaimer', 'Disclaimer'],
    ]);
    for (const { path, version, editions, tiers } of published) {
      expect([version, editions, tiers], path).toEqual([1, ['mu', 'su'], undefined]);
    }
  });

  it("have none of the multi-user edition's alone, which it keeps itself, and no placeholder", () => {
    expect(LEGAL_DOCUMENTS).toEqual(published);
    expect(LEGAL_DOCUMENTS.filter(({ editions }) => !editions.includes('su'))).toEqual([]);
  });

  it('have a page each at /legal/<path>', () => {
    expect(legalPage('terms')).toBe('/legal/terms');
  });
});

describe('legalDocuments', () => {
  it("gives each edition's, in the list's order", () => {
    expect(legalDocuments('mu')).toEqual(published);
    expect(legalDocuments('su')).toEqual(published);
  });

  it('gives the documents for every tier', () => {
    expect(legalDocuments('mu', 'free')).toEqual(published);
    expect(legalDocuments('su', 'subscription')).toEqual(published);
  });

  it('leaves out the placeholders, which no page shows', () => {
    const documents = [...LEGAL_DOCUMENTS, addendum];
    expect(legalProblems({ documents }, PLANS)).toEqual([]);
    expect(legalDocuments('mu', 'pro', documents)).toEqual(published);
    expect(legalDocument(addendum.path, documents)).toBe(addendum);
    expect(legalDocument(addendum.path)).toBeUndefined();
    expect(legalDocument('terms')?.title).toBe('Terms of Service');
    expect(legalDocument('sla')).toBeUndefined();
  });

  it("gives an edition's documents of another list, such as the multi-user edition's own added to it", () => {
    const sla = doc({ path: 'sla', title: 'SLA', document: `${TERMLY}/document/sla/1d0b4daa-45bc-44dc-b7e8-c7d810a4ae37`, editions: ['mu'] });
    const documents = [...LEGAL_DOCUMENTS, sla];
    expect(legalProblems({ documents }, PLANS)).toEqual([]);
    expect(legalDocuments('mu', undefined, documents)).toEqual([...published, sla]);
    expect(legalDocuments('su', undefined, documents)).toEqual(published);
  });
});

describe('appliesTo', () => {
  const dpa = doc({ path: 'dpa', title: 'Data Processing Agreement', editions: ['mu'], tiers: ['pro', 'enterprise'] });

  it('takes a document with no tiers for every tier of its editions', () => {
    expect(appliesTo(doc({ editions: ['mu'] }), 'mu')).toBe(true);
    expect(appliesTo(doc({ editions: ['mu'] }), 'mu', 'free')).toBe(true);
    expect(appliesTo(doc({ editions: ['mu'] }), 'su')).toBe(false);
  });

  it("takes one with tiers for its tiers, and for its editions' pages", () => {
    expect(legalProblems({ documents: [dpa] }, PLANS)).toEqual([]);
    expect(appliesTo(dpa, 'mu')).toBe(true);
    expect(appliesTo(dpa, 'mu', 'pro')).toBe(true);
    expect(appliesTo(dpa, 'mu', 'free')).toBe(false);
    expect(appliesTo(dpa, 'su')).toBe(false);
  });
});

describe('legalProblems', () => {
  it('finds an empty list', () => {
    expect(legalProblems({ documents: [] }, PLANS)).toEqual(['the list has no documents']);
  });

  it('finds a path that is no page, and one listed twice', () => {
    expect(problemsOf(doc({ path: 'Terms of Service' }))).toEqual(["the path Terms of Service isn't lower-case letters, digits and hyphens"]);
    expect(problemsOf(doc(), doc({ document: `${TERMLY}/document/disclaimer/300cfb2f-1b40-4354-b68f-3016a5a60593` }))).toEqual([
      'the path terms is listed twice',
    ]);
  });

  it('finds a document with no title', () => {
    expect(problemsOf(doc({ title: ' ' }))).toEqual(['terms has no title']);
  });

  it("finds a document that isn't on Termly, and one that's another's", () => {
    for (const address of [
      'https://example.com/document/terms-of-service/c0bd65e2-668f-436f-888f-61b9d29427e1',
      'http://app.termly.io/document/terms-of-service/c0bd65e2-668f-436f-888f-61b9d29427e1',
      `${TERMLY}/terms-of-service`,
      `${TERMLY}/document/terms-of-service/c0bd65e2-668f-436f-888f-61b9d29427e1?lang=fr`,
      'not an address',
    ]) {
      expect(problemsOf(doc({ document: address })), address).toEqual([`terms's document isn't a document on Termly: ${address}`]);
    }
    expect(problemsOf(doc(), doc({ path: 'privacy' }))).toEqual(["privacy's document is another one's too"]);
  });

  it("finds a version that isn't a whole number of 1 or more", () => {
    for (const version of [0, -1, 1.5, '2' as unknown as number]) {
      expect(problemsOf(doc({ version })), String(version)).toEqual([`terms's version ${version} isn't a whole number of 1 or more`]);
    }
  });

  it('finds a document for no edition, or one that is no edition, or twice', () => {
    expect(problemsOf(doc({ editions: [] }))).toEqual(['terms applies to no edition']);
    expect(problemsOf(doc({ editions: ['mu', 'enterprise' as 'mu'] }))).toEqual(["terms applies to enterprise, which isn't an edition"]);
    expect(problemsOf(doc({ editions: ['su', 'su'] }))).toEqual(['terms names an edition twice']);
    expect(problemsOf({ ...doc(), editions: undefined as unknown as ['mu'] })).toEqual(['terms applies to no edition']);
  });

  it("finds tiers that are none, twice, or no plan of the multi-user edition's", () => {
    expect(problemsOf(doc({ tiers: [] }))).toEqual(['terms applies to no tier']);
    expect(problemsOf(doc({ tiers: ['pro', 'pro'] }))).toEqual(['terms names a tier twice']);
    expect(problemsOf(doc({ tiers: ['Pro'] }))).toEqual(["terms's tier Pro isn't lower-case letters, digits and hyphens"]);
    expect(problemsOf(doc({ editions: ['mu'], tiers: ['team'] }))).toEqual(["terms applies to team, which isn't a plan"]);
    // The single-user edition's tiers aren't in a table yet
    expect(problemsOf(doc({ editions: ['su'], tiers: ['subscription'] }))).toEqual([]);
  });

  it('finds a placeholder away from its address, and a document at it that is no placeholder', () => {
    const placeholder = `${TERMLY}/document/terms-of-service/${PLACEHOLDER_DOCUMENT_ID}`;
    expect(problemsOf(doc({ document: placeholder, placeholder: true }))).toEqual([]);
    expect(problemsOf(doc({ placeholder: true }))).toEqual(["terms is a placeholder, at an address that isn't one"]);
    expect(problemsOf(doc({ document: placeholder }))).toEqual(["terms is at a placeholder's address, and isn't marked as one"]);
    expect(problemsOf(doc({ document: placeholder, placeholder: false as unknown as true }))).toEqual(["terms's placeholder is false, not true"]);
  });

  it("finds a key a document doesn't have", () => {
    expect(problemsOf({ ...doc(), tier: ['pro'] } as LegalDocument)).toEqual(["terms has tier, which a document doesn't have"]);
  });
});
