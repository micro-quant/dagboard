// licenses.txt as the Licences page reads it: its groups under their headings, with their
// own lines, and their entries, whose header holds the name and fields and whose text follows, even
// when a licence's text has a rule of its own, and the text that entries listed together share;
// the search over them; and the charting libraries among them, which the page credits.
import { describe, expect, it } from 'vitest';
import { chartingCredits, entryMatches, parseLicences } from './licences.ts';

const RULE = '-'.repeat(80);
const heading = (title: string) => ['='.repeat(80), title, '='.repeat(80)];

const TEXT = [
  'dagboard.ai ships the third-party software below, under these licences.',
  '',
  ...heading('npm packages'),
  '',
  RULE,
  'zustand 5.0.3',
  'License: MIT',
  'Source: https://github.com/pmndrs/zustand',
  RULE,
  'MIT License',
  '',
  'Copyright (c) 2019 Paul Henschel',
  '',
  RULE,
  'tslib 2.8.1',
  'License: 0BSD',
  RULE,
  'Permission to use, copy, modify, and/or distribute this software.',
  RULE,
  'A rule of its own, inside the text, which opens nothing.',
  '',
  ...heading('Icon sets'),
  '',
  'Tabler Icons 3.49.0 (tabler), by Paweł Kuna (https://github.com/tabler/tabler-icons)',
  'License: MIT',
  '',
  ...heading('Data'),
  '',
  "The brick libraries ship these public datasets, with where they're from and how to cite them.",
  '',
  RULE,
  'examples/data/co2_mauna_loa_monthly.csv',
  RULE,
  'The monthly mean CO2 at Mauna Loa Observatory, Hawaii.',
  'License: A work of the US government, in the public domain.',
  '',
].join('\n');

describe("the licences' file", () => {
  it('has its intro, then its groups under their headings, with their entries in order', () => {
    const { intro, groups } = parseLicences(TEXT);
    expect(intro).toBe('dagboard.ai ships the third-party software below, under these licences.');
    expect(groups.map(({ title, entries }) => [title, entries.map((entry) => entry.title)])).toEqual([
      ['npm packages', ['zustand 5.0.3', 'tslib 2.8.1']],
      ['Icon sets', []],
      ['Data', ['examples/data/co2_mauna_loa_monthly.csv']],
    ]);
  });

  it("takes an entry's header lines after its name as its fields, and the rest up to the next entry as its text", () => {
    const [npm] = parseLicences(TEXT).groups;
    expect(npm!.entries[0]).toEqual({
      title: 'zustand 5.0.3',
      fields: ['License: MIT', 'Source: https://github.com/pmndrs/zustand'],
      text: 'MIT License\n\nCopyright (c) 2019 Paul Henschel',
    });
  });

  it("keeps a rule that opens no header in its licence's text", () => {
    const [npm] = parseLicences(TEXT).groups;
    expect(npm!.entries[1]!.text).toBe(`Permission to use, copy, modify, and/or distribute this software.\n${RULE}\nA rule of its own, inside the text, which opens nothing.`);
  });

  it('gives each entry of a shared text, whose headers come one after the other, that text', () => {
    const shared = [
      ...heading('npm packages'),
      ...[RULE, '@mantine/core 8.3.0', 'License: MIT', RULE, '@mantine/hooks 8.3.0', 'License: MIT', RULE, 'MIT License', '', 'Copyright (c) 2021 Vitaly Rtishchev', ''],
      ...[RULE, 'zustand 5.0.3', 'License: MIT', RULE, 'MIT License', RULE, 'Not a package', 'License: none', RULE, ''],
    ].join('\n');
    expect(parseLicences(shared).groups[0]!.entries).toEqual([
      { title: '@mantine/core 8.3.0', fields: ['License: MIT'], text: 'MIT License\n\nCopyright (c) 2021 Vitaly Rtishchev' },
      { title: '@mantine/hooks 8.3.0', fields: ['License: MIT'], text: 'MIT License\n\nCopyright (c) 2021 Vitaly Rtishchev' },
      // A header after a text is an entry of its own
      { title: 'zustand 5.0.3', fields: ['License: MIT'], text: 'MIT License' },
      { title: 'Not a package', fields: ['License: none'], text: '' },
    ]);
  });

  it("keeps a group's own lines, before its first entry, as its intro", () => {
    const [, icons, data] = parseLicences(TEXT).groups;
    expect(icons!.intro).toBe('Tabler Icons 3.49.0 (tabler), by Paweł Kuna (https://github.com/tabler/tabler-icons)\nLicense: MIT');
    expect(data!.intro).toBe("The brick libraries ship these public datasets, with where they're from and how to cite them.");
    expect(data!.entries[0]!.fields).toEqual([]);
  });

  it('finds an entry by its name, its fields or its text, in any case, and every entry for no words', () => {
    const [zustand] = parseLicences(TEXT).groups[0]!.entries;
    expect(entryMatches(zustand!, 'ZUSTAND')).toBe(true);
    expect(entryMatches(zustand!, 'mit')).toBe(true);
    expect(entryMatches(zustand!, 'henschel')).toBe(true);
    expect(entryMatches(zustand!, '  ')).toBe(true);
    expect(entryMatches(zustand!, 'apache')).toBe(false);
  });

  it("credits the charting libraries the build ships, with TradingView's notice and link, and none it doesn't", () => {
    expect(chartingCredits(parseLicences(TEXT))).toEqual([]);
    const shipped = [
      ...heading('npm packages'),
      ...[RULE, 'lightweight-charts 5.2.1', 'License: Apache-2.0', RULE, 'Apache License', ''],
      ...[RULE, 'echarts 5.6.0', 'License: Apache-2.0', RULE, 'Apache License', ''],
    ].join('\n');
    expect(chartingCredits(parseLicences(shipped))).toEqual([
      { name: 'Apache ECharts', href: 'https://echarts.apache.org/', notice: undefined },
      {
        name: 'TradingView Lightweight Charts™',
        href: 'https://www.tradingview.com/',
        notice: 'TradingView Lightweight Charts™ Copyright (c) 2025 TradingView, Inc.',
      },
    ]);
  });
});
