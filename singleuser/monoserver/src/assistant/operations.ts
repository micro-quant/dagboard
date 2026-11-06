// The AI operations run against the monoserver's own router: each calls its gateway
// methods through the router's unary, with the JSON its implementation note gives
// (common/contracts/ai/operations/), as ai-assistant's handler does. Their calls carry no
// metadata, so the user's key never reaches a service, the executor or the metadata extractor.
// An operation whose call the router fails, such as a brick whose runtime has no host, fails, and
// the model hears why. The create_widgets feature's operations, which the single-user
// assistant adds to its chat, call the router's Widgets methods instead (widget-operations.ts).

import { fromJson, toJson, type DescMessage, type JsonValue, type MessageShape } from '@bufbuild/protobuf';
import {
  createWidgets, describeWidgets, getOperation, installedWidgetEntry, probeUrlCode, type CreateWidgetsOperationName, type Operation, type OperationName,
  type Widget,
} from '@microquant/contracts/ai';
import { shownOutput, storedArgs } from '@microquant/contracts/ai-refs';
import { dagboardNameMessage } from '@microquant/contracts/bundles';
import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import { BROWSER_NAMESPACE, SOURCES_ERROR_DOMAIN, UNKNOWN_SOURCE } from '@microquant/contracts/sources';
import { LIST_WIDGETS, type ListWidgetsResponse } from '@microquant/contracts/widget-packages';
import { BadNodesSchema, DAGSchema, DagResultsSchema, type DAG } from '@microquant/contracts/shared/dag';
import { DagboardSchema, type Dagboard, type InputPanel, type OutputPanel, type Widget as PanelWidget } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema, FunctionResponseSchema, FunctionsMetadataSchema } from '@microquant/contracts/shared/faasd';
import { RuntimeDescriptorSchema } from '@microquant/contracts/shared/runtime';
import { ValueMapSchema } from '@microquant/contracts/shared/wire_types';
import { messageOf } from '../errors.ts';
import type { ChatOperation } from './threads.ts';
import { WIDGET_RUNS } from './widget-operations.ts';

/** Where operations send their calls: the router. */
export interface OperationGateway {
  unary(method: string, body: unknown, context: CallContext): Promise<unknown>;
}

/** What an operation gives the model, and what it made, for the answer's operations. */
export interface OperationResult {
  output: string;
  operation?: ChatOperation;
}

const DAGBOARD = 'mq.dagboard.Dagboard';

type Call = (method: string, body: unknown) => Promise<unknown>;
type Args = Record<string, unknown>;
/** The catalogue's entries for the widget packages the user installed. */
type Installed = () => Promise<Widget[]>;
type Run = (args: Args, call: Call, org: string, installed: Installed) => Promise<OperationResult>;

/**
 * The namespaces of the sources the user added, and the libraries whose bricks the app names
 * `<library>/<module.path>`, whose bricks and dagboards the model names as the app does.
 */
export type SourceNamespaces = () => Promise<readonly string[]>;

export class Operations {
  private readonly gateway: OperationGateway;
  private readonly namespaces: SourceNamespaces;

  constructor(gateway: OperationGateway, namespaces: SourceNamespaces = async () => []) {
    this.gateway = gateway;
    this.namespaces = namespaces;
  }

  /**
   * Runs the operation named `name` on the model's arguments, for the user's org: one of the chat's,
   * or of the create_widgets feature's. Throws an Error whose message the model reads to correct itself.
   */
  async run(name: string, args: unknown, org: string, signal: AbortSignal): Promise<OperationResult> {
    const operation = getOperation(name);
    const widgetOperation = createWidgets.operations.find((op) => op.name === name);
    if (operation === undefined && widgetOperation === undefined) {
      throw new UnknownOperation(name);
    }
    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      throw new Error('the arguments must be a JSON object');
    }
    if (widgetOperation !== undefined) {
      return WIDGET_RUNS[widgetOperation.name as CreateWidgetsOperationName](args as Args, (method, body) => {
        signal.throwIfAborted();
        return this.gateway.unary(method, body, { metadata: {}, signal });
      });
    }
    // The model writes and reads the refs people see, and the runs the stored ids
    const refs = { sources: [BROWSER_NAMESPACE, ...(await this.namespaces())] };
    const result = await RUNS[operation!.name](storedArgs(name, args as Args, refs), this.caller(operation!, signal), org, () => this.installedWidgets(signal));
    return { ...result, output: shownOutput(name, result.output, refs) };
  }

  // The widget packages the workspace keeps, from the router's Widgets methods: none
  // where the router has none, and only those that pass their check, each saying whether it's the
  // workspace's own
  private async installedWidgets(signal: AbortSignal): Promise<Widget[]> {
    let answer: unknown;
    try {
      answer = await this.gateway.unary(LIST_WIDGETS, {}, { metadata: {}, signal });
    } catch (err) {
      if (err instanceof RpcError && err.code === Code.UNIMPLEMENTED) {
        return [];
      }
      throw err;
    }
    return (answer as ListWidgetsResponse).widgets.flatMap(({ record, pkg }) => (pkg === undefined ? [] : [installedWidgetEntry(pkg.manifest, record.own === true)]));
  }

  // Calls only the operation's own gateway methods, with no metadata
  private caller({ name, gatewayMethods }: Operation, signal: AbortSignal): Call {
    return (method, body) => {
      if (!gatewayMethods.includes(method)) {
        throw new RpcError(Code.INTERNAL, `${name} doesn't call ${method}`);
      }
      signal.throwIfAborted();
      return this.gateway.unary(method, body, { metadata: {}, signal });
    };
  }
}

/** The model asked for an operation that doesn't exist. */
export class UnknownOperation extends Error {
  name = 'UnknownOperation';

  constructor(operation: string) {
    super(`there is no operation ${operation}`);
  }
}

/**
 * The languages the assistant writes bricks in: Python, until its instructions cover R,
 * so the model sees no other runtime and the app's R runtime stays the user's.
 */
export const ASSISTANT_LANGUAGES: readonly string[] = ['python'];

const RUNS: Record<OperationName, Run> = {
  list_runtime_environments: async (_, call, org) => {
    const { items = [] } = (await call('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironmentDetails', { org, bucket: '*', name: '*' })) as {
      items?: JsonValue[];
    };
    // Read as a RuntimeDescriptor, each environment keeps its id, language, version and packages
    // only: never a multi-user environment's variables or auth tokens
    const environments = items
      .map((item) => message(RuntimeDescriptorSchema, item))
      .filter(({ language }) => ASSISTANT_LANGUAGES.includes(language))
      .map((environment) => toJson(RuntimeDescriptorSchema, environment));
    return { output: JSON.stringify({ items: environments }) };
  },

  create_function: async (args, call) => {
    const name = stringArg(args, 'name');
    const code = stringArg(args, 'code');
    const runtimeEnvId = runtimeArg(args);
    const functionId = `_private/${name}`;
    try {
      await call('mq.faasd.FunctionService/SaveTmpFunction', {
        disallowOverwrite: true,
        functionCode: { functionId, code, runtimeEnvId },
      });
    } catch (err) {
      throw new Error(`failed to save function: ${messageOf(err)}`, { cause: err });
    }
    return { output: JSON.stringify({ status: 'created', function_id: functionId }), operation: { type: 'create_function', id: functionId } };
  },

  list_functions: async (_, call, org) => {
    const metadata = message(FunctionsMetadataSchema, await call('mq.faasd.FunctionService/ListFunctions', { org, query: '.*', queryIsRegex: true }));
    // Input fixtures can be large, and the model doesn't need them
    for (const item of Object.values(metadata.items)) {
      for (const input of item.inputs) {
        if (input.spec !== undefined) {
          input.spec.fixture = undefined;
        }
      }
    }
    return { output: compact(FunctionsMetadataSchema, metadata) };
  },

  validate_function_syntax: async (args, call) => {
    const functionId = requiredArg(args, 'function_id');
    const code = requiredArg(args, 'code');
    try {
      await call('mq.faasd.FunctionService/ValidateSyntax', { functionId, code });
    } catch (err) {
      throw new Error(`function syntax validation failed: ${messageOf(err)}`, { cause: err });
    }
    return { output: JSON.stringify({ status: 'valid', function_id: functionId }) };
  },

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

  get_function: async (args, call) => {
    const functionId = requiredArg(args, 'function_id');
    return { output: compact(FunctionInfoSchema, message(FunctionInfoSchema, await call('mq.faasd.FunctionService/GetFunction', { functionId }))) };
  },

  call_function: async (args, call) => {
    const functionId = requiredArg(args, 'function_id');
    let inputs: JsonValue;
    try {
      inputs = toJson(ValueMapSchema, fromJson(ValueMapSchema, JSON.parse(stringArg(args, 'inputs_json')) as JsonValue));
    } catch {
      throw new Error('invalid inputs_json; pass an mq.wire_types.ValueMap as protobuf JSON');
    }
    // A brick that raises still answers OK, with its error and logs
    const response = await call('mq.faasd.FunctionService/Compute', { functionId, inputs, withStdouterr: true });
    return { output: compact(FunctionResponseSchema, message(FunctionResponseSchema, response)) };
  },

  // The probe brick, run on the url in the runtime the model names: its one output is the
  // JSON the operation returns, and its error the reason it refused the URL
  probe_url: async (args, call) => {
    const url = requiredArg(args, 'url');
    const runtimeEnvId = runtimeArg(args);
    const inputs = { items: [{ name: 'url', value: { scalar: { string: url } } }] };
    const response = message(
      FunctionResponseSchema,
      await call('mq.faasd.FunctionService/ComputeCode', { runtimeEnvId, code: probeUrlCode, inputs, withStdouterr: false }),
    );
    if (response.union.case === 'error') {
      throw new Error(response.union.value.message);
    }
    const outputs = response.union.case === 'outputs' ? response.union.value : undefined;
    const value = outputs?.items[0]?.value?.union;
    const scalar = value?.case === 'scalar' ? value.value.union : undefined;
    if (scalar?.case !== 'string') {
      throw new Error("the probe didn't answer");
    }
    return { output: scalar.value };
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

  // The built-in widgets and the packages the user installed
  widget_catalog: async (args, _, __, installed) => {
    const { subtypes } = args;
    if (subtypes !== null && (!Array.isArray(subtypes) || subtypes.some((s) => typeof s !== 'string'))) {
      throw new Error('subtypes must be a list of widget subtypes, or null');
    }
    return { output: JSON.stringify(describeWidgets(subtypes as string[] | null, await installed())) };
  },
};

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

// The bucket a refusal says no source has, such as a removed source's or a mistyped one
function unknownSource(err: unknown): string | undefined {
  if (!(err instanceof RpcError) || err.code !== Code.NOT_FOUND) {
    return undefined;
  }
  for (const detail of err.details) {
    if (isRecord(detail) && detail.domain === SOURCES_ERROR_DOMAIN && detail.reason === UNKNOWN_SOURCE && isRecord(detail.metadata)) {
      const { source } = detail.metadata;
      return typeof source === 'string' ? source : undefined;
    }
  }
  return undefined;
}

// What a tool says of a dagboard ref whose bucket no source has, so the model can fix the ref
function noSourceText(err: unknown): string | undefined {
  const source = unknownSource(err);
  return source === undefined
    ? undefined
    : `no source is called ${source}, so no dagboard is there: list_dagboards names every dagboard there is`;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function stringArg(args: Args, name: string): string {
  const value = args[name] ?? '';
  if (typeof value !== 'string') {
    throw new Error(`${name} must be a string`);
  }
  return value;
}

function requiredArg(args: Args, name: string): string {
  const value = stringArg(args, name);
  if (value.trim() === '') {
    throw new Error(`${name} is required`);
  }
  return value;
}

/** The runtime environment that `runtime`, `<org>.<bucket>/<name>`, names. */
function runtimeArg(args: Args): { org: string; bucket: string; name: string } {
  const [orgAndBucket, name] = splitOnce(stringArg(args, 'runtime'), '/');
  const [org, bucket] = splitOnce(orgAndBucket, '.');
  if (name === undefined || bucket === undefined) {
    throw new Error("invalid runtime format; expected '<org.bucket>/<env>'");
  }
  return { org, bucket, name };
}

/** A dagboard's resource ID, mq.dagboard.Dagboard/<org>/<bucket>/<object-id>, as corelib's objects.StringToResourceID reads it. */
export function resourceId(id: string): { org: string; bucket: string; objectId: string } {
  // A published source's bucket is its namespace, a repo's URI, such as `github.com/acme/rates`
  const [type, org, ...rest] = id.split('/');
  const objectId = rest.pop();
  const bucket = rest.join('/');
  if (type !== DAGBOARD || !org || !objectId || rest.length === 0 || rest.some((part) => part === '')) {
    throw new Error('invalid dagboard resource ID');
  }
  return { org, bucket, objectId };
}

function dagboardArg(args: Args): Dagboard {
  try {
    return fromJson(DagboardSchema, JSON.parse(stringArg(args, 'dagboard_json')) as JsonValue, { ignoreUnknownFields: true });
  } catch {
    throw new Error('invalid dagboard JSON');
  }
}

function dagOf(dagboard: Dagboard): DAG {
  if (dagboard.dag === undefined) {
    throw new Error('dagboard does not contain a dag');
  }
  return dagboard.dag;
}

// The panels' widget entries, which the app reads before it shows the dagboard: each names its
// widget, whose id is a widget node's, once, and a widget of its kind, spelled as `widgets`, the
// catalogue, spells it. A field the model misnames is dropped as it's read, so an entry it wrote
// flat, without its widget, is empty here, and the app couldn't open it. A node in two entries shows
// twice, or, as both an input and a visualization, in one place only; a subtype of the other kind,
// or spelled otherwise, shows as a widget the app doesn't have, as one the catalogue doesn't know
// does, which a dagboard made elsewhere can hold. And the app adds the widgets the user adds to a tab.
function checkPanels(dagboard: Dagboard, widgets: readonly Widget[]): void {
  const nodes = dagboard.dag?.nodes ?? {};
  const problems: string[] = [];
  const placed = new Map<number, string>();
  const check = (widget: PanelWidget | undefined, where: string, kind: Widget['kind']) => {
    if (widget === undefined) {
      problems.push(`${where} has no widget`);
      return;
    }
    if (nodes[widget.id]?.union.case !== 'widget') {
      problems.push(`${where}'s widget ${widget.id} is no widget node of the dag`);
      return;
    }
    const first = placed.get(widget.id);
    if (first !== undefined) {
      problems.push(`${where}'s widget ${widget.id} is ${first}'s too: a widget node shows in one entry, so give it its own node`);
    }
    placed.set(widget.id, first ?? where);
    const subtype = widget.widgetSubtype;
    if (subtype === '') {
      problems.push(`${where}'s widget ${widget.id} has no widgetSubtype`);
    } else if (!widgets.some((w) => w.kind === kind && w.subType === subtype)) {
      const spelled = widgets.find((w) => w.kind === kind && looseName(w.subType) === looseName(subtype));
      if (spelled !== undefined) {
        problems.push(`${where}'s widgetSubtype ${JSON.stringify(subtype)} is spelled ${JSON.stringify(spelled.subType)}`);
      } else if (widgets.some((w) => w.subType === subtype)) {
        problems.push(`${where}'s widgetSubtype ${JSON.stringify(subtype)} isn't ${kind === 'input' ? 'an input' : 'a visualization'} widget, so it goes in ${kind === 'input' ? 'visualizationWidgets' : 'an input panel'}`);
      }
    }
  };
  const panel = (inputPanel: InputPanel | undefined, where: string) =>
    inputPanel?.inputWidgets.forEach(({ widget }, i) => check(widget, `${where}.inputWidgets[${i}]`, 'input'));
  const outputPanel = (output: OutputPanel, where: string) => {
    panel(output.inputPanel, `${where}.inputPanel`);
    output.visualizationWidgets.forEach(({ widget, inputPanel }, i) => {
      check(widget, `${where}.visualizationWidgets[${i}]`, 'visualization');
      panel(inputPanel, `${where}.visualizationWidgets[${i}].inputPanel`);
    });
  };
  panel(dagboard.inputPanel, 'inputPanel');
  dagboard.tabs.forEach((tab, t) => {
    panel(tab.inputPanel, `tabs[${t}].inputPanel`);
    tab.outputPanels.forEach((output, o) => outputPanel(output, `tabs[${t}].outputPanels[${o}]`));
  });
  dagboard.modals.forEach((output, m) => outputPanel(output, `modals[${m}]`));
  if (dagboard.tabs.length === 0) {
    problems.push('the dagboard has no tab: give it at least one, with an output panel, where the app adds the widgets the user adds');
  }
  if (problems.length > 0) {
    throw new Error(
      `the dagboard's panels don't name their widgets: ${problems.join('; ')}. ` +
        'Write each entry as {"widget": {"id": <its widget node\'s id>, "widgetSubtype": ..., "label": ..., "jsonSettings": ...}}, ' +
        'and a visualization widget\'s layoutByLayoutmode beside its widget',
    );
  }
}

// A widget's name without case or spaces, which tells a misspelt subtype
const looseName = (name: string): string => name.replace(/\s+/g, '').toLowerCase();

const validate = (dag: DAG, call: Call): Promise<unknown> => call('mq.dag.DagService/Validate', toJson(DAGSchema, dag));

// An answer in the gateway's JSON, read as the message it is
const message = <Desc extends DescMessage>(schema: Desc, json: unknown): MessageShape<Desc> =>
  fromJson(schema, (json ?? {}) as JsonValue, { ignoreUnknownFields: true });

// What the model gets: protojson without unpopulated fields, as ai-assistant writes it
const compact = <Desc extends DescMessage>(schema: Desc, value: MessageShape<Desc>): string => JSON.stringify(toJson(schema, value));

// The text before and after the first `separator`, as Go's strings.SplitN(s, separator, 2)
function splitOnce(text: string, separator: string): [string, string | undefined] {
  const at = text.indexOf(separator);
  return at < 0 ? [text, undefined] : [text.slice(0, at), text.slice(at + separator.length)];
}

