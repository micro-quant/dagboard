// The routine part of a workbook's dagboard, which a conversion builds itself rather than asking
// the model: an input widget for each of the workbook's inputs, with the workbook's value as its
// default, a node for each table's loader brick, the input panel and one tab. The model starts the
// dagboard from it, and adds the bricks for the workbook's formulas, the arcs that feed them and
// the outputs. Building it in code saves the model looking up the input widgets and writing out
// nodes whose every field the analysis already gives.

/** An input of a workbook's analysis, as much of it as its widget needs (ai/sheet-analysis.json). */
export interface AnalysedInput {
  id: string;
  label: string | null;
  type: string;
  value: string | number | boolean | null;
  options: string[] | null;
  names: string[];
}

/** A table's loader brick, with its outputs as get_function gives them. */
export interface LoaderBrick {
  table: string;
  functionId: string;
  outputs: { name?: string; dataType?: unknown }[];
}

/** Which node stands for what, and the inputs left for the model to build. */
export interface Skeleton {
  /** The dagboard, as save_dagboard takes it: the mq.dagboard.Dagboard as protobuf JSON. */
  dagboard: Record<string, unknown>;
  /** Each node's id, with the input or the table it stands for. */
  nodes: ({ node: number; input: string; widget: string } | { node: number; table: string; brick: string })[];
  /** The inputs that no input widget holds, with their kind, for the model to wire as it sees fit. */
  leftOut: { input: string; type: string }[];
}

// The widget for each kind of input, as the coordinator's instructions map them, and the scalar
// type its output has. A number is a Float Input: the analysis can't tell a count from an amount.
const WIDGETS: Record<string, { widget: string; scalar: string }> = {
  number: { widget: 'Float Input', scalar: 'FLOAT' },
  text: { widget: 'Text Input', scalar: 'STRING' },
  boolean: { widget: 'Boolean Input', scalar: 'BOOL' },
  date: { widget: 'Date Picker', scalar: 'DATE' },
  datetime: { widget: 'Date Picker', scalar: 'DATE' },
  choice: { widget: 'Single Select', scalar: 'STRING' },
};

/** The inputs of a workbook's analysis, or none when it can't be read as one. */
export function inputsOf(analysis: string): AnalysedInput[] {
  let inputs: unknown;
  try {
    ({ inputs } = JSON.parse(analysis) as { inputs?: unknown });
  } catch {
    return [];
  }
  return Array.isArray(inputs) ? inputs.filter(isInput) : [];
}

/**
 * The skeleton of a workbook's dagboard: its inputs' widgets first, in the analysis' order, which
 * is the workbook's, then its tables' loaders, numbered from 1.
 * @param title the dagboard's tab's name, such as the workbook's name without its extension
 */
export function skeletonOf(title: string, inputs: readonly AnalysedInput[], loaders: readonly LoaderBrick[]): Skeleton {
  const nodes: Record<string, unknown> = {};
  const defaultValues: Record<string, unknown> = {};
  const inputWidgets: unknown[] = [];
  const skeleton: Skeleton = { dagboard: {}, nodes: [], leftOut: [] };
  let id = 0;
  for (const input of inputs) {
    const kind = WIDGETS[input.type];
    const value = kind === undefined ? undefined : valueOf(input, kind.scalar);
    if (kind === undefined || value === undefined) {
      skeleton.leftOut.push({ input: input.id, type: input.type });
      continue;
    }
    id++;
    const choice = input.type === 'choice';
    nodes[id] = {
      widget: {
        ...(choice && {
          inputs: [{
            name: 'Selections',
            spec: {
              dataType: { series: { container: 'LIST', values: 'STRING' } },
              fixture: { series: { index: {}, values: { strings: { items: input.options ?? [] } } } },
            },
          }],
        }),
        outputs: [{ spec: { dataType: { scalar: kind.scalar } } }],
      },
    };
    defaultValues[id] = { items: [{ value }] };
    inputWidgets.push({
      widget: {
        id, label: input.label ?? input.names[0] ?? input.id, widgetSubtype: kind.widget,
        jsonSettings: choice ? { 'Allow Creation of New Selections': false } : {},
      },
    });
    skeleton.nodes.push({ node: id, input: input.id, widget: kind.widget });
  }
  for (const { table, functionId, outputs } of loaders) {
    id++;
    nodes[id] = {
      function: {
        functionId,
        inputs: [],
        outputs: outputs.map(({ name, dataType }) => ({ ...(name !== undefined && name !== '' && { name }), spec: { dataType } })),
      },
    };
    skeleton.nodes.push({ node: id, table, brick: functionId });
  }
  skeleton.dagboard = {
    dag: { nodes, arcs: [] },
    defaultValues,
    inputPanel: { inputWidgets },
    settings: { refreshOnInputChange: true },
    tabs: [{ name: title, inputPanel: {}, outputPanels: [] }],
  };
  return skeleton;
}

// An input's value as its widget's default, or undefined when it doesn't fit the widget, such as
// a date the analysis couldn't read or a choice that isn't one of its options
function valueOf(input: AnalysedInput, scalar: string): unknown {
  const { value } = input;
  switch (scalar) {
    case 'FLOAT':
      return typeof value === 'number' && Number.isFinite(value) ? { scalar: { float: value } } : undefined;
    case 'BOOL':
      return typeof value === 'boolean' ? { scalar: { bool: value } } : undefined;
    case 'DATE': {
      const time = typeof value === 'string' ? timestampOf(value) : undefined;
      return time === undefined ? undefined : { scalar: { timestamp: time } };
    }
    default:
      if (typeof value !== 'string' || (input.type === 'choice' && !(input.options ?? []).includes(value))) {
        return undefined;
      }
      return { scalar: { string: value } };
  }
}

// A date, or a date and time, as an RFC 3339 timestamp in UTC, as Excel keeps no time zone. A date
// alone is at noon, as the Date Picker keeps one, so that no time zone moves it to another day.
function timestampOf(text: string): string | undefined {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/.exec(text);
  if (match === null) {
    return undefined;
  }
  const [, date, time = '12:00:00'] = match;
  const timestamp = `${date}T${time.length === 5 ? `${time}:00` : time}Z`;
  return Number.isNaN(Date.parse(timestamp)) ? undefined : timestamp;
}

function isInput(value: unknown): value is AnalysedInput {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const { id, label, type, options, names } = value as Record<string, unknown>;
  return typeof id === 'string' && (label === null || typeof label === 'string') && typeof type === 'string'
    && (options === null || (Array.isArray(options) && options.every((o) => typeof o === 'string')))
    && Array.isArray(names) && names.every((n) => typeof n === 'string');
}
