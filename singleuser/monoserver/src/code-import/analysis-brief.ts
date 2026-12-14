// The analysis of an import's code file in brief, which start_import gives an AI client's model in
// place of the analysis that analyze_code, analyze_sheet or analyze_project answers whole: a
// workbook's analysis alone can be longer than a client shows, which then saves it to a file for
// the model to read back. The brief keeps what a build starts from, in the order a build uses it: a
// notebook's or a module's inputs, outputs, issues, steps, saved outputs and imports; a workbook's
// sheets, tables with their columns and types, inputs, formulas with the values Excel saved, charts,
// issues and defined names; a project's entry points, its other files, its requirements and what it
// leaves out. It gives as many of each as fit in MAX_ANALYSIS_CHARS, each cut to a line, and its last
// line says how many of each it left out and names the tools that give the rest, so the model never
// mistakes the brief for the whole analysis.

import { MAX_ANALYSIS_CHARS } from '@microquant/contracts/mcp-app';

/** The analysis a brief is of: a notebook's or a module's, a workbook's or a CSV file's, or a project's. */
export type AnalysisKind = 'code' | 'sheet' | 'project';

/** The operation that gives each kind of analysis whole. */
export const ANALYSIS_OPERATIONS: Readonly<Record<AnalysisKind, string>> = { code: 'analyze_code', sheet: 'analyze_sheet', project: 'analyze_project' };

// Where the rest is, for each kind, after the operation that gives the whole analysis
const REST: Readonly<Record<AnalysisKind, string>> = {
  code: 'analyze_code gives the whole analysis, and read_code the source of the steps you name.',
  sheet: "analyze_sheet gives the whole analysis, with a table's first ten rows and a formula group's first ten values, and read_sheet the cells of the ranges you name.",
  project:
    'analyze_project gives the whole overview. analyze_code and read_code read a file of the project as `<zip>/<path>`, and analyze_sheet and read_sheet a workbook of it.',
};

/** One part of a brief: its heading, what it lists, for the last line, and a line for each item. */
interface Part {
  heading: string;
  what: string;
  items: string[];
}

type Json = Record<string, unknown>;

/**
 * The brief of `analysis`, the JSON text of the analysis of `kind`, at most `cap` characters: its
 * first lines, then each part's heading and items, as many as fit, then a last line that says what
 * it left out and where the rest is.
 */
export function analysisBrief(kind: AnalysisKind, analysis: string, cap: number = MAX_ANALYSIS_CHARS): string {
  const parsed = JSON.parse(analysis) as Json;
  const [first, parts] = kind === 'code' ? codeBrief(parsed) : kind === 'sheet' ? sheetBrief(parsed) : projectBrief(parsed);
  return fitted(clip(first, 300), parts.filter(({ items }) => items.length > 0), REST[kind], cap);
}

// The first line, then each part's items that fit, in order, a part stopping at its first that
// doesn't, then the last line. Room is kept for the last line as long as it can be, with every part cut.
function fitted(first: string, parts: readonly Part[], rest: string, cap: number): string {
  const last = (leftOut: readonly string[]) => (leftOut.length === 0 ? `Nothing is left out. ${rest}` : `Left out: ${listed(leftOut)}. ${rest}`);
  const room = cap - last(parts.map(({ items, what }) => `${items.length} of ${items.length} ${what}`)).length - 1;
  const lines = [first];
  let length = first.length;
  const leftOut: string[] = [];
  for (const { heading, what, items } of parts) {
    let kept = 0;
    for (const item of items) {
      const adds = item.length + 1 + (kept === 0 ? heading.length + 1 : 0);
      if (length + adds > room) {
        break;
      }
      if (kept === 0) {
        lines.push(heading);
      }
      lines.push(item);
      length += adds;
      kept += 1;
    }
    if (kept < items.length) {
      leftOut.push(`${items.length - kept} of ${items.length} ${what}`);
    }
  }
  return [...lines, last(leftOut)].join('\n');
}

// A notebook's or a module's analysis (ai/code-analysis.json)
function codeBrief(analysis: Json): [string, Part[]] {
  const source = objectOf(analysis.source);
  const steps = arrayOf(analysis.steps);
  const code = steps.filter((step) => step.kind === 'code');
  const kernel = objectOf(source.kernel).name;
  const first = `${text(source.name)}: a ${text(source.kind) || 'file'} of ${code.length} code steps${steps.length > code.length ? ` and ${steps.length - code.length} others` : ''}` +
    `${typeof kernel === 'string' ? `, for the kernel ${kernel}` : ''}. A step's id is what read_code takes.`;
  const at = (item: Json) => `${text(item.step)}${typeof item.line === 'number' ? ` line ${item.line}` : ''}`;
  const imports = arrayOf(objectOf(analysis.imports).modules).map((m) => text(m.module).split('.')[0]!).filter((m) => m !== '');
  const installs = arrayOf(objectOf(analysis.imports).packages).map((p) => text(p.spec) || text(p.name));
  return [first, [
    {
      heading: 'Candidate inputs:',
      what: 'inputs',
      items: arrayOf(analysis.parameters).map((p) => line(
        `- ${text(p.name) || '(unnamed)'} = ${value(p.value)}`,
        [text(p.valueType), text(p.input) && `input ${text(p.input)}`, p.kind !== 'constant' ? text(p.kind) : '', text(p.call) && `in ${text(p.call)}`]
          .filter((s) => s !== '').join(', '),
        `at ${at(p)}${p.options !== null && p.options !== undefined ? `, options ${clip(JSON.stringify(p.options), 80)}` : ''}`,
      )),
    },
    {
      heading: 'Candidate outputs:',
      what: 'outputs',
      items: arrayOf(analysis.outputs).map((o) => line(
        `- ${at(o)}: ${text(o.kind)}${text(o.chart) && ` (${text(o.chart)})`}${names(o.names) && ` of ${names(o.names)}`}`,
        `${text(o.call) && `by ${text(o.call)}`}${text(o.path) && ` to ${text(o.path)}`}`.trim(),
      )),
    },
    {
      heading: 'Issues:',
      what: 'issues',
      items: arrayOf(analysis.issues).map((i) => `- ${text(i.code)}${text(i.step) && ` in ${text(i.step)}`}${typeof i.line === 'number' ? ` line ${i.line}` : ''}: ${clip(text(i.message), 160)}`),
    },
    {
      heading: 'Code steps, with the names each defines and uses:',
      what: 'code steps',
      items: code.map((s) => clip(
        `- ${text(s.id)}${text(s.heading) && ` "${clip(text(s.heading), 50)}"`}: defines ${names(s.defines) || 'nothing'}; uses ${names(s.uses) || 'nothing'}` +
          `${names(s.mutates) && `; changes ${names(s.mutates)}`}${s.parsed === false ? '; not parsed' : ''}`,
        240,
      )),
    },
    {
      heading: 'Saved outputs, to check against:',
      what: 'saved outputs',
      items: arrayOf(analysis.savedOutputs).flatMap((saved) => arrayOf(saved.outputs).map((o) => {
        const shown = typeof o.text === 'string' ? JSON.stringify(clip(o.text, 120)) : arrayOf(o.data).map((d) => text(d.mime)).join(', ') || 'nothing';
        return `- ${text(saved.step)}: ${text(o.kind)}${text(o.name) && ` ${text(o.name)}`} ${shown}${o.truncated === true ? ' (cut)' : ''}`;
      })),
    },
    {
      heading: 'Imports and installs:',
      what: 'import lines',
      items: [
        ...(imports.length > 0 ? [clip(`- imports ${[...new Set(imports)].join(', ')}`, 400)] : []),
        ...(installs.length > 0 ? [clip(`- installs ${installs.join(', ')}`, 400)] : []),
      ],
    },
  ]];
}

// A workbook's or a CSV file's analysis (ai/sheet-analysis.json)
function sheetBrief(analysis: Json): [string, Part[]] {
  const source = objectOf(analysis.source);
  const first = `${text(source.name)}: ${source.format === 'csv' ? 'a CSV file, read as a workbook with one table' : 'a workbook'}. ` +
    "A part's id is its range with its sheet. Bricks read a table from its data file, at the path given, whole in their code.";
  return [first, [
    {
      heading: 'Sheets:',
      what: 'sheets',
      items: arrayOf(analysis.sheets).map((s) => `- ${text(s.name)}: ${text(s.kind)}${text(s.dimension) && ` ${text(s.dimension)}`}, ${count(s.cells)} cells, ${count(s.formulas)} formulas${s.visible === false ? ', hidden' : ''}`),
    },
    {
      heading: 'Tables, with their columns and types:',
      what: 'tables',
      items: arrayOf(analysis.tables).map((t) => clip(
        `- ${text(t.id)}${text(t.name) && ` "${text(t.name)}"`}: ${count(t.rows)} rows in data/${text(t.dataFile)}; ` +
          `${arrayOf(t.columns).map((c) => `${text(c.name)} (${text(c.type)})`).join(', ')}` +
          `${Array.isArray(t.sample) && t.sample.length > 0 ? `; first row ${clip(JSON.stringify(t.sample[0]), 160)}` : ''}`,
        700,
      )),
    },
    {
      heading: 'Inputs:',
      what: 'inputs',
      items: arrayOf(analysis.inputs).map((i) => line(
        `- ${text(i.id)}${text(i.label) && ` "${clip(text(i.label), 60)}"`} = ${value(i.value)}`,
        [text(i.type), text(i.format)].filter((s) => s !== '').join(', '),
        Array.isArray(i.options) ? `options ${clip(i.options.map(String).join(' | '), 100)}` : '',
      )),
    },
    {
      heading: 'Formula groups, with the values Excel saved:',
      what: 'formula groups',
      items: arrayOf(analysis.groups).map((g) => {
        const values = objectOf(g.values);
        const saved = g.value !== null && g.value !== undefined
          ? value(g.value)
          : g.values !== null && g.values !== undefined ? `count ${count(values.count)}, sum ${value(values.sum)}, min ${value(values.min)}, max ${value(values.max)}` : 'none';
        return line(
          `- ${text(g.id)}${text(g.label) && ` "${clip(text(g.label), 50)}"`}: ${clip(text(g.formula), 160)}`,
          [text(g.direction), g.cells === 1 ? '1 cell' : `${count(g.cells)} cells`, text(g.table) && `in ${text(g.table)}`, g.output === true ? 'output' : ''].filter((s) => s !== '').join(', '),
          `saved ${saved}`,
        );
      }),
    },
    {
      heading: 'Charts:',
      what: 'charts',
      items: arrayOf(analysis.charts).map((c) => clip(
        `- ${text(c.id)}: ${text(c.type)}${text(c.title) && ` "${clip(text(c.title), 60)}"`}; ` +
          arrayOf(c.series).map((s) => `${text(s.name) || 'series'} ${text(s.values)}${text(s.categories) && ` by ${text(s.categories)}`}`).join(', '),
        300,
      )),
    },
    {
      heading: 'Issues:',
      what: 'issues',
      items: arrayOf(analysis.issues).map((i) => `- ${text(i.code)}${text(i.ref) && ` at ${text(i.ref)}`}: ${clip(text(i.message), 160)}`),
    },
    {
      heading: 'Defined names:',
      what: 'defined names',
      items: arrayOf(analysis.names).map((n) => `- ${text(n.name)} = ${clip(text(n.refersTo), 100)}`),
    },
  ]];
}

// A project's overview (ai/project-analysis.json)
function projectBrief(analysis: Json): [string, Part[]] {
  const source = objectOf(analysis.source);
  const kept = arrayOf(analysis.files);
  const first = `${text(source.name)}: a project of ${files(source.files)}${text(analysis.root) && ` in ${text(analysis.root)}`}. ` +
    `Read a file of it as \`${text(source.name)}/<path>\`.`;
  const about = (f: Json) => [
    text(f.title) && `"${clip(text(f.title), 60)}"`,
    names(f.imports) && `imports ${names(f.imports)}`,
    names(f.packages) && `packages ${names(f.packages)}`,
    names(f.reads) && `reads ${names(f.reads)}`,
    text(f.dataFile) && `in data/${text(f.dataFile)}`,
    text(f.issue) && `issue: ${clip(text(f.issue), 120)}`,
  ].filter((s) => s !== '').join('; ');
  const item = (f: Json) => clip(`- ${text(f.path)} (${text(f.kind)}${f.test === true ? ', test' : ''})${about(f) && `: ${about(f)}`}`, 300);
  return [first, [
    { heading: 'Entry points:', what: 'entry points', items: kept.filter((f) => f.entry === true).map(item) },
    { heading: 'Other files:', what: 'other files', items: kept.filter((f) => f.entry !== true).map(item) },
    { heading: 'Requirements:', what: 'requirements', items: arrayOf(analysis.requirements).map((r) => `- ${text(r.spec) || text(r.name)} (${text(r.file)})`) },
    { heading: 'Left out of the project:', what: 'left-out paths', items: arrayOf(analysis.skipped).map((s) => `- ${text(s.path)} (${text(s.reason)}, ${files(s.files)})`) },
  ]];
}

/** The kinds of file a project's overview lists, such as notebook, module or workbook. */
export function projectKinds(overview: string): string[] {
  return [...new Set(arrayOf((JSON.parse(overview) as Json).files).map((f) => text(f.kind)))];
}

// An item's line: its start, then what it is in brackets, then the rest, each left out when empty
function line(start: string, about: string, rest = ''): string {
  return clip(`${start}${about && ` (${about})`}${rest && ` ${rest}`}`, 300);
}

function clip(value: string, length: number): string {
  const one = value.replace(/\s+/g, ' ').trim();
  return one.length <= length ? one : `${one.slice(0, length - 1)}…`;
}

const listed = (items: readonly string[]): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const count = (value: unknown): string => (typeof value === 'number' ? String(value) : '?');
const files = (value: unknown): string => (value === 1 ? '1 file' : `${count(value)} files`);
const value = (value: unknown): string => clip(JSON.stringify(value ?? null), 80);
const objectOf = (value: unknown): Json => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});
const arrayOf = (value: unknown): Json[] => (Array.isArray(value) ? value.map(objectOf) : []);

// A list of names, the first 8 of them, saying how many more there are
function names(value: unknown): string {
  const all = Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : [];
  return all.length <= 8 ? all.join(', ') : `${all.slice(0, 8).join(', ')} and ${all.length - 8} more`;
}
