// The sample dagboards, which the app's gallery opens from the bundles its build packs
// (pack.ts). Each sample has a dagboard, a .dgb file in the default library, and the
// snapshot its first compute gives, in snapshots/<file>.json, which test/pyodide/ records on
// Pyodide. The library's dagboards/index.json lists them: this module imports a copy of it,
// src/index.json, for the app's pages, with nothing that only Node has, so that neither they nor
// the typecheck need the release's archive. npm run pin writes the copy when it pins the release
// that holds the samples, and the tests check it against the release's.

import index from './index.json' with { type: 'json' };

export interface Sample {
  /** Its dagboard's id, which is its title: its file is the library's dagboards/<id>.dgb. */
  id: string;
  /** The name of its other files: snapshots/<file>.json, the library's answers/<file>.json, and <file>.zip in the app's samples/. */
  file: string;
  /** What it shows, in one line. */
  line: string;
  /** Its tags, `sample` among them. */
  tags: string[];
  /** Where its data comes from, as a sentence its dagboard's description ends with. */
  credit: string;
  /** The terms its data is under. */
  licence: string;
  /**
   * Its place in the welcome's one row of samples, 1 first, so the row shows a varied mix.
   * The welcome fills the row's other places with the other samples, in the index's order.
   */
  featured?: number;
  /** Its section in the gallery. */
  category: SampleCategory;
}

/**
 * The gallery's sections, in its order. Finance, which has the most samples, comes last,
 * so the gallery opens on the other domains.
 */
export const CATEGORIES = ['Operations', 'Sport', 'Science and weather', 'Forecasting', 'Statistics', 'Health', 'Energy', 'Logistics', 'Marketing and sales', 'Public data', 'Finance'] as const;
export type SampleCategory = (typeof CATEGORIES)[number];

/** The gallery's sections: each category's samples, in CATEGORIES' order, leaving out the empty ones. */
export function sampleSections<T extends { category: SampleCategory }>(samples: readonly T[]): { category: SampleCategory; samples: T[] }[] {
  return CATEGORIES.map((category) => ({ category, samples: samples.filter((sample) => sample.category === category) }))
    .filter((section) => section.samples.length > 0);
}

/**
 * The samples mixed across the categories, as the home's row shows them: each section's
 * first, in CATEGORIES' order, then each one's second, and so on.
 */
export function mixedSamples<T extends { category: SampleCategory }>(samples: readonly T[]): T[] {
  const sections = sampleSections(samples).map((section) => section.samples);
  const longest = Math.max(0, ...sections.map((section) => section.length));
  return Array.from({ length: longest }, (_, at) => sections.flatMap((section) => section.slice(at, at + 1))).flat();
}

/**
 * How many chips the home's row of samples shows, the first of mixedSamples, and each source's row
 * under it, so a row stays one short line before All samples, whose gallery has them all.
 */
export const HOME_CHIPS = 5;

/** The tag every sample has. */
export const SAMPLE_TAG = 'sample';

/** The licence of a sample whose data is made up. */
export const SYNTHETIC = 'None needed: the data is made up.';

/** The samples, in the order the gallery shows each category's (sampleSections) and the welcome shows them: the library's index. */
export const SAMPLES: Sample[] = index.samples as Sample[];

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

/**
 * The samples of an index in the library's format, such as a default source's `dagboards/index.json`,
 * checked as the app's pages need them. Throws on an entry that lacks a field, or has one of another
 * type, an unknown category, or a file or id another entry has, naming `where` and the entry.
 */
export function parseSampleIndex(value: unknown, where: string): Sample[] {
  const listed = typeof value === 'object' && value !== null && Array.isArray((value as { samples?: unknown }).samples) ? (value as { samples: unknown[] }).samples : undefined;
  if (listed === undefined) {
    throw new Error(`${where} lists no samples: it has no "samples" array`);
  }
  const ids = new Set<string>();
  const files = new Set<string>();
  return listed.map((entry, at) => {
    const fields = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    const { id, file, line, tags, credit, licence, category, featured } = fields;
    const wrong = [
      typeof id !== 'string' && 'id', typeof file !== 'string' && 'file', typeof line !== 'string' && 'line', !isStrings(tags) && 'tags',
      typeof credit !== 'string' && 'credit', typeof licence !== 'string' && 'licence',
      !CATEGORIES.includes(category as SampleCategory) && 'category', featured !== undefined && !Number.isInteger(featured) && 'featured',
    ].filter((name) => name !== false);
    if (wrong.length > 0) {
      throw new Error(`The sample ${at + 1}${typeof id === 'string' ? `, "${id}",` : ''} of ${where} has a missing or wrong ${wrong.join(', ')}`);
    }
    if (ids.has(id as string) || files.has(file as string)) {
      throw new Error(`${where} lists the sample "${String(id)}", or its file ${String(file)}, twice`);
    }
    ids.add(id as string);
    files.add(file as string);
    return {
      id, file, line, tags, credit, licence, category, ...(featured !== undefined && { featured }),
    } as Sample;
  });
}
