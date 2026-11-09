// The file's layout: the licence files a package or a wheel holds, the rules and headings between
// sections, the clean-up each licence text gets, and the sections that share one text.
/** A package's licence files: LICENSE, LICENCE, COPYING and NOTICE, with any suffix. */
export const LICENSE_FILE = /^(licen[cs]e|copying|notice)([-._].*)?$/i;

export const RULE = '-'.repeat(80);
export const heading = (title: string) => `${'='.repeat(80)}\n${title}\n${'='.repeat(80)}`;
export const text = (contents: string) => contents.replace(/\r\n?/g, '\n').replace(/\s+$/, '');

/** A package's section: its header's lines, such as its name and its licence, and its licence text. */
export interface Section {
  header: string[];
  text: string;
  /** Whether the text is a licence the package ships, which another package with the same text shares. */
  shared: boolean;
}

/**
 * The sections, each text printed once: a section whose text is the same as an earlier one's goes
 * with it, its header after that one's, and the text follows the last of them. The headers stay
 * one to a package, each between two rules, so every package is still named with its version,
 * licence and source. Licences such as MIT ask that their notice go with every copy, not once for
 * each package, and a text that differs by a copyright line or a year is its own section.
 */
export function grouped(sections: readonly Section[]): string {
  const groups = new Map<string, Section[]>();
  sections.forEach((section, at) => {
    const key = section.shared ? `text:${section.text}` : `own:${at}`;
    groups.set(key, [...(groups.get(key) ?? []), section]);
  });
  return [...groups.values()]
    .map((members) => [...members.flatMap(({ header }) => [RULE, ...header]), RULE, members[0]!.text].join('\n'))
    .join('\n\n');
}
