// The user's dagboard.ai account, as the hosted MCP endpoint keeps it (@microquant/contracts/mcp-account),
// for the calls the frame runs: the frame's workspace is the
// frame's own, so what goes to the account goes through the endpoint's app-only tools, which the
// client passes on (MCP Apps' tools/call from the app), and the endpoint writes it to the account.
// - A dagboard opened from the account comes with the endpoint's answer: the app loads it and the
//   user's own bricks it uses into the frame's workspace, the account's version in place of the
//   frame's, and shows it, ready to compute.
// - A save_dagboard that the user confirmed, and that the frame saved, goes to the account too,
//   with the user's own bricks it uses, from the frame's workspace: the model's dagboard, or the
//   one the frame saved by compute_dag's draft, as the workspace has it.
// - A rename or a delete the user confirmed goes to the account alone.
import type { FunctionCatalog, RuntimeCatalog, RuntimeEnvironmentId } from '@microquant/api-core';
import type { OperationRunner } from '@microquant/backend-worker';
import { ACCOUNT_APP_TOOLS, ACCOUNT_TOOLS, type AccountBrick, type AccountDagboard } from '@microquant/contracts/mcp-account';
import type { RunOperationResult } from '@microquant/contracts/mcp-app';
import { PRIVATE_BUCKET, ROOT_ORG, refOfText } from '@microquant/contracts/names';
import { messageOf } from '../errors.ts';
import { textOf, type CallToolResult } from './bridge.ts';

/** What the frame reaches of the account, and of its own workspace, for the account's calls. */
export interface AccountSide {
  /** Calls one of the endpoint's app-only tools through the client. */
  server(name: string, args: Record<string, unknown>): Promise<CallToolResult>;
  operations: OperationRunner;
  functions: Pick<FunctionCatalog, 'get' | 'saveTemp'>;
  runtimes: Pick<RuntimeCatalog, 'list'>;
}

/** The names of the user's own bricks that a dagboard's JSON names, as people see them. */
export function ownBricks(dagboardJson: string): string[] {
  let dagboard: unknown;
  try {
    dagboard = JSON.parse(dagboardJson);
  } catch {
    return [];
  }
  const nodes = (dagboard as { dag?: { nodes?: Record<string, { function?: { functionId?: unknown } }> } } | null)?.dag?.nodes ?? {};
  const names = new Set<string>();
  for (const node of Object.values(nodes)) {
    const text = node?.function?.functionId;
    if (typeof text !== 'string') continue;
    try {
      const ref = refOfText(text, 'function');
      if (ref.org === ROOT_ORG && ref.bucket === PRIVATE_BUCKET && ref.environment === undefined) names.add(ref.name);
    } catch {
      // Not a brick: the save says so
    }
  }
  return [...names].sort();
}

/** The user's own bricks `dagboardJson` uses, with their code from the frame's workspace: those it has. */
export async function bricksOf(dagboardJson: string, functions: AccountSide['functions']): Promise<AccountBrick[]> {
  const bricks: AccountBrick[] = [];
  for (const name of ownBricks(dagboardJson)) {
    const info = await functions.get(`${PRIVATE_BUCKET}/${name}`).catch(() => null);
    if (typeof info?.code === 'string') bricks.push({ name, code: info.code });
  }
  return bricks;
}

/** The runtime a brick loaded from the account runs in: the one it had in the frame, or else the first Python runtime. */
async function runtimeFor(existing: { metadata?: { runtimeEnvId?: RuntimeEnvironmentId } } | null, runtimes: AccountSide['runtimes']): Promise<RuntimeEnvironmentId> {
  const had = existing?.metadata?.runtimeEnvId;
  if (had !== undefined) return had;
  const python = (await runtimes.list('*', '*', '*')).find((runtime) => runtime.language === 'python' && runtime.id !== undefined);
  if (python?.id === undefined) throw new Error('the app has no Python runtime to run its bricks in');
  return python.id;
}

/** Loads a dagboard opened from the account, and its bricks, into the frame's workspace: what the model gets. */
export async function loadOpened(opened: AccountDagboard, side: AccountSide): Promise<RunOperationResult> {
  try {
    for (const { name, code } of opened.bricks) {
      const id = `${PRIVATE_BUCKET}/${name}`;
      const existing = await side.functions.get(id).catch(() => null);
      if (existing?.code === code) continue;
      await side.functions.saveTemp(id, code, await runtimeFor(existing, side.runtimes));
    }
  } catch (error) {
    return { output: `${ACCOUNT_TOOLS.open} failed: the dagboard's bricks couldn't be loaded: ${messageOf(error)}`, isError: true };
  }
  const saved = await side.operations.run('save_dagboard', { resource_id: opened.resource_id, dagboard_json: opened.dagboard_json });
  if (saved.isError) {
    return { output: `${ACCOUNT_TOOLS.open} failed: the dagboard couldn't be shown: ${saved.output}`, isError: true };
  }
  return { output: opened.dagboard_json, isError: false, ...(saved.made !== undefined && { made: saved.made }) };
}

/** Saves to the account what the frame saved, once the user confirmed it: what the model gets of both. */
export async function saveToAccount(args: Record<string, unknown>, saved: RunOperationResult, side: AccountSide): Promise<RunOperationResult> {
  const resourceId = typeof args.resource_id === 'string' ? args.resource_id : '';
  try {
    const dagboardJson = await savedJson(args, resourceId, side);
    const result = await side.server(ACCOUNT_APP_TOOLS.save, { resource_id: resourceId, dagboard_json: dagboardJson, bricks: await bricksOf(dagboardJson, side.functions) });
    return result.isError
      ? { ...saved, output: `${saved.output}\nIt's saved in this conversation's app, but not to the user's dagboard.ai account: ${textOf(result)}`, isError: true }
      : { ...saved, output: `${saved.output}\n${textOf(result)}` };
  } catch (error) {
    return { ...saved, output: `${saved.output}\nIt's saved in this conversation's app, but not to the user's dagboard.ai account: ${messageOf(error)}`, isError: true };
  }
}

// The dagboard the frame saved, as the model writes it: the model's own dagboard_json, or, for a
// dagboard saved by compute_dag's draft, the one the frame's workspace now has
async function savedJson(args: Record<string, unknown>, resourceId: string, side: AccountSide): Promise<string> {
  if (typeof args.dagboard_json === 'string' && args.dagboard_json.trim() !== '') return args.dagboard_json;
  const saved = await side.operations.run('get_dagboard', { resource_id: resourceId });
  if (saved.isError) throw new Error(saved.output);
  return saved.output;
}

/** Applies a rename or a delete the user confirmed to the account: what the model gets. */
export async function applyToAccount(name: string, args: Record<string, unknown>, side: AccountSide): Promise<RunOperationResult> {
  const tool = name === ACCOUNT_TOOLS.rename ? ACCOUNT_APP_TOOLS.rename : ACCOUNT_APP_TOOLS.delete;
  try {
    const result = await side.server(tool, args);
    return { output: result.isError ? `${name} failed: ${textOf(result)}` : textOf(result), isError: result.isError === true };
  } catch (error) {
    return { output: `${name} failed: ${messageOf(error)}`, isError: true };
  }
}
