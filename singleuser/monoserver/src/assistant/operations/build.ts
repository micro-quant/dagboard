// build_dagboard, which only an MCP app offers: a dagboard's bricks and the dagboard in one call,
// which the user confirms once. It runs the operations a build otherwise calls one by one, so its
// checks and answers are theirs:
// - each brick is created by create_function's own run, so its name's refs, its refusal of a name
//   the user's bricks have and its answer are create_function's, and one brick's failure doesn't
//   stop the others. In an import, a brick that an earlier build of the import created is saved in
//   place: a fix sends only the bricks it changes, and never replaces a brick the user had;
// - then, once every brick is created, the dagboard is computed by compute_dag's own run, which
//   fills and validates it first, and its nodes' results are compute_dag's, summarised as it gives
//   them. A dagboard computed against a brick that wasn't created would run the user's brick of
//   that name, or none, so a failed brick leaves the dagboard uncomputed;
// - when every node computed, save_dagboard's own run saves the dagboard compute_dag computed, by
//   its draft. In an import, a name the user's dagboards have that the import didn't save is
//   theirs, so the dagboard goes under the first free one, such as `sales 2`.
// A brick that no function node of the computed dagboard runs is run on its fixtures, as
// create_function's answer over MCP carries it (fixtures.ts), so every brick is checked once. The
// answer opens with what failed, then gives each brick's result in order, each node's status and
// results, the brick outputs and visualizations that show nothing, and whether it saved, so a model
// that reads only its first lines doesn't take a broken build for a saved one.
// A build that computed and saved, with every brick's run clean, answers in short unless `detail`
// asks for it in full: a line a brick, a line a node with its status and the start of each of its
// values (a scalar's value, a series' or a table's shape and first values), what shows nothing,
// and where it saved. Every answer stays in the model's context for the rest of its conversation,
// and a build that worked needs no more to be checked; one that failed answers in full, since its
// fix needs the values.

import type { ImportBuilt } from '@microquant/contracts/mcp-app';
import { MAX_BUILD_BRICKS } from '@microquant/contracts/mcp-app';
import type { Dagboard } from '@microquant/contracts/shared/dagboard';
import { messageOf } from '../../errors.ts';
import type { OperationResult } from '../operations.ts';
import type { ChatOperation } from '../threads.ts';
import type { Args } from './args.ts';
import { keptDraft } from './drafts.ts';
import { pandasRuntime } from './functions.ts';

/** One brick of build_dagboard's arguments: create_function's, with a runtime that may be null. */
export interface BuildBrick {
  name: string;
  code: string;
  runtime: string | null;
}

/** build_dagboard's arguments, once they pass. */
export interface BuildArgs {
  resourceId: string;
  bricks: BuildBrick[];
  dagboard: Record<string, unknown> | null;
  /** Whether a build that computed and saved answers in full, as a failed one does, rather than in short. */
  detail: boolean;
}

/** What a build runs on: the operations, as the model's calls run them, for the workspace. */
export interface Builder {
  /** Runs an operation as Operations.run does. */
  run(name: string, args: Args): Promise<OperationResult>;
  /** create_function's run on `brick`, in place of the brick of its name with `replace`. */
  save(brick: Args, replace: boolean): Promise<OperationResult>;
  /** create_function's answer `output` with the brick's run on its fixtures (fixtures.ts). */
  withFixturesRun(output: string): Promise<string>;
  /** The dagboard resource ID that `id`, as the model writes it, names, as the store keeps it. */
  storedDagboardId(id: string): Promise<string>;
  signal: AbortSignal;
}

/** What a build made and answers. */
export interface BuildResult {
  output: string;
  isError: boolean;
  /** The dagboard it saved, or else the first brick it made, which the app opens. */
  made?: ChatOperation;
  /** The name it saved the dagboard under, as the model reads it. */
  saved?: string;
  /** In an import, what its builds made, this one's too. */
  built?: ImportBuilt;
  /** Once saved, the summary of the build that the user's review shows. */
  reviewSummary?: string;
}

const BRICK_FIELDS = '{name, code, runtime}';

/** build_dagboard's arguments, or an Error that says which rule they break, for the model. */
export function buildArgs(args: Args): BuildArgs {
  const { resource_id: resourceId, bricks = null, dagboard = null, detail = null } = args;
  if (bricks === null && dagboard === null) {
    throw new Error('bricks and dagboard are both null: give the bricks to create, the dagboard to compute and save, or both');
  }
  if (dagboard !== null && (typeof dagboard !== 'object' || Array.isArray(dagboard))) {
    throw new Error('dagboard must be the mq.dagboard.Dagboard as a JSON object, not text or a list, or null');
  }
  if (dagboard !== null && (typeof resourceId !== 'string' || resourceId.trim() === '')) {
    throw new Error("resource_id must be the dagboard's name, such as sales");
  }
  if (detail !== null && typeof detail !== 'boolean') {
    throw new Error('detail must be true for the full answer, or false or null for the short one on a build that computes and saves');
  }
  return {
    resourceId: typeof resourceId === 'string' ? resourceId.trim() : '',
    bricks: bricks === null ? [] : bricksOf(bricks),
    dagboard: dagboard as Record<string, unknown> | null,
    detail: detail === true,
  };
}

function bricksOf(bricks: unknown): BuildBrick[] {
  if (!Array.isArray(bricks)) {
    throw new Error(`bricks must be a list of bricks, each ${BRICK_FIELDS}, or null`);
  }
  if (bricks.length === 0) {
    throw new Error(`bricks holds no brick: give 1 to ${MAX_BUILD_BRICKS}, or null for none`);
  }
  if (bricks.length > MAX_BUILD_BRICKS) {
    throw new Error(`bricks holds ${bricks.length} bricks, more than the ${MAX_BUILD_BRICKS} one call creates: send the others in another call, with dagboard null in the first`);
  }
  const names = new Set<string>();
  return bricks.map((brick: unknown, i) => {
    if (brick === null || typeof brick !== 'object' || Array.isArray(brick)) {
      throw new Error(`bricks[${i}] must be a brick, ${BRICK_FIELDS}`);
    }
    const { name, code, runtime = null } = brick as Record<string, unknown>;
    const named = typeof name === 'string' && name.trim() !== '' ? name : undefined;
    const where = `bricks[${i}]${named === undefined ? '' : ` (${named})`}`;
    if (named === undefined) {
      throw new Error(`${where} has no name: each brick needs a name and code, each a string`);
    }
    if (typeof code !== 'string' || code.trim() === '') {
      throw new Error(`${where} has no code: each brick needs a name and code, each a string`);
    }
    if (runtime !== null && (typeof runtime !== 'string' || runtime.trim() === '')) {
      throw new Error(`${where}'s runtime must be a runtime, such as microquant/pyodide, or null for the Python runtime with pandas`);
    }
    if (names.has(named)) {
      throw new Error(`two bricks are named ${named}: give each brick a name of its own`);
    }
    names.add(named);
    return { name: named, code, runtime: runtime as string | null };
  });
}

/** A failure the answer opens with: a brick that wasn't created, a node that failed, or the dagboard's. */
interface Failure {
  brick?: string;
  node?: number;
  error: string;
}

/** A node of compute_dag's answer: its results or error, as it gives them. */
type NodeEntry = { id?: number; error?: { code?: string; message?: string }; inputs?: { items?: InputEntry[] }; results?: { items?: ValueEntry[] } } & Record<string, unknown>;
type ValueEntry = { name?: string; value?: unknown };
type InputEntry = ValueEntry & { from?: { node: number; output: string } };

/** A column or a log that an answer of bricks' results cut, where it is and its rows (withhold.ts). */
type Cut = { at?: string; rows?: number } & Record<string, unknown>;

/** A brick output or a visualization that shows nothing. */
interface Unshown {
  node: number;
  brick?: string;
  output?: string;
  widget?: string;
}

/**
 * Runs build_dagboard on `args` with `builder`. `importBuilt` is what the open import's builds made,
 * or undefined outside an import, where no brick is replaced and the dagboard is saved as
 * save_dagboard saves it, in place of any of its name. Rejects only when the call is stopped.
 */
export async function build(args: BuildArgs, builder: Builder, importBuilt?: ImportBuilt): Promise<BuildResult> {
  const failures: Failure[] = [];
  const bricks: Record<string, unknown>[] = [];
  const outputs = new Map<number, string>();
  let made: ChatOperation | undefined;
  const madeBricks: string[] = [];
  const runtime = args.bricks.some((brick) => brick.runtime === null) ? await defaultRuntime(builder) : undefined;
  for (const [i, brick] of args.bricks.entries()) {
    const replace = importBuilt?.bricks.includes(`_private/${brick.name}`) === true;
    try {
      const chosen = brick.runtime ?? runtime;
      if (chosen === undefined || chosen instanceof Error) {
        throw chosen ?? new Error('no runtime environment is given');
      }
      const { output, operation } = await builder.save({ name: brick.name, code: brick.code, runtime: chosen }, replace);
      bricks.push({ name: brick.name, ...(JSON.parse(output) as Record<string, unknown>) });
      outputs.set(i, output);
      if (operation !== undefined) {
        made ??= operation;
        madeBricks.push(operation.id);
      }
    } catch (err) {
      builder.signal.throwIfAborted();
      const error = messageOf(err);
      bricks.push({ name: brick.name, status: 'failed', error });
      failures.push({ brick: brick.name, error });
    }
  }

  const answer: Record<string, unknown> = {};
  const notes: string[] = [];
  let computed: { draft: string; nodes: NodeEntry[]; withheld?: Cut[]; dagboard?: Dagboard } | undefined;
  let nodes: Record<string, unknown>[] = [];
  let saved: string | undefined;
  if (args.dagboard === null) {
    notes.push('The dagboard was not computed, since none was sent: send it, with bricks null, to compute and save it.');
  } else if (failures.length > 0) {
    notes.push("The dagboard was not computed, since a brick wasn't created: fix it, and send it with the dagboard again.");
  } else {
    try {
      const { output } = await builder.run('compute_dag', { dagboard_json: JSON.stringify(args.dagboard) });
      const { draft, results = [], withheld } = JSON.parse(output) as { draft: string; results?: NodeEntry[]; withheld?: Cut[] };
      computed = { draft, nodes: results, ...(withheld !== undefined && { withheld }), dagboard: keptDraft(draft) };
    } catch (err) {
      builder.signal.throwIfAborted();
      failures.push({ error: `compute_dag failed: ${messageOf(err)}` });
      notes.push('The dagboard was not computed: its error is in failures.');
    }
  }

  if (computed !== undefined) {
    nodes = nodeStatuses(computed.nodes, computed.dagboard, args.dagboard!);
    const nodesFailed = nodes.filter(({ status }) => status === 'failed' || status === 'parent_failed').length;
    for (const node of nodes) {
      if (node.status === 'failed') {
        const brick = brickOf(args.dagboard!, node.id as number);
        const error = node.error as { code?: string; message?: string } | undefined;
        failures.push({ node: node.id as number, ...(brick !== undefined && { brick }), error: error?.message ?? error?.code ?? 'it failed' });
      }
    }
    answer.nodes = nodes;
    // Where compute_dag's answer cut a column, at its node in nodes, which keeps the answer's order
    if (computed.withheld !== undefined) {
      answer.withheld = computed.withheld.map((cut) => (typeof cut.at === 'string' ? { ...cut, at: cut.at.replace(/^results\[/, 'nodes[') } : cut));
    }
    const unshown = computed.dagboard === undefined ? [] : unshownOf(computed.dagboard, computed.nodes, args.dagboard!);
    if (unshown.length > 0) {
      answer.unshown = unshown;
    }
    if (nodesFailed > 0) {
      notes.push(`${nodesFailed} of ${nodes.length} nodes failed, so the dagboard was not saved.`);
    } else {
      try {
        const name = await nameToSave(args.resourceId, builder, importBuilt);
        const result = await builder.run('save_dagboard', { resource_id: name.id, draft: computed.draft });
        saved = name.id;
        made = result.operation ?? made;
        notes.push(`Every node computed, and the dagboard was saved as ${name.id}${name.because === undefined ? '' : `, ${name.because}`}.`);
      } catch (err) {
        builder.signal.throwIfAborted();
        failures.push({ error: `save_dagboard failed: ${messageOf(err)}` });
        notes.push('Every node computed, but the dagboard was not saved: its error is in failures.');
      }
    }
  }

  // Every brick that the computed dagboard doesn't run, run on its fixtures, as create_function's answer has it
  const ran = computed?.dagboard === undefined ? new Set<string>() : functionIds(computed.dagboard);
  for (const [i, output] of outputs) {
    const id = madeBricks.find((made) => made === `_private/${args.bricks[i]!.name}`);
    if (id === undefined || !ran.has(id)) {
      bricks[i] = { name: args.bricks[i]!.name, ...(JSON.parse(await builder.withFixturesRun(output)) as Record<string, unknown>) };
    }
  }

  const summary = [bricksSummary(bricks), ...notes].filter((line) => line !== '').join(' ');
  // In short when it computed and saved, and nothing failed, unless the model asks for detail
  const short = !args.detail && failures.length === 0 && saved !== undefined && bricks.every(ranClean);
  const output = short && computed !== undefined
    ? {
      summary,
      bricks: bricks.map(brickLine),
      nodes: nodeLines(nodes, computed.withheld ?? [], computed.dagboard, args.dagboard!),
      ...(answer.unshown !== undefined && { unshown: answer.unshown }),
      saved: true,
      resource_id: saved,
      draft: computed.draft,
    }
    : {
      ...(failures.length > 0 && { failures }),
      summary,
      bricks,
      ...answer,
      saved: saved !== undefined,
      ...(saved !== undefined && { resource_id: saved }),
      ...(computed !== undefined && { draft: computed.draft }),
    };
  const built = importBuilt === undefined
    ? undefined
    : {
      bricks: [...new Set([...importBuilt.bricks, ...madeBricks])],
      dagboards: saved === undefined ? { ...importBuilt.dagboards } : { ...importBuilt.dagboards, [args.resourceId]: saved },
    };
  return {
    output: JSON.stringify(output),
    isError: failures.length > 0,
    ...(made !== undefined && { made }),
    ...(saved !== undefined && { saved }),
    ...(built !== undefined && { built }),
    ...(saved !== undefined && computed !== undefined && { reviewSummary: reviewSummary(saved, computed.nodes.length, args.dagboard!) }),
  };
}

// What the user's review says of a build that saved: the dagboard, its bricks and its nodes
function reviewSummary(saved: string, nodes: number, sent: Record<string, unknown>): string {
  const bricks = [...new Set(Object.keys(sentNodes(sent)).flatMap((id) => brickOf(sent, Number(id)) ?? []))];
  const from = bricks.length === 0 ? '' : ` from ${bricks.length === 1 ? 'the brick' : 'the bricks'} ${listed(bricks)}`;
  return `The dagboard ${saved} was built${from}, and all ${nodes} of its nodes computed.`;
}

// Names in a sentence, such as `a, b and c`
const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// The runtime a brick of no runtime goes to, as the import's conversion picks its loaders': the
// Python runtime that lists pandas, or the first; or why there's none, for each such brick
async function defaultRuntime(builder: Builder): Promise<string | Error> {
  try {
    const runtime = pandasRuntime((await builder.run('list_runtime_environments', {})).output);
    return runtime ?? new Error('no runtime environment is given, and the app has no Python runtime: give one from list_runtime_environments');
  } catch (err) {
    builder.signal.throwIfAborted();
    return new Error(`no runtime environment is given, and list_runtime_environments failed: ${messageOf(err)}`);
  }
}

/**
 * The name to save the dagboard under, and why it isn't `resourceId`. Outside an import, it's
 * resourceId, as save_dagboard saves it. In an import, it's the name an earlier build of the import
 * saved it under, or resourceId where the user has no dagboard of that name, or else the first free
 * one: `sales 2`, `sales 3`, and so on.
 */
async function nameToSave(resourceId: string, builder: Builder, importBuilt: ImportBuilt | undefined): Promise<{ id: string; because?: string }> {
  if (importBuilt === undefined) {
    return { id: resourceId };
  }
  const earlier = importBuilt.dagboards[resourceId];
  if (earlier !== undefined) {
    return earlier === resourceId ? { id: resourceId } : { id: earlier, because: `as this import saved it before, since the user has a dagboard ${resourceId}` };
  }
  const { dagboards } = JSON.parse((await builder.run('list_dagboards', {})).output) as { dagboards: string[] };
  const theirs = new Set(await Promise.all(dagboards.map((id) => builder.storedDagboardId(id))));
  for (const ours of Object.values(importBuilt.dagboards)) {
    theirs.delete(await builder.storedDagboardId(ours));
  }
  if (!theirs.has(await builder.storedDagboardId(resourceId))) {
    return { id: resourceId };
  }
  for (let n = 2; ; n++) {
    const free = `${resourceId} ${n}`;
    if (!theirs.has(await builder.storedDagboardId(free))) {
      return { id: free, because: `since the user has a dagboard ${resourceId}` };
    }
  }
}

/**
 * Each node of the dagboard with its status and its entry of compute_dag's answer, in the answer's
 * order, so that its withheld columns' paths still name them: computed, failed, or parent_failed
 * where a node it depends on failed; then, by ID, each node the answer has none for, not_computed.
 */
function nodeStatuses(results: readonly NodeEntry[], filled: Dagboard | undefined, sent: Record<string, unknown>): Record<string, unknown>[] {
  const answered = new Set(results.map(({ id = 0 }) => id));
  const missing = nodeIds(filled, sent).filter((id) => !answered.has(id)).sort((a, b) => a - b);
  return [
    ...results.map((entry) => {
      // protojson leaves out a zero id
      const { id = 0, ...rest } = entry;
      const status = entry.error === undefined ? 'computed' : entry.error.code === 'PARENT_ERROR' ? 'parent_failed' : 'failed';
      return { id, status, ...rest };
    }),
    ...missing.map((id) => ({ id, status: 'not_computed' })),
  ];
}

function nodeIds(filled: Dagboard | undefined, sent: Record<string, unknown>): number[] {
  if (filled !== undefined) {
    return Object.keys(filled.dag?.nodes ?? {}).map(Number);
  }
  return Object.keys(sentNodes(sent)).map(Number).filter(Number.isInteger);
}

// The function nodes' bricks of the computed dagboard, by their stored ids
function functionIds(dagboard: Dagboard): Set<string> {
  return new Set(Object.values(dagboard.dag?.nodes ?? {}).flatMap(({ union }) => (union.case === 'function' ? [union.value.functionId] : [])));
}

// The nodes of the dagboard the model sent, as it wrote them
function sentNodes(sent: Record<string, unknown>): Record<string, unknown> {
  const dag = sent.dag as { nodes?: unknown } | undefined;
  return dag !== null && typeof dag === 'object' && dag.nodes !== null && typeof dag.nodes === 'object' ? (dag.nodes as Record<string, unknown>) : {};
}

// The brick of the function node `id`, as the model named it
function brickOf(sent: Record<string, unknown>, id: number): string | undefined {
  const node = sentNodes(sent)[String(id)] as { function?: { functionId?: unknown; function_id?: unknown } } | undefined;
  const functionId = node?.function?.functionId ?? node?.function?.function_id;
  return typeof functionId === 'string' ? functionId : undefined;
}

/**
 * What the computed dagboard computes and shows nothing of: each function node's output that no
 * arc takes anywhere, and each visualization widget, in a tab's or a modal's output panel, whose
 * inputs hold no data, such as none, an empty table or a series of no rows, or that has none.
 */
function unshownOf(dagboard: Dagboard, results: readonly NodeEntry[], sent: Record<string, unknown>): Unshown[] {
  const dag = dagboard.dag;
  if (dag === undefined) {
    return [];
  }
  const unshown: Unshown[] = [];
  const wired = new Set(dag.arcs.map(({ source }) => (source === undefined ? '' : `${source.nodeId}\n${source.slotKey}`)));
  for (const vertex of Object.values(dag.outputSlotAliases)) {
    wired.add(`${vertex.nodeId}\n${vertex.slotKey}`);
  }
  for (const [key, { union }] of Object.entries(dag.nodes)) {
    const node = Number(key);
    if (union.case !== 'function') continue;
    const brick = brickOf(sent, node);
    for (const { name } of union.value.outputs) {
      if (!wired.has(`${node}\n${name}`)) {
        unshown.push({ node, ...(brick !== undefined && { brick }), output: name });
      }
    }
  }
  const byId = new Map(results.map((entry) => [entry.id ?? 0, entry]));
  const valueOf = ({ value, from }: InputEntry): unknown =>
    from === undefined ? value : byId.get(from.node)?.results?.items?.find(({ name = '' }) => name === from.output)?.value;
  for (const { id, widgetSubtype } of visualizations(dagboard)) {
    const entry = byId.get(id);
    // A widget that failed is among the nodes that failed
    if (entry === undefined || entry.error !== undefined) continue;
    const inputs = entry.inputs?.items ?? [];
    if (!inputs.some((input) => holdsData(valueOf(input)))) {
      unshown.push({ node: id, widget: widgetSubtype });
    }
  }
  return unshown.sort((a, b) => a.node - b.node);
}

// The visualization widgets of the dagboard's tabs and modals
function visualizations({ tabs, modals }: Dagboard): { id: number; widgetSubtype: string }[] {
  return [...tabs.flatMap(({ outputPanels }) => outputPanels), ...modals].flatMap(({ visualizationWidgets }) =>
    visualizationWidgets.flatMap(({ widget }) => (widget === undefined ? [] : [{ id: widget.id, widgetSubtype: widget.widgetSubtype }])));
}

/** Whether a value of compute_dag's answer holds data: not none or an error, and a series or a table with rows. */
function holdsData(value: unknown): boolean {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const [kind, body] = Object.entries(value as Record<string, unknown>)[0] ?? [];
  const fields = (body ?? {}) as { index?: unknown; values?: unknown; rowsIndex?: unknown; arrays?: unknown[] };
  switch (kind) {
    case 'series':
      return rows(fields.index, [fields.values]) > 0;
    case 'dataframe':
      return rows(fields.rowsIndex, fields.arrays ?? []) > 0;
    case 'scalar':
    case 'multimap':
      return true;
    default:
      return false;
  }
}

// The rows of a series or a table: its index's first dimension's size or values, or else its columns'
function rows(index: unknown, columns: readonly unknown[]): number {
  const [first] = ((index ?? {}) as { dimensions?: { size?: number; values?: unknown }[] }).dimensions ?? [];
  if (first?.size !== undefined && first.size > 0) {
    return first.size;
  }
  return Math.max(0, ...[first?.values, ...columns].map(items));
}

// The items of an mq.wire_types.Array, whatever their type
function items(array: unknown): number {
  const [list] = Object.values((array ?? {}) as Record<string, { items?: unknown[] } | undefined>);
  return Array.isArray(list?.items) ? list.items.length : 0;
}

// How many bricks were created or replaced, and which failed, by name
function bricksSummary(bricks: readonly Record<string, unknown>[]): string {
  if (bricks.length === 0) {
    return '';
  }
  const count = (status: string) => bricks.filter((brick) => brick.status === status).length;
  const [created, replaced] = [count('created'), count('replaced')];
  const failed = bricks.filter((brick) => brick.status === 'failed').map(({ name }) => String(name));
  const all = failed.length === 0 && bricks.length > 1 ? 'all ' : '';
  const made = [
    created > 0 && `created ${created === bricks.length ? all : ''}${created} ${created === 1 ? 'brick' : 'bricks'}`,
    replaced > 0 && `replaced ${replaced === bricks.length ? all : ''}${replaced} ${replaced === 1 ? 'brick' : 'bricks'}`,
  ].filter((part): part is string => part !== false);
  const done = made.length === 0 ? 'No brick was created' : made.join(' and ').replace(/^c/, 'C').replace(/^r/, 'R');
  return failed.length === 0 ? `${done}.` : `${done}: ${failed.join(', ')} failed, as failures says.`;
}

// The short answer's lines: what each brick and each node is, its status, and the start of each of
// its values, so that a wrong result shows without its values in full

// A line's longest, and a value's in a line, past which it's cut, and the values a column shows
const LINE_CHARS = 120;
const ITEM_CHARS = 24;
const SHOWN_VALUES = 2;

// Whether a brick was created or replaced, and its run on its fixtures, if any, raised nothing
function ranClean(brick: Record<string, unknown>): boolean {
  const run = brick.fixtures_run as { error?: unknown } | undefined;
  return (brick.status === 'created' || brick.status === 'replaced') && brick.fixtures_run_failed === undefined && run?.error === undefined
    && valuesOf(run).every(({ value }) => !isFields(value) || value.error === undefined);
}

// A brick's line: its name, its status, the ref it got where that isn't its name, and its run on
// its fixtures, for a brick that no node of the dagboard runs
function brickLine(brick: Record<string, unknown>): string {
  const { name, status, function_id: ref, fixtures_run: run } = brick;
  const as = typeof ref === 'string' && ref !== name ? ` as ${ref}` : '';
  const ran = run === undefined ? '' : `, on its fixtures ${valuesLine(valuesOf(run), cutsOf((run as { withheld?: Cut[] }).withheld, /^outputs\.items\[(\d+)\]\.value\./))}`;
  return cut(`${String(name)}: ${String(status)}${as}${ran}`, LINE_CHARS);
}

/**
 * Each node's line, by ID: `<id> <brick or widget>: <status>`, then each of its values. `withheld`
 * is compute_dag's answer's, whose cuts give the rows of the values it cut, by their place in the
 * answer's results, which `nodes` keeps.
 */
function nodeLines(nodes: readonly Record<string, unknown>[], withheld: readonly Cut[], filled: Dagboard | undefined, sent: Record<string, unknown>): string[] {
  const widgets = widgetSubtypes(filled);
  return nodes
    .map((node, i) => {
      const id = node.id as number;
      const union = filled?.dag?.nodes[id]?.union;
      const kind = union?.case === 'function' ? (brickOf(sent, id) ?? union.value.functionId) : union?.case === 'widget' ? (widgets.get(id) ?? 'widget') : union?.case;
      const values = valuesLine(valuesOf(node), cutsOf(withheld, new RegExp(`^results\\[${i}\\]\\.results\\.items\\[(\\d+)\\]\\.value\\.`)));
      return { id, line: cut(`${id}${kind === undefined ? '' : ` ${kind}`}: ${String(node.status)}${values === '' ? '' : `, ${values}`}`, LINE_CHARS) };
    })
    .sort((a, b) => a.id - b.id)
    .map(({ line }) => line);
}

// The values of a node's entry or of a brick's run: its results' or its outputs' items
function valuesOf(entry: unknown): ValueEntry[] {
  const { results, outputs } = (isFields(entry) ? entry : {}) as { results?: { items?: ValueEntry[] }; outputs?: { items?: ValueEntry[] } };
  return results?.items ?? outputs?.items ?? [];
}

// The cuts of an answer's values, by the value's place among them, each with its path in the value
function cutsOf(withheld: readonly Cut[] | undefined, at: RegExp): Map<number, Cut[]> {
  const cuts = new Map<number, Cut[]>();
  for (const each of withheld ?? []) {
    const found = typeof each.at === 'string' ? at.exec(each.at) : null;
    if (found !== null) {
      const place = Number(found[1]);
      cuts.set(place, [...(cuts.get(place) ?? []), { ...each, at: each.at!.slice(found[0].length) }]);
    }
  }
  return cuts;
}

// Values in a line: one alone, or each with its name
function valuesLine(values: readonly ValueEntry[], cuts: Map<number, Cut[]>): string {
  const shown = values.map(({ value }, i) => preview(value, cuts.get(i) ?? []));
  return values.length === 1 ? shown[0]! : values.map(({ name = '' }, i) => `${name === '' ? `[${i}]` : name}=${shown[i]}`).join('; ');
}

/**
 * The start of a value of compute_dag's answer: a scalar's value; a series' rows and its first
 * values; a table's rows and columns, its first column's name and first values; a map's entries
 * and its first. `cuts` are the columns the answer cut in it, whose rows are their own.
 */
function preview(value: unknown, cuts: readonly Cut[]): string {
  const [kind, body] = isFields(value) ? (Object.entries(value)[0] ?? []) : [];
  const fields = (isFields(body) ? body : {}) as {
    index?: unknown; values?: unknown; rowsIndex?: unknown; colsIndex?: unknown; arrays?: unknown[]; message?: unknown; code?: unknown;
  };
  const cutRows = (...paths: string[]) => Math.max(0, ...cuts.filter(({ at = '' }) => paths.some((path) => at.startsWith(path))).map(({ rows = 0 }) => rows));
  switch (kind) {
    case 'scalar': {
      const [type, item] = Object.entries(fields)[0] ?? [];
      return type === undefined ? 'none' : shownItem(type, item);
    }
    case 'series': {
      const rows = Math.max(indexRows(fields.index), columnOf(fields.values).length, cutRows('series.'));
      return `series of ${rows}${firstValues(fields.values, rows)}`;
    }
    case 'dataframe': {
      const columns = fields.arrays ?? [];
      const rows = Math.max(indexRows(fields.rowsIndex), ...columns.map((array) => columnOf(array).length), cutRows('dataframe.rowsIndex', 'dataframe.arrays'));
      const [first] = columnOf(((fields.colsIndex ?? {}) as { dimensions?: { values?: unknown }[] }).dimensions?.[0]?.values);
      return `table ${rows}×${columns.length}${first === undefined ? '' : `, ${first}`}${firstValues(columns[0], rows)}`;
    }
    case 'multimap': {
      const [type, map] = Object.entries(fields)[0] ?? [];
      const entries = ((isFields(map) ? map.items : undefined) ?? []) as { name?: string; value?: unknown }[];
      const size = Math.max(entries.length, cutRows('multimap.'));
      const shown = entries.slice(0, SHOWN_VALUES).map(({ name = '', value: item }) => `${cut(name, ITEM_CHARS)}=${shownItem(type ?? '', item)}`);
      return `map of ${size}${shown.length === 0 ? '' : `: ${shown.join(', ')}${size > shown.length ? ', …' : ''}`}`;
    }
    case 'error':
      return `error: ${cut(String(fields.message ?? fields.code ?? ''), 2 * ITEM_CHARS)}`;
    case 'none':
      return 'none';
    default:
      return kind ?? 'none';
  }
}

// The first values of an mq.wire_types.Array of `rows` rows, after a colon, and an ellipsis for the rest
function firstValues(array: unknown, rows: number): string {
  const [type] = Object.keys((isFields(array) ? array : {})).filter((key) => key !== 'masked');
  const masked = isFields(array) && isFields(array.masked) ? array.masked : {};
  const shown = columnOf(array).slice(0, SHOWN_VALUES).map((item, i) => (i in masked ? 'null' : shownItem(type ?? '', item)));
  return shown.length === 0 ? '' : `: ${shown.join(', ')}${rows > shown.length ? ', …' : ''}`;
}

// A value of a column or a scalar, by its type: a number to 6 significant digits, a timestamp at
// midnight as its date, a string quoted, each cut
function shownItem(type: string, item: unknown): string {
  if (typeof item === 'number') {
    return Number.isInteger(item) ? String(item) : String(Number(item.toPrecision(6)));
  }
  if (type === 'bytes') {
    return 'bytes';
  }
  if (typeof item === 'string') {
    if (type === 'string' || type === 'strings') {
      return cut(JSON.stringify(item), ITEM_CHARS);
    }
    return cut(type === 'timestamp' || type === 'timestamps' ? item.replace(/T00:00:00(\.0+)?Z$/, '') : item, ITEM_CHARS);
  }
  return cut(JSON.stringify(item) ?? 'none', ITEM_CHARS);
}

// The items of an mq.wire_types.Array, whatever their type
function columnOf(array: unknown): unknown[] {
  const list = Object.entries((isFields(array) ? array : {})).find(([key]) => key !== 'masked')?.[1];
  return isFields(list) && Array.isArray(list.items) ? list.items : [];
}

// The rows of an index: its first dimension's size, or its values
function indexRows(index: unknown): number {
  const [first] = ((isFields(index) ? index : {}) as { dimensions?: { size?: number; values?: unknown }[] }).dimensions ?? [];
  return Math.max(first?.size ?? 0, columnOf(first?.values).length);
}

// The subtypes of the dagboard's widgets, by their nodes' IDs
function widgetSubtypes(dagboard: Dagboard | undefined): Map<number, string> {
  const subtypes = new Map<number, string>();
  if (dagboard === undefined) {
    return subtypes;
  }
  const panels = [...dagboard.tabs.flatMap(({ outputPanels }) => outputPanels), ...dagboard.modals];
  const inputs = [dagboard.inputPanel, ...dagboard.tabs.map(({ inputPanel }) => inputPanel), ...panels.map(({ inputPanel }) => inputPanel)];
  for (const { widget } of [...inputs.flatMap((panel) => panel?.inputWidgets ?? []), ...panels.flatMap(({ visualizationWidgets }) => visualizationWidgets)]) {
    if (widget !== undefined && widget.widgetSubtype !== '') {
      subtypes.set(widget.id, widget.widgetSubtype);
    }
  }
  return subtypes;
}

// `text`, cut to `chars` characters with an ellipsis, between whole characters
function cut(text: string, chars: number): string {
  return text.length <= chars ? text : `${text.slice(0, chars - 1).replace(/[\uD800-\uDBFF]$/u, '')}…`;
}

function isFields(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
