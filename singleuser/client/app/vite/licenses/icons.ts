// The icon sets' part: the sets the app draws, from the icon subset, and their section.
import { readFileSync } from 'node:fs';
import { SUBSET, type IconSet } from '../icon-subset.ts';

/** The icon sets' section: each set's name, version, author and licence. */
export function iconSetsSection(sets: IconSet[]): string {
  return sets
    .map(({ prefix, info }) => {
      const link = (url?: string) => (url ? ` (${url})` : '');
      return [
        `${info.name}${info.version ? ` ${info.version}` : ''} (${prefix}), by ${info.author.name}${link(info.author.url)}`,
        `License: ${info.license.title}${link(info.license.url)}`,
      ].join('\n');
    })
    .join('\n\n');
}

/** The sets of the app's icon subset. */
export const subsetSets = (): IconSet[] => JSON.parse(readFileSync(SUBSET, 'utf8')) as IconSet[];
