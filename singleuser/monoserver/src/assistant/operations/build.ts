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
  const { resource_id: resourceId, bricks = null, dagboard = null } = args;
  if (bricks === null && dagboard === null) {
    throw new Error('bricks and dagboard are both null: give the bricks to create, the dagboard to compute and save, or both');
  }
  if (dagboard !== null && (typeof dagboard !== 'object' || Array.isArray(dagboard))) {
    throw new Error('dagboard must be the mq.dagboard.Dagboard as a JSON object, not text or a list, or null');
  }
  if (dagboard !== null && (typeof resourceId !== 'string' || resourceId.trim() === '')) {
    throw new Error("resource_id must be the dagboard's name, such as sales");
  }
  return { resourceId: typeof resourceId === 'string' ? resourceId.trim() : '', bricks: bricks === null ? [] : bricksOf(bricks), dagboard: dagboard as Record<string, unknown> | null };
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
  let computed: { draft: string; nodes: NodeEntry[]; withheld?: { at?: string }[]; dagboard?: Dagboard } | undefined;
  let saved: string | undefined;
  let nodesFailed = 0;
  if (args.dagboard === null) {
    notes.push('The dagboard was not computed, since none was sent: send it, with bricks null, to compute and save it.');
  } else if (failures.length > 0) {
    notes.push("The dagboard was not computed, since a brick wasn't created: fix it, and send it with the dagboard again.");
  } else {
    try {
      const { output } = await builder.run('compute_dag', { dagboard_json: JSON.stringify(args.dagboard) });
      const { draft, results = [], withheld } = JSON.parse(output) as { draft: string; results?: NodeEntry[]; withheld?: { at?: string }[] };
      computed = { draft, nodes: results, ...(withheld !== undefined && { withheld }), dagboard: keptDraft(draft) };
    } catch (err) {
      builder.signal.throwIfAborted();
      failures.push({ error: `compute_dag failed: ${messageOf(err)}` });
      notes.push('The dagboard was not computed: its error is in failures.');
    }
  }

  if (computed !== undefined) {
    const nodes = nodeStatuses(computed.nodes, computed.dagboard, args.dagboard!);
    nodesFailed = nodes.filter(({ status }) => status === 'failed' || status === 'parent_failed').length;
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
  const output = {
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
