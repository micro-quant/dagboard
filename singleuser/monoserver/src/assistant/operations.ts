// The AI operations run against the monoserver's own router: each calls its gateway
// methods through the router's unary, with the JSON its implementation note gives
// (common/contracts/ai/operations/), as ai-assistant's handler does. Their calls carry no
// metadata, so the user's key never reaches a service, the executor or the metadata extractor.
// An operation whose call the router fails, such as a brick whose runtime has no host, fails, and
// the model hears why. The create_widgets feature's operations, which the single-user
// assistant adds to its chat, call the router's Widgets methods instead (widget-operations.ts).
//
// Each operation's run is in operations/: functions.ts runs the operations on bricks and
// dagboards.ts those on dagboards and widgets, over what every run shares (run.ts), the model's
// arguments (args.ts), the check of a dagboard's panels (panels.ts) and the router's refusals of
// a source it doesn't have (refusals.ts). Operations, here, picks the run and gives it its calls.
// The answers that hold bricks' results, call_function's and compute_dag's, reach the model
// summarised, each column to its first rows (../code-import/withhold.ts), wherever it reads them.
// search_functions, which only the single-user chat and an MCP app offer, finds bricks among those
// list_functions gives, and answers them in brief (operations/brief.ts).

import {
  createWidgets, getOperation, installedWidgetEntry, operationIn, type CreateWidgetsOperationName, type Operation, type OperationName, type Widget,
} from '@microquant/contracts/ai';
import { shownOutput, storedArgs } from '@microquant/contracts/ai-refs';
import { APP_VARIANTS, SEARCH_FUNCTIONS } from '@microquant/contracts/mcp-app';
import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import { BROWSER_NAMESPACE } from '@microquant/contracts/sources';
import { LIST_WIDGETS, type ListWidgetsResponse } from '@microquant/contracts/widget-packages';
import { withhold } from '../code-import/withhold.ts';
import type { ChatOperation } from './threads.ts';
import { stringArg, type Args } from './operations/args.ts';
import { searchFunctions } from './operations/brief.ts';
import { DAGBOARD_RUNS } from './operations/dagboards.ts';
import { FUNCTION_RUNS, saveFunction } from './operations/functions.ts';
import type { Call, Run } from './operations/run.ts';
import { WIDGET_RUNS } from './widget-operations.ts';

export { resourceId } from './operations/args.ts';
export { ASSISTANT_LANGUAGES } from './operations/functions.ts';

// The operations whose answers hold bricks' results
const RESULTS: ReadonlySet<string> = new Set(['call_function', 'compute_dag']);

/** Where operations send their calls: the router. */
export interface OperationGateway {
  unary(method: string, body: unknown, context: CallContext): Promise<unknown>;
}

/** What an operation gives the model, and what it made, for the answer's operations. */
export interface OperationResult {
  output: string;
  operation?: ChatOperation;
}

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
   * of the create_widgets feature's, or search_functions, which only the single-user chat and an
   * MCP app offer. Throws an Error whose message the model reads to correct itself.
   */
  async run(name: string, args: unknown, org: string, signal: AbortSignal): Promise<OperationResult> {
    if (name === SEARCH_FUNCTIONS) {
      return { output: await this.search(args, org, signal) };
    }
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
    // The app's variants say which gateway methods its runs call
    const caller = this.caller(operationIn(operation!, APP_VARIANTS), signal);
    const result = await RUNS[operation!.name](storedArgs(name, args as Args, refs), caller, org, () => this.installedWidgets(signal));
    const output = shownOutput(name, result.output, refs);
    return { ...result, output: RESULTS.has(name) ? withhold(output) : output };
  }

  /**
   * create_function's run on `args`, saving in place of the brick of its name: for build_dagboard,
   * on a brick its import made (operations/build.ts), and never an operation the model calls itself.
   */
  async replaceFunction(args: Args, signal: AbortSignal): Promise<OperationResult> {
    const refs = { sources: [BROWSER_NAMESPACE, ...(await this.namespaces())] };
    const caller = this.caller(operationIn(getOperation('create_function')!, APP_VARIANTS), signal);
    const result = await saveFunction(storedArgs('create_function', args, refs), caller, { replace: true });
    return { ...result, output: shownOutput('create_function', result.output, refs) };
  }

  /** The dagboard resource ID that `id`, as the model writes it, names, as the store keeps it, or `id` where it names none. */
  async storedDagboardId(id: string): Promise<string> {
    try {
      const { resource_id: stored } = storedArgs('save_dagboard', { resource_id: id }, { sources: [BROWSER_NAMESPACE, ...(await this.namespaces())] });
      return typeof stored === 'string' ? stored : id;
    } catch {
      return id;
    }
  }

  // search_functions: the matches among the bricks list_functions gives, by the names people see
  private async search(args: unknown, org: string, signal: AbortSignal): Promise<string> {
    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      throw new Error('the arguments must be a JSON object');
    }
    const query = stringArg(args as Args, 'query');
    const { output } = await this.run('list_functions', {}, org, signal);
    return searchFunctions(output, query);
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

const RUNS: Record<OperationName, Run> = { ...FUNCTION_RUNS, ...DAGBOARD_RUNS };
