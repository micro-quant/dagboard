// The runs of the operations on dagboards and widgets: the dagboards the model lists, reads,
// validates, saves and computes, and the widget catalogue. compute_dag and save_dagboard validate
// the dagboard's DAG first, and refuse one with bad nodes with an error that gives them as
// validate_dagboard does, so the model needs no validate_dagboard call before either. compute_dag's
// answer gives each value once: a node's input that is its parent's output names that output in
// place of the value. All three fill the dagboard first (@microquant/contracts/dagboard-fill), so
// the model may leave out its nodes' slots and the layout modes the engine derives, and the stored
// dagboard is as complete as one written out in full. Then they check its function nodes against
// their bricks, as the editor does when the dagboard opens (brick-sync.ts), and give a node whose
// slots don't match its brick's among the bad nodes, so a saved dagboard opens in sync.

import { toJson, type JsonValue } from '@bufbuild/protobuf';
import { describeWidgets, type OperationName, type Widget } from '@microquant/contracts/ai';
import { dagboardNameMessage } from '@microquant/contracts/bundles';
import { bricksToFill, fillDagboard } from '@microquant/contracts/dagboard-fill';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { BadNodesSchema, DAGSchema, DagResultsSchema, type BadNodes, type DAG, type DagResultsJson } from '@microquant/contracts/shared/dag';
import { DagboardSchema, type Dagboard } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema, type FunctionMetadata } from '@microquant/contracts/shared/faasd';
import type { NamedValueJson } from '@microquant/contracts/shared/wire_types';
import { DAGBOARD, dagboardArg, dagOf, resourceId, stringArg } from './args.ts';
import { outOfSyncErrors } from './brick-sync.ts';
import { checkPanels } from './panels.ts';
import { noSourceText, unknownSource } from './refusals.ts';
import { compact, message, type Call, type Run } from './run.ts';

export const DAGBOARD_RUNS = {
  list_dagboards: async (_, call, org) => {
    const { items = [] } = (await call('mq.object_store.SimpleObjectStore/ListObjects', {
      bucket: { objectType: DAGBOARD, org, name: '*' }, includePrivateBuckets: true,
    })) as { items?: { org?: string; bucket?: string; name?: string }[] };
    const dagboards = items.map(({ org = '', bucket = '', name = '' }) => [DAGBOARD, org, bucket, name].join('/'));
    return { output: JSON.stringify({ dagboards }) };
  },

  get_dagboard: async (args, call) => {
    const { org, bucket, objectId } = resourceId(stringArg(args, 'resource_id'));
    let answer: { object?: Record<string, JsonValue> | null };
    try {
      answer = (await call('mq.object_store.SimpleObjectStore/GetObject', {
        objectRef: { bucket: { objectType: DAGBOARD, org, name: bucket }, ref: { objectId } },
      })) as typeof answer;
    } catch (err) {
      throw err instanceof RpcError && err.code === Code.NOT_FOUND ? new Error(noSourceText(err) ?? 'dagboard not found', { cause: err }) : err;
    }
    if (!answer.object) {
      throw new Error('failed to get dagboard');
    }
    // The object is a google.protobuf.Any: its fields, with its type
    const dagboard = { ...answer.object };
    delete dagboard['@type'];
    return { output: compact(DagboardSchema, message(DagboardSchema, dagboard)) };
  },

  validate_dagboard: async (args, call, _, installed) => {
    const widgets = describeWidgets(null, await installed()).widgets;
    const { dagboard, bricks } = await filled(dagboardArg(args), call, widgets);
    checkPanels(dagboard, widgets);
    const badNodes = await validate(dagOf(dagboard), bricks, call);
    return { output: compact(BadNodesSchema, badNodes) };
  },

  save_dagboard: async (args, call, _, installed) => {
    const id = stringArg(args, 'resource_id');
    const { org, bucket, objectId } = resourceId(id);
    if (bucket === '_private' && org !== '_root') {
      throw new Error(`your own dagboards belong to no org, so this one can't name the org ${org}`);
    }
    // The app's Save dialog's rule: the dagboard's name is its file's
    const badName = dagboardNameMessage(objectId);
    if (badName !== undefined) {
      throw new Error(badName);
    }
    const widgets = describeWidgets(null, await installed()).widgets;
    const { dagboard, bricks } = await filled(dagboardArg(args), call, widgets);
    checkPanels(dagboard, widgets);
    await refuseBadNodes(dagOf(dagboard), bricks, call, 'dagboard validation failed; fix the validation errors before saving');
    const bucketRef = { objectType: DAGBOARD, org, name: bucket };
    try {
      await call('mq.object_store.SimpleObjectStore/PutObject', {
        bucket: bucketRef,
        objectId,
        object: { '@type': DAGBOARD, ...(toJson(DagboardSchema, dagboard) as Record<string, JsonValue>) },
        searchMetadata: await storedSearchMetadata(call, { bucket: bucketRef, ref: { objectId } }),
      });
    } catch (err) {
      const text = noSourceText(err);
      throw text === undefined ? err : new Error(text, { cause: err });
    }
    return { output: JSON.stringify({ status: 'saved', resource_id: id }), operation: { type: 'save_dagboard', id } };
  },

  compute_dag: async (args, call, _, installed) => {
    const { dagboard, bricks } = await filled(dagboardArg(args), call, describeWidgets(null, await installed()).widgets);
    const dag = dagOf(dagboard);
    await refuseBadNodes(dag, bricks, call, "the dag isn't valid, so nothing was computed; fix its bad nodes");
    const { defaultValues = {} } = toJson(DagboardSchema, dagboard) as { defaultValues?: JsonValue };
    let results: unknown;
    try {
      results = await call('mq.dag.DagService/Compute', { dag: toJson(DAGSchema, dag), outputFixtures: defaultValues });
    } catch (err) {
      throw err instanceof RpcError && err.code === Code.INVALID_ARGUMENT ? new Error(`the dag can't be computed: ${err.message}`, { cause: err }) : err;
    }
    return { output: JSON.stringify(linkInputs(toJson(DagResultsSchema, message(DagResultsSchema, results)), dag)) };
  },

  // The built-in widgets and the packages the user installed. subtypes left out reads as null,
  // every widget, as the import's operations read their nullable arguments, and as the
  // multi-user edition reads this one
  widget_catalog: async (args, _, __, installed) => {
    const { subtypes = null } = args;
    if (subtypes !== null && (!Array.isArray(subtypes) || subtypes.some((s) => typeof s !== 'string'))) {
      throw new Error('subtypes must be a list of widget subtypes, or null');
    }
    return { output: JSON.stringify(describeWidgets(subtypes as string[] | null, await installed())) };
  },
} satisfies Partial<Record<OperationName, Run>>;

// A new dagboard's search metadata
const DAGBOARD_SEARCH_METADATA = { singleValue: { description: '', icon: 'tabler:layout-dashboard' } };

// The search metadata a dagboard has, so that saving it again keeps the description, icon and
// tags its owner gave it, or a new dagboard's
async function storedSearchMetadata(call: Call, objectRef: { bucket: { objectType: string; org: string; name: string }; ref: { objectId: string } }): Promise<JsonValue> {
  try {
    const { searchMetadata } = (await call('mq.object_store.SimpleObjectStore/GetMetadata', objectRef)) as { searchMetadata?: JsonValue | null };
    return searchMetadata ?? DAGBOARD_SEARCH_METADATA;
  } catch (err) {
    if (err instanceof RpcError && err.code === Code.NOT_FOUND && unknownSource(err) === undefined) {
      return DAGBOARD_SEARCH_METADATA;
    }
    throw err;
  }
}

/**
 * The dagboard with what the model left out filled in: each function node's slots from its brick's
 * metadata, which GetFunction gives, and the widget nodes' slots and the layout modes from
 * `widgets`, the catalogue with the installed widgets. A brick GetFunction doesn't give leaves its
 * nodes as they are, for validation or the computation to report. A dagboard with no dag is
 * refused, as it was before it was filled. With it, the metadata of every brick its function nodes
 * name that GetFunction gives, to check the nodes against; only the bricks that bricksToFill names
 * fill nodes, so a node that gives all its slots is left as it is.
 */
async function filled(dagboard: Dagboard, call: Call, widgets: readonly Widget[]): Promise<{ dagboard: Dagboard; bricks: Map<string, FunctionMetadata> }> {
  const toFill = new Set(bricksToFill(dagboard));
  const named = new Set(Object.values(dagOf(dagboard).nodes).map(({ union }) => (union.case === 'function' ? union.value.functionId : '')));
  named.delete('');
  const bricks = new Map<string, FunctionMetadata>();
  for (const functionId of named) {
    try {
      const { metadata } = message(FunctionInfoSchema, await call('mq.faasd.FunctionService/GetFunction', { functionId }));
      if (metadata !== undefined) {
        bricks.set(functionId, metadata);
      }
    } catch (err) {
      // A brick that only the check needs is left unchecked whatever GetFunction's error
      if (!(err instanceof RpcError) || (err.code === Code.INTERNAL && toFill.has(functionId))) {
        throw err;
      }
    }
  }
  const filling = new Map([...bricks].filter(([functionId]) => toFill.has(functionId)));
  return { dagboard: fillDagboard(dagboard, { bricks: filling, widgets }), bricks };
}

/**
 * The DAG's bad nodes, by node ID, empty when it's valid: the engine's, and each function node
 * whose slots don't match its brick's in `bricks`. A node that is both gives the mismatch, since
 * the engine checks the arcs against the slots that the fix changes.
 */
async function validate(dag: DAG, bricks: ReadonlyMap<string, FunctionMetadata>, call: Call): Promise<BadNodes> {
  const badNodes = message(BadNodesSchema, await call('mq.dag.DagService/Validate', toJson(DAGSchema, dag)));
  for (const [id, error] of outOfSyncErrors(dag, bricks)) {
    badNodes.items[id] = error;
  }
  return badNodes;
}

/**
 * Throws `refusal`, then each bad node of the DAG, as validate_dagboard answers them, when it has
 * any, so the model can fix them all without validating the dagboard on its own.
 */
async function refuseBadNodes(dag: DAG, bricks: ReadonlyMap<string, FunctionMetadata>, call: Call, refusal: string): Promise<void> {
  const badNodes = await validate(dag, bricks, call);
  if (Object.keys(badNodes.items).length > 0) {
    throw new Error(`${refusal}: ${compact(BadNodesSchema, badNodes)}`);
  }
}

/** An input of compute_dag's answer that names the output wired to it in place of its value. */
interface LinkedInput {
  name?: string;
  from: { node: number; output: string };
}

/**
 * compute_dag's answer with each node's input that has the value of the output wired to it, as the
 * answer gives that output, naming the output in place of the value: `{name, from: {node, output}}`.
 * The value is then in the answer once, at the node that gave it, rather than again at each node it
 * feeds. An input that no single arc feeds, or whose source the answer gives no equal value for,
 * such as a fixture, a default or a parent that failed, keeps its value.
 */
function linkInputs(answer: DagResultsJson, dag: DAG): object {
  if (answer.results === undefined) {
    return answer;
  }
  // protojson leaves out a zero id and an empty name, such as a brick's one unnamed output
  const outputs = new Map(answer.results.map(({ id = 0, results }) => [id, new Map((results?.items ?? []).map(({ name = '', value }) => [name, value]))]));
  const sources = new Map<string, LinkedInput['from'][]>();
  for (const { source, target } of dag.arcs) {
    if (source !== undefined && target !== undefined) {
      const key = slot(target.nodeId, target.slotKey);
      sources.set(key, [...(sources.get(key) ?? []), { node: source.nodeId, output: source.slotKey }]);
    }
  }
  const linked = (node: number, input: NamedValueJson): NamedValueJson | LinkedInput => {
    const from = sources.get(slot(node, input.name ?? ''));
    const source = from?.length === 1 ? from[0]! : undefined;
    const value = source === undefined ? undefined : outputs.get(source.node)?.get(source.output);
    return value !== undefined && input.value !== undefined && JSON.stringify(value) === JSON.stringify(input.value)
      ? { ...(input.name !== undefined && { name: input.name }), from: source! }
      : input;
  };
  return {
    ...answer,
    results: answer.results.map((node) =>
      node.inputs?.items === undefined ? node : { ...node, inputs: { items: node.inputs.items.map((input) => linked(node.id ?? 0, input)) } }),
  };
}

const slot = (node: number, key: string): string => `${node}\n${key}`;
