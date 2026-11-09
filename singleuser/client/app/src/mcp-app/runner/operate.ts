// How a call runs once the user confirmed it, or picked start_import's files: on the user's
// account, as start_import with its files, with the import's kept files, with its rows withheld
// from the model while an import is under way, or else plainly, stopped once `signal` aborts.
// A save from the hosted endpoint goes to the user's account too. A failure is the call's error.
import type { OperationRunner } from '@microquant/backend-worker';
import { ACCOUNT_TOOLS, accountOperation } from '@microquant/contracts/mcp-account';
import { IMPORT_FILE_OPERATIONS, WITHHOLDING_OPERATIONS, type RunOperationResult } from '@microquant/contracts/mcp-app';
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
    } else if (IMPORT_FILE_OPERATIONS.includes(name)) {
      const files = await kept.get();
      result = await operations.run(name, call.arguments, { ...(files !== undefined && { files }), ...stoppedBy });
      if (name === 'import_bundle' && !result.isError) {
        await kept.bundled();
      }
    } else if (WITHHOLDING_OPERATIONS.includes(name) && (await kept.withholding())) {
      result = await operations.run(name, call.arguments, { withhold: true, ...stoppedBy });
    } else if (signal !== undefined) {
      result = await operations.run(name, call.arguments, { signal });
    } else {
      result = await operations.run(name, call.arguments);
    }
    // A save from the hosted endpoint goes to the user's account too
    if (call.account !== undefined && name === 'save_dagboard' && !result.isError) {
      result = side === undefined
        ? { ...result, output: `${result.output}\nIt's saved in this conversation's app, but this app can't reach the user's dagboard.ai account.`, isError: true }
        : await saveToAccount(call.arguments, result, side);
    }
  } catch (error) {
    result = { output: `${name} failed: ${messageOf(error)}`, isError: true };
  }
  return result;
}
