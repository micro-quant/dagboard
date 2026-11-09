// The runs of the operations on dagboards and widgets: the dagboards the model lists, reads,
// validates, saves and computes, and the widget catalogue.

import { toJson, type JsonValue } from '@bufbuild/protobuf';
import { describeWidgets, type OperationName } from '@microquant/contracts/ai';
import { dagboardNameMessage } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { BadNodesSchema, DAGSchema, DagResultsSchema, type DAG } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { DAGBOARD, dagboardArg, dagOf, resourceId, stringArg } from './args.ts';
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
    const dagboard = dagboardArg(args);
    checkPanels(dagboard, describeWidgets(null, await installed()).widgets);
    const badNodes = await validate(dagOf(dagboard), call);
    return { output: compact(BadNodesSchema, message(BadNodesSchema, badNodes)) };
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
    const dagboard = dagboardArg(args);
    checkPanels(dagboard, describeWidgets(null, await installed()).widgets);
    const { items = {} } = (await validate(dagOf(dagboard), call)) as { items?: Record<string, unknown> };
    if (Object.keys(items).length > 0) {
      throw new Error('dagboard validation failed; fix the validation errors before saving');
    }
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

  compute_dag: async (args, call) => {
    const dagboard = dagboardArg(args);
    const dag = dagOf(dagboard);
    const { defaultValues = {} } = toJson(DagboardSchema, dagboard) as { defaultValues?: JsonValue };
    let results: unknown;
    try {
      results = await call('mq.dag.DagService/Compute', { dag: toJson(DAGSchema, dag), outputFixtures: defaultValues });
    } catch (err) {
      throw err instanceof RpcError && err.code === Code.INVALID_ARGUMENT ? new Error("the dag can't be computed; check it with validate_dagboard") : err;
    }
    return { output: compact(DagResultsSchema, message(DagResultsSchema, results)) };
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

const validate = (dag: DAG, call: Call): Promise<unknown> => call('mq.dag.DagService/Validate', toJson(DAGSchema, dag));
