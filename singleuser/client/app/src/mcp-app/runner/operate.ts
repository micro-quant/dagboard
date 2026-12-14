// How a call runs once the user confirmed it, or picked start_import's files: on the user's
// account, as start_import with its files, with the import's kept files, or else plainly, stopped
// once `signal` aborts. The monoserver summarises bricks' results for the model whatever runs them.
// build_dagboard and build_from_module take the kept import's files, if any, with what their
// builds made, and keep what they answer they made. A save from the hosted endpoint goes to the
// user's account too, theirs as save_dagboard's. A failure is the call's error.
import type { OperationRunner } from '@microquant/backend-worker';
import { ACCOUNT_TOOLS, accountOperation } from '@microquant/contracts/mcp-account';
import { BUILD_DAGBOARD, BUILD_FROM_MODULE, IMPORT_FILE_OPERATIONS, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { messageOf } from '../../errors.ts';
import { applyToAccount, loadOpened, saveToAccount, type AccountSide } from '../account.ts';
import type { ToolCall } from '../calls.ts';
import { startImport, type KeptFiles } from '../import-files.ts';
import type { Starting } from './types.ts';

/** What a call runs on. */
export interface OperateWith {
  operations: OperationRunner;
  kept: KeptFiles;
  side: AccountSide | undefined;
}

/** Runs `call`, with start_import's files when it has them, and answers what came of it. */
export async function operate(call: ToolCall, starting: Starting | undefined, signal: AbortSignal | undefined, { operations, kept, side }: OperateWith): Promise<RunOperationResult> {
  const { name } = call.operation;
  const stoppedBy = signal === undefined ? {} : { signal };
  // The prototype variants the endpoint turned on, which the monoserver runs the operations and arguments of
  const turnedOn = call.variants === undefined ? {} : { variants: call.variants };
  let result: RunOperationResult;
  try {
    if (call.account !== undefined && accountOperation(name) !== undefined) {
      result = side === undefined
        ? { output: `${name} failed: this app can't reach the user's dagboard.ai account`, isError: true }
        : name === ACCOUNT_TOOLS.open
          ? await loadOpened(call.account.opened!, side)
          : await applyToAccount(name, call.arguments, side);
    } else if (starting !== undefined) {
      result = 'problem' in starting
        ? { output: `${name} failed: ${starting.problem}`, isError: true }
        : await startImport(starting.files, { text: starting.text }, operations, kept);
    } else if (name === BUILD_DAGBOARD || name === BUILD_FROM_MODULE) {
      const files = await kept.get();
      const built = files === undefined ? undefined : await kept.built();
      result = await operations.run(name, call.arguments, { ...(files !== undefined && { files }), ...(built !== undefined && { built }), ...stoppedBy, ...turnedOn });
      if (result.built !== undefined) {
        await kept.keepBuilt(result.built);
      }
    } else if (IMPORT_FILE_OPERATIONS.includes(name)) {
      const files = await kept.get();
      result = await operations.run(name, call.arguments, { ...(files !== undefined && { files }), ...stoppedBy });
    } else if (signal !== undefined || call.variants !== undefined) {
      result = await operations.run(name, call.arguments, { ...stoppedBy, ...turnedOn });
    } else {
      result = await operations.run(name, call.arguments);
    }
    // A save from the hosted endpoint goes to the user's account too
    const saved = name === 'save_dagboard' ? (result.isError ? undefined : call.arguments) : name === BUILD_DAGBOARD || name === BUILD_FROM_MODULE ? builtDagboard(result) : undefined;
    if (call.account !== undefined && saved !== undefined) {
      result = side === undefined
        ? { ...result, output: `${result.output}\nIt's saved in this conversation's app, but this app can't reach the user's dagboard.ai account.`, isError: true }
        : await saveToAccount(saved, result, side);
    }
  } catch (error) {
    result = { output: `${name} failed: ${messageOf(error)}`, isError: true };
  }
  return result;
}

// The dagboard build_dagboard saved, as save_dagboard's arguments name it, or undefined when it saved none
function builtDagboard({ output }: RunOperationResult): Record<string, unknown> | undefined {
  try {
    const { saved, resource_id: resourceId } = JSON.parse(output) as { saved?: unknown; resource_id?: unknown };
    return saved === true && typeof resourceId === 'string' ? { resource_id: resourceId } : undefined;
  } catch {
    return undefined;
  }
}
