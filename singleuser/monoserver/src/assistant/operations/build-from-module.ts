// build_from_module, which an MCP endpoint offers only with the one_file_build variant on: a
// dagboard from one Python module, built as build_dagboard builds one (build.ts). The analyser
// splits the module without running it (bridge-core's split_module): its @brick functions become
// bricks, each with the imports, constants and helpers it reads, and the calls below them a plan of
// nodes and tabs, each at its line. Here the plan becomes the dagboard that build_dagboard takes,
// written as the engine_fills variant lets a model write it, so the engine fills the slots and the
// layout:
// - a brick's call is a function node, each argument an arc from the node it names or a literal
//   the node's fixture for that input;
// - an input's call is an input widget, with its label, its options as an arc or a fixture, and its
//   default as the dagboard's default value: the one given, or else the literal default of the
//   first brick parameter it feeds, or else its first literal option;
// - an output's call is a visualization widget showing the value it names, in the tab it's in, or
//   in a first tab named after the dagboard when it's in none, each in the order of its call.
// A call the vocabulary doesn't hold, or an argument it can't take, refuses the module, naming each
// line, before anything is created. The answer is build_dagboard's, with each brick's, node's and
// failure's line in the module.
//
// get_dagboard's module form goes the other way: a dagboard of the user's own bricks and of the
// vocabulary's widgets as a plan, which the analyser writes as one module (join_module), and what
// of the dagboard a module doesn't keep, such as its layout. A dagboard with what a module can't
// hold, such as a library brick, a modal or a widget outside the vocabulary, is refused.

import type { ModuleJoin, ModuleSplit, PlanBrick, PlanCall, PlanNode, PlanValue } from '@microquant/contracts/runtime-worker';
import type { CodeAnalyser } from '../../code-import/import-files.ts';
import type { OperationResult } from '../operations.ts';
import type { Args } from './args.ts';
import type { BuildBrick } from './build.ts';

const encoder = new TextEncoder();

// A widget's node of a module's plan
type WidgetNode = PlanNode & Extract<PlanCall, { widget: string }>;

/** build_from_module's arguments split into build_dagboard's, with each brick's and node's line in the module. */
export interface ModuleToBuild extends Pick<ModuleBuild, 'brickLines' | 'nodeLines'> {
  /** build_dagboard's arguments: resource_id, the bricks, the dagboard and detail. */
  args: Args;
}

/**
 * build_from_module's arguments as build_dagboard's, once `analyser` split the module without
 * running it. Rejects, before anything is created, for arguments that break a rule, an app with no
 * analyser, and a module that can't become a dagboard, naming each line and why.
 */
export async function splitToBuild(args: Args, analyser: CodeAnalyser | undefined, signal: AbortSignal): Promise<ModuleToBuild> {
  const { resourceId, module, runtime } = moduleArgs(args);
  if (analyser?.splitModule === undefined) {
    throw new Error("the app has no Python analyser to split the module: send the bricks and the dagboard to build_dagboard");
  }
  const split = JSON.parse(await analyser.splitModule({ name: 'module.py', data: encoder.encode(module) }, signal)) as ModuleSplit;
  const { bricks, dagboard, brickLines, nodeLines } = moduleBuild(split, resourceId, runtime);
  return { args: { resource_id: resourceId, bricks, dagboard, detail: args.detail ?? null }, brickLines, nodeLines };
}

/**
 * get_dagboard's module form, as its answer: {resource_id, module, leftOut}. `run` runs an
 * operation as the model's calls run it, for get_dagboard with the bricks' code and get_function
 * for any brick it left out; `analyser` writes the module. Rejects for a dagboard a module can't
 * hold, saying why.
 */
export async function dagboardAsModule(args: Args, run: (name: string, args: Args) => Promise<OperationResult>, analyser: CodeAnalyser | undefined, signal: AbortSignal): Promise<string> {
  if (analyser?.joinModule === undefined) {
    throw new Error('the app has no Python analyser to write the module: call get_dagboard without as_module');
  }
  const { output } = await run('get_dagboard', { resource_id: args.resource_id, with_code: true });
  const dagboard = JSON.parse(output) as ShownDagboard & { brickCodeLeftOut?: { bricks?: string[] } };
  const code = new Map<string, string>();
  for (const [id, entry] of Object.entries(dagboard.brickCode ?? {})) {
    if (typeof entry.code === 'string') code.set(id, entry.code);
  }
  for (const id of dagboard.brickCodeLeftOut?.bricks ?? []) {
    const { code: text } = JSON.parse((await run('get_function', { function_id: id })).output) as { code?: unknown };
    if (typeof text === 'string') code.set(id, text);
  }
  delete dagboard.brickCode;
  delete dagboard.brickCodeLeftOut;
  const { plan, leftOut } = modulePlan(dagboard, code);
  const { module } = JSON.parse(await analyser.joinModule({ name: 'plan.json', data: encoder.encode(JSON.stringify(plan)) }, signal)) as { module: string };
  return JSON.stringify({ resource_id: args.resource_id, module, leftOut });
}

/** build_from_module's arguments, once they pass. */
export interface ModuleArgs {
  resourceId: string;
  module: string;
  runtime: string | null;
}

/** A module's bricks and dagboard, as build_dagboard takes them, with the line of each brick and node. */
export interface ModuleBuild {
  bricks: BuildBrick[];
  dagboard: Record<string, unknown>;
  /** Each brick's line in the module, by name. */
  brickLines: ReadonlyMap<string, number>;
  /** Each node's line in the module, by id. */
  nodeLines: ReadonlyMap<number, number>;
}

/** An input the module may call: the widget it makes, and what it takes. */
interface InputWord {
  subtype: string;
  /** Whether it takes options=, as a list of strings or a brick's value. */
  options: boolean;
  /** Its default when the module gives none and none can be read; none when it needs one. */
  empty?: unknown;
  /** A literal default as the widget's value, or undefined where it doesn't fit. */
  value: (literal: unknown) => unknown;
}

/** An output the module may call: the widget it makes, and whether it takes format=. */
interface OutputWord {
  subtype: string;
  format: boolean;
}

const stringValue = (literal: unknown) => (typeof literal === 'string' ? { scalar: { string: literal } } : undefined);
const floatValue = (literal: unknown) => (typeof literal === 'number' && Number.isFinite(literal) ? { scalar: { float: literal } } : undefined);
const intValue = (literal: unknown) => (Number.isInteger(literal) ? { scalar: { int: String(literal) } } : undefined);
const boolValue = (literal: unknown) => (typeof literal === 'boolean' ? { scalar: { bool: literal } } : undefined);
const stringsValue = (literal: unknown) =>
  (Array.isArray(literal) && literal.every((item) => typeof item === 'string') ? { series: { index: {}, values: { strings: { items: literal } } } } : undefined);
const dateValue = (literal: unknown) => {
  const date = typeof literal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(literal) ? `${literal}T12:00:00Z` : undefined;
  return date === undefined || Number.isNaN(Date.parse(date)) ? undefined : { scalar: { timestamp: date } };
};

/** The inputs a module may call, by the name it imports from dagboard. */
export const MODULE_INPUTS: Readonly<Record<string, InputWord>> = {
  select: { subtype: 'Single Select', options: true, value: stringValue },
  multiselect: { subtype: 'Multi Select', options: true, empty: stringsValue([]), value: stringsValue },
  text_input: { subtype: 'Text Input', options: false, empty: stringValue(''), value: stringValue },
  number_input: { subtype: 'Float Input', options: false, empty: floatValue(0), value: floatValue },
  int_input: { subtype: 'Int Input', options: false, empty: intValue(0), value: intValue },
  checkbox: { subtype: 'Boolean Input', options: false, empty: boolValue(false), value: boolValue },
  date_input: { subtype: 'Date Picker', options: false, value: dateValue },
};

/** The outputs a module may call, by the name it imports from dagboard. */
export const MODULE_OUTPUTS: Readonly<Record<string, OutputWord>> = {
  number: { subtype: 'Float Output', format: true },
  integer: { subtype: 'Int Output', format: true },
  text: { subtype: 'Text Output', format: false },
  markdown: { subtype: 'Markdown', format: false },
  table: { subtype: 'Table', format: false },
  line_chart: { subtype: 'Line Chart', format: false },
  bar_chart: { subtype: 'Bar Chart', format: false },
  scatter_chart: { subtype: 'Scatter Chart', format: false },
  pie_chart: { subtype: 'Pie Chart', format: false },
  histogram: { subtype: 'Histogram', format: false },
};

// The setting a format= sets, and the one an input with options gets, so the user picks only among them
const FORMAT = 'Number Format';
const NEW_SELECTIONS = 'Allow Creation of New Selections';
// The input slot of a widget with options, and the slot of every other widget's value
const SELECTIONS = 'Selections';

// What the vocabulary takes, for a refusal
const TAKES = 'Inputs take a label, then options= (select and multiselect), default= and settings=; outputs take a label and a value, then format= (number and integer) and settings=.';

/** A module the vocabulary refuses: each line and why, for the model. */
export class ModuleError extends Error {
  constructor(problems: readonly (readonly [number, string])[]) {
    super(["The module can't become a dagboard:", ...problems.map(([line, problem]) => `- line ${line}: ${problem}`), TAKES].join('\n'));
  }
}

/** build_from_module's arguments, or an Error that says which rule they break, for the model. */
export function moduleArgs(args: Args): ModuleArgs {
  const { resource_id: resourceId, module, runtime = null } = args;
  if (typeof resourceId !== 'string' || resourceId.trim() === '') {
    throw new Error("resource_id must be the dagboard's name, such as sales");
  }
  if (typeof module !== 'string' || module.trim() === '') {
    throw new Error('module must be the Python module, as text: its @brick functions, then the calls that make the dagboard');
  }
  if (runtime !== null && (typeof runtime !== 'string' || runtime.trim() === '')) {
    throw new Error("runtime must be a runtime, such as microquant/pyodide, or null for the Python runtime with pandas");
  }
  return { resourceId: resourceId.trim(), module, runtime: runtime as string | null };
}

/**
 * The bricks and the dagboard of a module's split, as build_dagboard takes them, each brick in
 * `runtime`. Throws a ModuleError naming each line the vocabulary refuses.
 * @param name the dagboard's name, which the tab of the outputs that no tab holds takes
 */
export function moduleBuild(split: ModuleSplit, name: string, runtime: string | null): ModuleBuild {
  const problems: [number, string][] = [];
  const bricks = new Map(split.bricks.map((brick) => [brick.name, brick]));
  const nodes = new Map(split.nodes.map((node) => [node.id, node]));
  const dagNodes: Record<string, unknown> = {};
  const arcs: unknown[] = [];
  const defaultValues: Record<string, unknown> = {};
  const panelEntries = new Map<number, Record<string, unknown>>();
  const arc = (from: { node: number; output: string | null }, to: number, slot: string) =>
    arcs.push({ source: { nodeId: from.node, slotKey: from.output ?? '' }, target: { nodeId: to, slotKey: slot } });
  // A node's value as an argument, or why it can't be one
  const valueProblem = (from: { node: number; output: string | null }): string | undefined => {
    const source = nodes.get(from.node)!;
    if ('widget' in source && !(source.widget in MODULE_INPUTS)) {
      return `${source.widget}(...) shows a value and gives none: pass a brick's value or an input's`;
    }
    return 'widget' in source && from.output !== null ? `an input has no ${from.output}` : undefined;
  };

  for (const node of split.nodes) {
    if ('brick' in node) {
      const brick = bricks.get(node.brick)!;
      const fixtures: unknown[] = [];
      for (const [parameter, value] of Object.entries(node.args)) {
        if ('node' in value) {
          const problem = valueProblem(value);
          if (problem !== undefined) problems.push([node.line, `${parameter} of ${node.brick}: ${problem}`]);
          else arc(value, node.id, parameter);
          continue;
        }
        const fixture = literalValue(value.literal, brick.parameters.find((p) => p.name === parameter)?.annotation ?? null);
        if (fixture === undefined) problems.push([node.line, `${parameter} of ${node.brick}: ${JSON.stringify(value.literal)} can't be a brick's argument: pass a string, a number, a bool or a list of strings or numbers`]);
        else fixtures.push({ name: parameter, spec: { fixture } });
      }
      dagNodes[node.id] = { function: { functionId: node.brick, ...(fixtures.length > 0 && { inputs: fixtures }) } };
      continue;
    }
    const input = MODULE_INPUTS[node.widget];
    const output = MODULE_OUTPUTS[node.widget];
    if (input === undefined && output === undefined) {
      problems.push([node.line, `dagboard has no ${node.widget}: the inputs are ${Object.keys(MODULE_INPUTS).join(', ')}, and the outputs ${Object.keys(MODULE_OUTPUTS).join(', ')}`]);
      continue;
    }
    const named = widgetArgs(node, input === undefined ? ['label', 'value'] : ['label']);
    if (typeof named === 'string') {
      problems.push([node.line, named]);
      continue;
    }
    const allowed = new Set(['label', 'settings', ...(input === undefined ? ['value'] : ['default']), ...(input?.options === true ? ['options'] : []), ...(output?.format === true ? ['format'] : [])]);
    const unknown = Object.keys(named).filter((key) => !allowed.has(key));
    if (unknown.length > 0) {
      problems.push([node.line, `${node.widget}(...) takes no ${unknown.join(' or ')}`]);
      continue;
    }
    const label = named.label;
    if (label === undefined || !('literal' in label) || typeof label.literal !== 'string') {
      problems.push([node.line, `${node.widget}(...) takes its label first, as a string`]);
      continue;
    }
    const settings: Record<string, unknown> = {};
    if (input?.options === true) settings[NEW_SELECTIONS] = false;
    const format = named.format;
    if (format !== undefined) {
      if (!('literal' in format) || typeof format.literal !== 'string') {
        problems.push([node.line, 'format= takes a Numeral.js format, as a string, such as "$0,0.00"']);
        continue;
      }
      settings[FORMAT] = format.literal;
    }
    const given = named.settings;
    if (given !== undefined) {
      if (!('literal' in given) || given.literal === null || typeof given.literal !== 'object' || Array.isArray(given.literal)) {
        problems.push([node.line, "settings= takes the widget's settings as a dict, by their names in widget_catalog"]);
        continue;
      }
      Object.assign(settings, given.literal);
    }
    const widgetInputs: unknown[] = [];
    if (output !== undefined) {
      const value = named.value;
      if (value === undefined || !('node' in value)) {
        problems.push([node.line, `${node.widget}(...) shows a brick's value or an input's, which it takes after its label`]);
        continue;
      }
      const problem = valueProblem(value);
      if (problem !== undefined) {
        problems.push([node.line, problem]);
        continue;
      }
      arc(value, node.id, '');
    } else {
      const options = named.options;
      if (options !== undefined && 'node' in options) {
        const problem = valueProblem(options);
        if (problem !== undefined) {
          problems.push([node.line, `options: ${problem}`]);
          continue;
        }
        arc(options, node.id, SELECTIONS);
      } else if (options !== undefined) {
        const fixture = stringsValue(options.literal);
        if (fixture === undefined) {
          problems.push([node.line, 'options= takes a list of strings, or a brick that gives one']);
          continue;
        }
        widgetInputs.push({ name: SELECTIONS, spec: { fixture } });
      } else if (input!.options) {
        problems.push([node.line, `${node.widget}(...) takes options=: a list of strings, or a brick that gives one`]);
        continue;
      }
      const value = defaultOf(node, input!, named, split, bricks);
      if (typeof value === 'string') {
        problems.push([node.line, value]);
        continue;
      }
      defaultValues[node.id] = { items: [{ value }] };
    }
    dagNodes[node.id] = { widget: widgetInputs.length > 0 ? { inputs: widgetInputs } : {} };
    panelEntries.set(node.id, { widget: { id: node.id, label: label.literal, widgetSubtype: (input ?? output)!.subtype, jsonSettings: settings } });
  }

  // The panels: each tab's inputs and outputs, in the order its call names them, and the rest
  const placed = new Map<number, number>();
  for (const tab of split.tabs) {
    for (const id of tab.items) {
      const node = nodes.get(id)!;
      if ('brick' in node) {
        problems.push([tab.line, `tab(...) takes inputs and outputs, and ${node.brick}(...) of line ${node.line} is a brick's call`]);
      } else if (!panelEntries.has(id)) {
        // Refused at its own line
      } else if (placed.has(id)) {
        problems.push([tab.line, `${widgetName(node)}(...) of line ${node.line} is in two tabs`]);
      } else {
        placed.set(id, tab.line);
      }
    }
  }
  if (problems.length > 0) {
    throw new ModuleError(problems.sort(([a], [b]) => a - b));
  }
  const isInput = (id: number) => (panelEntries.get(id)!.widget as { widgetSubtype: string }).widgetSubtype in INPUT_SUBTYPES;
  const tabs = split.tabs.map((tab) => ({
    name: tab.name,
    inputPanel: { inputWidgets: tab.items.filter(isInput).map((id) => panelEntries.get(id)) },
    outputPanels: [{ visualizationWidgets: tab.items.filter((id) => !isInput(id)).map((id) => panelEntries.get(id)) }],
  }));
  const loose = [...panelEntries.keys()].filter((id) => !placed.has(id));
  const looseOutputs = loose.filter((id) => !isInput(id));
  if (looseOutputs.length > 0 || tabs.length === 0) {
    tabs.unshift({ name, inputPanel: { inputWidgets: [] }, outputPanels: [{ visualizationWidgets: looseOutputs.map((id) => panelEntries.get(id)) }] });
  }
  return {
    bricks: split.bricks.map((brick) => ({ name: brick.name, code: brick.code, runtime })),
    dagboard: {
      dag: { nodes: dagNodes, arcs },
      defaultValues,
      inputPanel: { inputWidgets: loose.filter(isInput).map((id) => panelEntries.get(id)) },
      settings: { refreshOnInputChange: true },
      tabs,
    },
    brickLines: new Map(split.bricks.map(({ name: brick, line }) => [brick, line])),
    nodeLines: new Map(split.nodes.map(({ id, line }) => [id, line])),
  };
}

const INPUT_SUBTYPES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(MODULE_INPUTS).map(([word, { subtype }]) => [subtype, word]));
const OUTPUT_SUBTYPES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(MODULE_OUTPUTS).map(([word, { subtype }]) => [subtype, word]));

const widgetName = (node: PlanNode): string => ('widget' in node ? node.widget : node.brick);

// A widget call's arguments by name: its positional ones as `positional` names them, then its keywords
function widgetArgs(node: WidgetNode, positional: readonly string[]): Record<string, PlanValue> | string {
  if (node.args.length > positional.length) {
    return `${node.widget}(...) takes ${positional.length === 1 ? 'only its label' : 'its label and its value'} without a keyword, and the rest by keyword`;
  }
  const named: Record<string, PlanValue> = {};
  node.args.forEach((value, i) => (named[positional[i]!] = value));
  for (const [key, value] of Object.entries(node.kwargs)) {
    if (key in named) return `${node.widget}(...) gets ${key} twice`;
    named[key] = value;
  }
  return named;
}

// An input's default, as the dagboard's default value: the one given; else, for one with options,
// the literal default of the first brick parameter it feeds, or its first literal option; else its
// word's own. Or why there's none.
function defaultOf(node: WidgetNode, input: InputWord, named: Record<string, PlanValue>, split: ModuleSplit, bricks: ReadonlyMap<string, PlanBrick>): unknown {
  const given = named.default;
  if (given !== undefined) {
    const value = 'literal' in given ? input.value(given.literal) : undefined;
    return value ?? `default= of ${node.widget}(...) must be a literal ${input.subtype === 'Date Picker' ? 'date, such as "2024-01-31"' : 'its value takes'}`;
  }
  if (input.options) {
    for (const each of split.nodes) {
      if (!('brick' in each)) continue;
      for (const [parameter, value] of Object.entries(each.args)) {
        if (!('node' in value) || value.node !== node.id) continue;
        const declared = bricks.get(each.brick)!.parameters.find((p) => p.name === parameter);
        const fromBrick = declared !== undefined && 'default' in declared ? input.value(declared.default) : undefined;
        if (fromBrick !== undefined) return fromBrick;
      }
    }
    const options = named.options;
    const first = options !== undefined && 'literal' in options && Array.isArray(options.literal) ? (options.literal as unknown[])[0] : undefined;
    const fromOptions = first === undefined ? undefined : input.value(node.widget === 'multiselect' ? [first] : first);
    if (fromOptions !== undefined) return fromOptions;
  }
  return input.empty ?? `${node.widget}(...) needs default=, since none can be read from ${input.options ? 'the brick parameters it feeds or its options' : 'its call'}`;
}

// A literal as a function node's fixture, a float for a parameter annotated float
function literalValue(literal: unknown, annotation: string | null): unknown {
  if (literal === null) return { none: {} };
  if (typeof literal === 'number') return annotation === 'float' || !Number.isInteger(literal) ? floatValue(literal) : intValue(literal);
  if (Array.isArray(literal) && literal.length > 0 && literal.every((item) => typeof item === 'number' && Number.isFinite(item))) {
    return { series: { index: {}, values: { doubles: { items: literal } } } };
  }
  return stringValue(literal) ?? boolValue(literal) ?? stringsValue(literal);
}

/**
 * build_dagboard's answer with each brick's, node's and failure's line in the module, after the
 * field that names it, or, in its short answer's lines, after the brick or the node it names.
 */
export function withLines(output: string, { brickLines, nodeLines }: Pick<ModuleBuild, 'brickLines' | 'nodeLines'>): string {
  let answer: Record<string, unknown>;
  try {
    answer = JSON.parse(output) as Record<string, unknown>;
  } catch {
    return output;
  }
  const lineOf = (entry: Record<string, unknown>, field: 'node' | 'id' | 'brick' | 'name') => {
    const key = entry[field];
    return typeof key === 'number' ? nodeLines.get(key) : typeof key === 'string' ? brickLines.get(key) : undefined;
  };
  // The entry's fields up to `after`, then its line, then the rest
  const lined = (entry: Record<string, unknown>, after: string, line: number | undefined) => {
    if (line === undefined) return entry;
    const fields = Object.entries(entry);
    const at = fields.findIndex(([key]) => key === after) + 1;
    return Object.fromEntries([...fields.slice(0, at), ['line', line], ...fields.slice(at)]);
  };
  // A short answer's line, such as `totals: created` or `4 totals: computed, ...`, with its line after what it names
  const linedText = (text: string, line: number | undefined) => {
    const at = text.indexOf(': ');
    return line === undefined || at < 0 ? text : `${text.slice(0, at)} (line ${line})${text.slice(at)}`;
  };
  const each = (field: string, map: (entry: Record<string, unknown>) => Record<string, unknown>, text?: (entry: string) => string) => {
    const list = answer[field];
    if (Array.isArray(list)) {
      answer[field] = list.map((entry) => (entry !== null && typeof entry === 'object' ? map(entry as Record<string, unknown>) : typeof entry === 'string' && text !== undefined ? text(entry) : entry));
    }
  };
  each('failures', (entry) => (entry.node !== undefined ? lined(entry, entry.brick === undefined ? 'node' : 'brick', lineOf(entry, 'node')) : lined(entry, 'brick', lineOf(entry, 'brick'))));
  each('bricks', (entry) => lined(entry, 'status', lineOf(entry, 'name')), (text) => linedText(text, brickLines.get(text.slice(0, text.indexOf(': ')))));
  each('nodes', (entry) => lined(entry, 'status', lineOf(entry, 'id')), (text) => linedText(text, nodeLines.get(Number(/^\d+/.exec(text)?.[0]))));
  each('unshown', (entry) => lined(entry, 'node', lineOf(entry, 'node')));
  return JSON.stringify(answer);
}

/** A dagboard as get_dagboard gives it with its bricks' code: the dagboard's protobuf JSON, with brickCode. */
type ShownDagboard = Record<string, unknown> & { brickCode?: Record<string, { code?: string; error?: string }> };

/** get_dagboard's module form of a dagboard: the plan to join into a module, and what the module leaves out. */
export interface ModulePlan {
  plan: ModuleJoin;
  leftOut: string[];
}

type ShownNode = { function?: { functionId?: string; inputs?: ShownSlot[] }; widget?: { inputs?: ShownSlot[] } } & Record<string, unknown>;
type ShownSlot = { name?: string; spec?: { fixture?: unknown } };
type ShownArc = { source?: { nodeId?: number; slotKey?: string }; target?: { nodeId?: number; slotKey?: string } };
type ShownWidget = { widget?: { id?: number; widgetSubtype?: string; label?: string; jsonSettings?: Record<string, unknown> | null } };
type ShownPanel = { inputWidgets?: ShownWidget[] };
type ShownTab = { name?: string; inputPanel?: ShownPanel; outputPanels?: { visualizationWidgets?: ShownWidget[]; title?: string; description?: string; inputPanel?: ShownPanel }[]; description?: string };

/** A dagboard that a module can't hold: each reason, for the model. */
export class NotAModule extends Error {
  constructor(reasons: readonly string[]) {
    super(`The dagboard can't be written as one module, so get_dagboard gives it only as JSON: ${reasons.join('; ')}.`);
  }
}

/**
 * The plan of a dagboard, as get_dagboard gives it with its bricks' code (`code`, by function id,
 * each brick's code), for join_module to write as one module that build_from_module builds into the
 * same bricks and the same dagboard. Its nodes come each after those it reads, and each input gets
 * a name from its label, which join_module numbers where the module binds it already. Throws
 * NotAModule for what a module can't hold.
 */
export function modulePlan(dagboard: ShownDagboard, code: ReadonlyMap<string, string>): ModulePlan {
  const reasons: string[] = [];
  const leftOut = new Set<string>();
  const dag = (dagboard.dag ?? {}) as { nodes?: Record<string, ShownNode>; arcs?: ShownArc[]; outputSlotAliases?: Record<string, unknown> };
  const shownNodes = dag.nodes ?? {};
  const arcs = dag.arcs ?? [];
  const defaults = (dagboard.defaultValues ?? {}) as Record<string, { items?: { name?: string; value?: unknown }[] }>;

  // The widgets of the panels, by node id, and where each is
  const entries = new Map<number, { subtype: string; label: string; settings: Record<string, unknown> }>();
  const panelOf = (panel: ShownPanel | undefined) => (panel?.inputWidgets ?? []).flatMap(({ widget }) => (widget?.id === undefined ? [] : [widget]));
  const entry = (widget: NonNullable<ShownWidget['widget']>) => {
    entries.set(widget.id ?? 0, { subtype: widget.widgetSubtype ?? '', label: widget.label ?? '', settings: { ...(widget.jsonSettings ?? {}) } });
    return widget.id ?? 0;
  };
  panelOf(dagboard.inputPanel as ShownPanel | undefined).forEach(entry);
  const tabs = ((dagboard.tabs ?? []) as ShownTab[]).map((tab) => {
    if (tab.description) leftOut.add("the tabs' descriptions");
    const outputPanels = tab.outputPanels ?? [];
    if (outputPanels.length > 1) leftOut.add("the tabs' split into output panels: a tab's outputs go in one");
    const items = [...panelOf(tab.inputPanel).map(entry)];
    for (const panel of outputPanels) {
      if (panel.title || panel.description) leftOut.add("the output panels' titles and descriptions");
      if ((panel.inputPanel?.inputWidgets ?? []).length > 0) reasons.push('an output panel has inputs of its own');
      for (const { widget } of panel.visualizationWidgets ?? []) {
        if (widget !== undefined) items.push(entry(widget));
      }
    }
    return { name: tab.name ?? '', items };
  });
  if (((dagboard.modals ?? []) as unknown[]).length > 0) reasons.push('it has modals');
  if (((dagboard.subdagboardSelector ?? []) as unknown[]).length > 0) reasons.push('it has subdagboard selectors');
  if (Object.keys(dag.outputSlotAliases ?? {}).length > 0) reasons.push('it has output slot aliases');
  leftOut.add("the widgets' places and sizes, which the engine lays out again");

  const into = (id: number) => arcs.filter(({ target }) => (target?.nodeId ?? 0) === id);
  const reference = (arc: ShownArc): PlanValue & { node: number } => {
    const node = arc.source?.nodeId ?? 0;
    const output = arc.source?.slotKey ?? '';
    const source = shownNodes[String(node)];
    if (source?.widget !== undefined && output !== '') reasons.push(`node ${node}'s ${output} goes to node ${arc.target?.nodeId ?? 0}, and a module takes only an input's value`);
    return { node, output: source?.function !== undefined && output !== '' ? output : null };
  };

  const nodes = new Map<number, ModuleJoin['nodes'][number]>();
  const brickNames: string[] = [];
  for (const [key, node] of Object.entries(shownNodes)) {
    const id = Number(key);
    if (node.function !== undefined) {
      const functionId = node.function.functionId ?? '';
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(functionId)) {
        reasons.push(functionId.includes('/') ? `node ${id} runs ${functionId}, a library's brick, and a module holds only the user's own` : `node ${id}'s brick ${functionId} isn't a Python name`);
        continue;
      }
      if (!code.has(functionId)) {
        reasons.push(`node ${id} runs ${functionId}, which isn't one of the user's own bricks with its code`);
        continue;
      }
      if (!brickNames.includes(functionId)) brickNames.push(functionId);
      const args: Record<string, PlanValue> = {};
      for (const slot of node.function.inputs ?? []) {
        if (slot.spec?.fixture === undefined) continue;
        const literal = literalOf(slot.spec.fixture);
        if (literal === undefined) reasons.push(`node ${id}'s ${slot.name ?? ''} is a value a module can't write`);
        else args[slot.name ?? ''] = { literal };
      }
      for (const arc of into(id)) args[arc.target?.slotKey ?? ''] = reference(arc);
      nodes.set(id, { id, brick: functionId, args });
      continue;
    }
    if (node.widget === undefined) {
      reasons.push(`node ${id} is neither a brick's nor a widget's`);
      continue;
    }
    const shown = entries.get(id);
    const input = shown === undefined ? undefined : INPUT_SUBTYPES[shown.subtype];
    const output = shown === undefined ? undefined : OUTPUT_SUBTYPES[shown.subtype];
    if (shown === undefined || (input === undefined && output === undefined)) {
      reasons.push(shown === undefined ? `widget node ${id} is in no panel` : `node ${id} is a ${shown.subtype}, which a module has no call for`);
      continue;
    }
    const kwargs: Record<string, PlanValue> = {};
    const settings = { ...shown.settings };
    if (output !== undefined) {
      const [arc, ...more] = into(id);
      if (arc === undefined || more.length > 0 || (arc.target?.slotKey ?? '') !== '') {
        reasons.push(`node ${id}, a ${shown.subtype}, must show one value`);
        continue;
      }
      if (MODULE_OUTPUTS[output]!.format && typeof settings[FORMAT] === 'string') {
        kwargs.format = { literal: settings[FORMAT] };
        delete settings[FORMAT];
      }
      if (Object.keys(settings).length > 0) kwargs.settings = { literal: settings };
      nodes.set(id, { id, widget: output, args: [{ literal: shown.label }, reference(arc)], kwargs });
      continue;
    }
    const word = MODULE_INPUTS[input!]!;
    if (word.options) {
      const arc = into(id).find(({ target }) => target?.slotKey === SELECTIONS);
      const fixture = node.widget.inputs?.find(({ name }) => name === SELECTIONS)?.spec?.fixture;
      const options = arc !== undefined ? reference(arc) : fixture !== undefined ? literalOf(fixture) : undefined;
      if (options === undefined) {
        reasons.push(`node ${id}, a ${shown.subtype}, has no options a module can write`);
        continue;
      }
      kwargs.options = arc !== undefined ? (options as PlanValue) : { literal: options };
      if (settings[NEW_SELECTIONS] === false) delete settings[NEW_SELECTIONS];
    }
    const value = defaults[String(id)]?.items?.[0]?.value;
    const literal = value === undefined ? undefined : literalOf(value, word === MODULE_INPUTS.date_input);
    if (literal !== undefined) kwargs.default = { literal };
    else if (value !== undefined || word.empty === undefined) reasons.push(`node ${id}, a ${shown.subtype}, has a default a module can't write`);
    if (Object.keys(settings).length > 0) kwargs.settings = { literal: settings };
    nodes.set(id, { id, widget: input!, args: [{ literal: shown.label }], kwargs, var: nameOf(shown.label) });
  }
  if (reasons.length > 0) {
    throw new NotAModule(reasons);
  }

  // Each node after those it reads, from the lowest id
  const ordered: ModuleJoin['nodes'] = [];
  const done = new Set<number>();
  const visit = (id: number, path: Set<number>) => {
    if (done.has(id) || path.has(id) || !nodes.has(id)) return;
    path.add(id);
    for (const arc of into(id)) visit(arc.source?.nodeId ?? 0, path);
    done.add(id);
    ordered.push(nodes.get(id)!);
  };
  [...nodes.keys()].sort((a, b) => a - b).forEach((id) => visit(id, new Set()));
  return {
    plan: {
      bricks: brickNames.map((name) => ({ name, code: code.get(name)! })),
      nodes: ordered,
      tabs: tabs.map(({ name, items }) => ({ name, items })),
    },
    leftOut: [...leftOut],
  };
}

// An input widget's name in the module, from its label, such as region for Region
function nameOf(label: string): string {
  const words = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return words === '' ? 'value' : /^\d/.test(words) ? `value_${words}` : words;
}

// A value of the dagboard as a literal of the module: a scalar, a date for a date input, a list of
// a series' strings or numbers, or none; or undefined for a value a module can't write
function literalOf(value: unknown, date = false): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  const { scalar, series, none } = value as { scalar?: Record<string, unknown>; series?: { values?: Record<string, { items?: unknown[] }> }; none?: unknown };
  if (none !== undefined) return null;
  if (scalar !== undefined) {
    const [kind, inner] = Object.entries(scalar)[0] ?? ['string', ''];
    switch (kind) {
      case 'string':
      case 'float':
      case 'bool':
        return inner;
      case 'int':
        return Number(inner);
      case 'timestamp':
        return date && typeof inner === 'string' ? inner.slice(0, 10) : undefined;
      default:
        return undefined;
    }
  }
  if (series !== undefined) {
    const [kind, array] = Object.entries(series.values ?? { strings: { items: [] } })[0] ?? [];
    const items = array?.items ?? [];
    if (kind === 'strings') return items;
    if (kind === 'doubles' || kind === 'floats') return items;
    if (kind === 'ints') return items.map(Number);
  }
  return undefined;
}
