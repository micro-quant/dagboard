// The operations every chat gets, the ones only an MCP endpoint offers, and their names: what an
// engine offers the model as tools, read from ai/operations/ in the order ai/index.json lists them.
// The names of each feature's operations are here too, so an engine can type a feature's tools
// without loading its files (features.ts).
import codeAnalysis from '../../ai/code-analysis.json' with { type: 'json' };
import index from '../../ai/index.json' with { type: 'json' };
import buildDagboard from '../../ai/operations/build_dagboard.json' with { type: 'json' };
import callFunction from '../../ai/operations/call_function.json' with { type: 'json' };
import computeDag from '../../ai/operations/compute_dag.json' with { type: 'json' };
import createFunction from '../../ai/operations/create_function.json' with { type: 'json' };
import createFunctions from '../../ai/operations/create_functions.json' with { type: 'json' };
import getDagboard from '../../ai/operations/get_dagboard.json' with { type: 'json' };
import getFunction from '../../ai/operations/get_function.json' with { type: 'json' };
import listDagboards from '../../ai/operations/list_dagboards.json' with { type: 'json' };
import listFunctions from '../../ai/operations/list_functions.json' with { type: 'json' };
import listRuntimeEnvironments from '../../ai/operations/list_runtime_environments.json' with { type: 'json' };
import probeUrl from '../../ai/operations/probe_url.json' with { type: 'json' };
import readInstructions from '../../ai/operations/read_instructions.json' with { type: 'json' };
import saveDagboard from '../../ai/operations/save_dagboard.json' with { type: 'json' };
import searchFunctions from '../../ai/operations/search_functions.json' with { type: 'json' };
import validateDagboard from '../../ai/operations/validate_dagboard.json' with { type: 'json' };
import validateFunctionSyntax from '../../ai/operations/validate_function_syntax.json' with { type: 'json' };
import widgetCatalogOperation from '../../ai/operations/widget_catalog.json' with { type: 'json' };
import probe from '../../ai/probe-url.json' with { type: 'json' };
import projectAnalysis from '../../ai/project-analysis.json' with { type: 'json' };
import sheetAnalysis from '../../ai/sheet-analysis.json' with { type: 'json' };
import { inOrder } from './in-order.ts';

/** A JSON Schema object. */
export type JsonSchema = { [keyword: string]: unknown };

/** The operations' names, in the order of ai/index.json. */
export const operationNames = [
  'list_runtime_environments',
  'create_function',
  'list_functions',
  'validate_function_syntax',
  'list_dagboards',
  'get_dagboard',
  'validate_dagboard',
  'save_dagboard',
  'get_function',
  'call_function',
  'probe_url',
  'compute_dag',
  'widget_catalog',
] as const;

export type OperationName = (typeof operationNames)[number];

/**
 * The chat's operations that only an MCP endpoint offers, in the order of ai/index.json:
 * read_instructions, which it answers itself, and search_functions, create_functions and build_dagboard, which its app runs.
 */
export const mcpOperationNames = ['read_instructions', 'search_functions', 'create_functions', 'build_dagboard'] as const;

export type McpOperationName = (typeof mcpOperationNames)[number];

/** The import_code feature's operations' names, in the order of ai/index.json. */
export const importCodeOperationNames = ['analyze_code', 'read_code', 'analyze_project', 'analyze_sheet', 'read_sheet', 'import_bundle'] as const;

export type ImportCodeOperationName = (typeof importCodeOperationNames)[number];

/** The import_code feature's operations that an MCP app offers, in the order of ai/index.json. */
export const importCodeMcpOperationNames = ['start_import', 'analyze_code', 'read_code', 'analyze_project', 'analyze_sheet', 'read_sheet', 'import_bundle'] as const;

export type ImportCodeMcpOperationName = (typeof importCodeMcpOperationNames)[number];

/** The review_code feature's operations' names, in the order of ai/index.json. */
export const reviewCodeOperationNames = ['submit_review'] as const;

export type ReviewCodeOperationName = (typeof reviewCodeOperationNames)[number];

/** The create_widgets feature's operations' names, in the order of ai/index.json. */
export const createWidgetsOperationNames = ['create_widget', 'get_widget', 'validate_widget'] as const;

export type CreateWidgetsOperationName = (typeof createWidgetsOperationNames)[number];

/** One operation: what an engine offers the model as a tool, and what it runs for it. */
export interface Operation<Name extends string = OperationName> {
  name: Name;
  /** A short human-readable name, such as MCP's tool title. */
  title: string;
  /** For the model: what the operation does and when to use it. */
  description: string;
  /** True when it changes the user's work, so engines can ask the user to confirm it first. */
  writes: boolean;
  /** The gateway methods it calls, in order, as "<package>.<Service>/<Method>". */
  gatewayMethods: string[];
  /** For engine authors, not the model: how the arguments map to the gateway calls. */
  implementation: string;
  /** The arguments: an object schema that OpenAI's strict mode, Anthropic and MCP all accept. */
  inputSchema: JsonSchema;
  /** The result, an object. */
  outputSchema: JsonSchema;
}

// The schemas an operation's file names by `$ref`, read in its place so the two never drift
const schemaFiles: Record<string, JsonSchema> = {
  '../code-analysis.json': codeAnalysis, '../project-analysis.json': projectAnalysis, '../sheet-analysis.json': sheetAnalysis,
};

/** The operation with the schema its output names by `$ref` in place of the reference. */
export function withSchemas<T extends Operation<string>>(operation: T): T {
  const ref = operation.outputSchema.$ref;
  if (ref === undefined) return operation;
  const schema = schemaFiles[String(ref)];
  if (!schema) throw new Error(`ai/operations/${operation.name}.json refers to ${String(ref)}, which isn't loaded`);
  return { ...operation, outputSchema: schema };
}

/** Every operation, in order. */
export const operations: readonly Operation[] = inOrder<Operation>(
  index.operations,
  [
    listRuntimeEnvironments,
    createFunction,
    listFunctions,
    validateFunctionSyntax,
    listDagboards,
    getDagboard,
    validateDagboard,
    saveDagboard,
    getFunction,
    callFunction,
    probeUrl,
    computeDag,
    widgetCatalogOperation,
  ],
  'name',
);

/**
 * probe_url's probe: the brick that both engines run with ComputeCode on the url input, in
 * the runtime the model names, whose one output is the JSON that probe_url returns.
 */
export const probeUrlCode: string = `${probe.code.join('\n')}\n`;

/**
 * The chat's operations that only an MCP endpoint offers: read_instructions, which it answers
 * itself from the build, since a client's model reads no prompt or resource by itself,
 * search_functions, which finds bricks by a word of their name or docstring, so that a client's
 * model needn't read every brick's metadata, create_functions, which creates several bricks in
 * one call, each as create_function does, so that a client's model needn't call a tool per brick,
 * and build_dagboard, which creates the bricks, then computes and saves the dagboard, as
 * create_function, compute_dag and save_dagboard do, in one call. An engine that doesn't run one
 * leaves it out.
 */
export const mcpOperations: readonly Operation<McpOperationName>[] = inOrder<Operation<McpOperationName>>(
  index.mcp.operations, [readInstructions, searchFunctions, createFunctions, buildDagboard], 'name',
);

/** The operation with this name, or undefined. */
export function getOperation(name: string): Operation | undefined {
  return operations.find((op) => op.name === name);
}
