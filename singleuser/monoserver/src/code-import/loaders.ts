// The bricks that load a workbook's tables, which a conversion writes itself rather than asking the
// model: each reads its table's data file into a DataFrame, with its date columns parsed, and the
// analysis already gives all it needs, so a model call would only copy it out. The model then
// writes only the bricks for the workbook's formulas, which read these.
//
// A brick's code holds nothing of the workbook's but the table's name, its data file's path and its
// columns' names, written as Python string literals, so no text of the user's runs as code.

/** A table of a workbook's analysis, as much of it as a loader needs (ai/sheet-analysis.json). */
export interface AnalysedTable {
  id: string;
  name: string | null;
  sheet: string;
  dataFile: string;
  columns: { name: string; type: string }[];
}

/** A table's loader brick: the name to create it under, and its code. */
export interface Loader {
  table: string;
  name: string;
  code: string;
}

// A brick's name: letters, digits and underscores, starting with a letter
const MAX_NAME = 40;

/** The tables of a workbook's analysis, or none when it can't be read as one. */
export function tablesOf(analysis: string): AnalysedTable[] {
  let tables: unknown;
  try {
    ({ tables } = JSON.parse(analysis) as { tables?: unknown });
  } catch {
    return [];
  }
  return Array.isArray(tables) ? tables.filter(isTable) : [];
}

/**
 * Each table's loader, named `load_<table>` after the table's own name, or its sheet's, numbered
 * where two would share a name or where `taken` says the name is in use.
 */
export function loadersOf(tables: readonly AnalysedTable[], taken: (name: string) => boolean = () => false): Loader[] {
  const used = new Set<string>();
  return tables.map((table) => {
    const base = `load_${snake(table.name ?? table.sheet) || 'table'}`.slice(0, MAX_NAME);
    let name = base;
    for (let n = 2; used.has(name) || taken(name); n++) {
      name = `${base}_${n}`;
    }
    used.add(name);
    return { table: table.id, name, code: loaderCode(table) };
  });
}

// The brick's code, as the Bricks instructions lay it out
function loaderCode(table: AnalysedTable): string {
  const label = table.name ?? table.id;
  const dates = table.columns.filter(({ type }) => type === 'date' || type === 'datetime').map(({ name }) => py(name));
  const read = dates.length === 0
    ? `pd.read_csv(${py(`data/${table.dataFile}`)})`
    : `pd.read_csv(${py(`data/${table.dataFile}`)}, parse_dates=[${dates.join(', ')}])`;
  return [
    'import pandas as pd',
    '',
    '',
    'def handle() -> pd.DataFrame:',
    `    """Loads the workbook's table ${docText(label)}: one row per row of the table, one column per constant column.`,
    '',
    '    Returns:',
    `        The table's rows, read from its data file ${docText(table.dataFile)}, with its date columns as dates.`,
    '    """',
    `    return ${read}`,
    '',
    '',
    '# Example Fixtures',
    'input_fixtures = {}',
    '',
    'if __name__ == "__main__":',
    '    results = handle(**input_fixtures)',
    '    print(results)',
    '',
  ].join('\n');
}

// A Python string literal of `text`: JSON's escapes are Python's too
const py = (text: string): string => JSON.stringify(text);

// Text for a docstring, which can't end it or escape out of it
const docText = (text: string): string => text.replace(/["\\]/g, "'").replace(/[\r\n]+/g, ' ');

// A name's words in snake case: lower-case letters and digits joined by underscores
const snake = (text: string): string => text.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

function isTable(value: unknown): value is AnalysedTable {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const { id, name, sheet, dataFile, columns } = value as Record<string, unknown>;
  return typeof id === 'string' && (name === null || typeof name === 'string') && typeof sheet === 'string' && typeof dataFile === 'string'
    && Array.isArray(columns) && columns.every((c) => c !== null && typeof c === 'object' && typeof (c as { name?: unknown }).name === 'string' && typeof (c as { type?: unknown }).type === 'string');
}
