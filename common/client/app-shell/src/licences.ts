// The third-party licences the app ships, as the Licences page shows them: read
// from licenses.txt, which vite/licenses.ts writes as groups under a heading between two rules of
// `=`, each with its entries, a header between two rules of `-` and then their text, after any
// lines of its own, as the icon sets' and the data's intro are. Entries that share a text have
// their headers one after the other, the rule that closes one opening the next, and the text once
// after the last: each of them gets that text.

/** An entry of a group: a package, or a data file, with its header's fields and its text. */
export interface LicenceEntry {
  /** The header's first line: the package's name and version, or the file's path. */
  title: string;
  /** The header's other lines, such as `License: MIT`. */
  fields: string[];
  /** The licence files' text, or the data file's description, source and licence. */
  text: string;
}

/** A group of entries, such as the npm packages, under its heading. */
interface LicenceGroup {
  title: string;
  /** What comes before its first entry: a line of its own, or the icon sets' list. */
  intro: string;
  entries: LicenceEntry[];
}

export interface Licences {
  /** What comes before the first group. */
  intro: string;
  groups: LicenceGroup[];
}

const HEADING = /^={80}$/;
const RULE = /^-{80}$/;

// Where the header that a rule at `at` opens ends, at its closing rule, a few lines of text later:
// a licence's own text can have a rule too, which opens nothing
function headerEnd(lines: string[], at: number): number | undefined {
  if (!RULE.test(lines[at]!)) {
    return undefined;
  }
  for (let next = at + 1; next < lines.length && next <= at + 6; next++) {
    if (RULE.test(lines[next]!)) {
      return next > at + 1 ? next : undefined;
    }
    if (lines[next]!.trim() === '') {
      return undefined;
    }
  }
  return undefined;
}

// Where a package's header that the rule at `at` opens ends, a name and then its licence's field:
// a rule that closes a header and opens such a header too stacks the two, which share a text, while
// a rule that opens one of a licence's own lines stays in that text
function packageHeaderEnd(lines: string[], at: number): number | undefined {
  const end = headerEnd(lines, at);
  return end !== undefined && end > at + 2 && lines[at + 2]!.startsWith('License: ') ? end : undefined;
}

// The lines, trimmed of the blank ones at either end, as one text
const joined = (lines: string[]): string => lines.join('\n').trim();

/** The groups and entries of licenses.txt's `text`. */
export function parseLicences(text: string): Licences {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const intro: string[] = [];
  const groups: LicenceGroup[] = [];
  let group: { title: string; intro: string[]; entries: LicenceEntry[] } | undefined;
  let entry: { header: string[]; text: string[] } | undefined;
  // The headers of the entries before this one that had no text of their own, which share its text
  let sharing: string[][] = [];
  // `next`: whether another header follows, whose text an entry without one shares
  const endEntry = (next: boolean) => {
    if (group !== undefined && entry !== undefined) {
      const text = joined(entry.text);
      if (next && text === '') {
        sharing.push(entry.header);
      } else {
        for (const [title = '', ...fields] of [...sharing, entry.header]) {
          group.entries.push({ title, fields, text });
        }
        sharing = [];
      }
    }
    entry = undefined;
  };
  const endGroup = () => {
    endEntry(false);
    if (group !== undefined) {
      groups.push({ title: group.title, intro: joined(group.intro), entries: group.entries });
    }
    group = undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (HEADING.test(line) && HEADING.test(lines[i + 2] ?? '')) {
      endGroup();
      group = { title: lines[i + 1]!.trim(), intro: [], entries: [] };
      i += 2;
    } else if (group !== undefined && headerEnd(lines, i) !== undefined) {
      endEntry(true);
      const stop = headerEnd(lines, i)!;
      entry = { header: lines.slice(i + 1, stop), text: [] };
      // A closing rule that opens the next header too, of an entry that shares this one's text
      i = packageHeaderEnd(lines, stop) === undefined ? stop : stop - 1;
    } else if (entry !== undefined) {
      entry.text.push(line);
    } else if (group !== undefined) {
      group.intro.push(line);
    } else {
      intro.push(line);
    }
  }
  endGroup();
  return { intro: joined(intro), groups };
}

/** Whether an entry has `query`, in any case, in its title, its fields or its text. */
export function entryMatches({ title, fields, text }: LicenceEntry, query: string): boolean {
  const wanted = query.trim().toLowerCase();
  return wanted === '' || [title, ...fields, text].some((part) => part.toLowerCase().includes(wanted));
}

/** A charting library the build ships, which the Licences page credits by name at its top. */
interface ChartingCredit {
  name: string;
  href: string;
  /** The attribution its licence asks a page users can reach to show. */
  notice?: string;
}

// The charting libraries, by their npm package. TradingView Lightweight Charts' licence asks for the
// attribution in its NOTICE and a link to tradingview.com, and its npm package ships no NOTICE file
const CHARTING: (ChartingCredit & { npm: string })[] = [
  { npm: 'echarts', name: 'Apache ECharts', href: 'https://echarts.apache.org/' },
  {
    npm: 'lightweight-charts',
    name: 'TradingView Lightweight Charts™',
    href: 'https://www.tradingview.com/',
    notice: 'TradingView Lightweight Charts™ Copyright (c) 2025 TradingView, Inc.',
  },
];

/** The charting libraries among `licences`' packages, which the build ships. */
export function chartingCredits({ groups }: Licences): ChartingCredit[] {
  const shipped = new Set(groups.flatMap((group) => group.entries.map((entry) => entry.title.split(' ')[0])));
  return CHARTING.filter((library) => shipped.has(library.npm)).map(({ name, href, notice }) => ({ name, href, notice }));
}
