// The single-user Operations method: `singleuser.Operations/Run` runs one AI operation
// (contracts/ai) on the workspace, as the MCP app (mcp-app.ts, which re-exports it) does for a tool
// call that reached it. The app's backend-worker calls it, and the monoserver serves it, over the
// postMessage RPC (rpc.ts). It's apart from mcp-app.ts, which loads every AI operation and its
// instructions, so the app's page can call it without them in its first visit, which keeps that visit's download small.
import type { ConvertCodeReport, ImportFile } from './code-import.ts';

const SERVICE = 'singleuser.Operations';

/** RunOperationRequest → RunOperationResult. */
export const RUN_OPERATION = `${SERVICE}/Run`;

export interface RunOperationRequest {
  /** The operation, as contracts/ai names it, such as `compute_dag`. */
  name: string;
  /** The model's arguments, valid against the operation's inputSchema. */
  arguments: Record<string, unknown>;
  /** The import's files: for start_import, those it starts with, and for an operation of IMPORT_FILE_OPERATIONS, those the app keeps since; absent for the others. */
  files?: ImportFile[];
  /** For an operation of WITHHOLDING_OPERATIONS, whether the import the app keeps is a workbook's or a CSV file's, whose rows its results withhold from the model. */
  withhold?: boolean;
  /** For build_dagboard, with the import's files: what its earlier build_dagboard calls made, as the last one answered it. */
  built?: ImportBuilt;
  /**
   * The variants of OPT_IN_VARIANTS (mcp-app.ts) that the endpoint whose call this is turned on, as
   * its answer marks them. The monoserver runs an operation or a field that one of them adds only
   * with it, and otherwise answers as it does with none turned on.
   */
  variants?: string[];
}

/**
 * What the build_dagboard calls of one import made, which the app keeps with the import's files
 * and a later build_dagboard of the import may replace: no brick or dagboard the user had before.
 */
export interface ImportBuilt {
  /** The function ids of the bricks they created, such as `_private/double`. */
  bricks: string[];
  /** The dagboards they saved: by the name the model asked for, the name it was saved under, as the model reads it. */
  dagboards: Record<string, string>;
}

/** What an operation made, which the app opens: create_function's brick, or save_dagboard's dagboard. */
export interface MadeByOperation {
  type: 'create_function' | 'save_dagboard';
  /** The brick's function id, or the dagboard's resource id. */
  id: string;
}

export interface RunOperationResult {
  /** The operation's output as JSON text, or why it failed, for the model to correct itself. */
  output: string;
  /** Whether it failed. */
  isError: boolean;
  made?: MadeByOperation;
  /** import_bundle's report, once the dagboard it names passed its checks, which the app shows, or build_dagboard's in an import, once it saved. */
  report?: ConvertCodeReport;
  /** build_dagboard's, with the import's files: what the import's builds made, this one's too, which the app keeps for the next. */
  built?: ImportBuilt;
}
