// The conversion of a notebook, a Python module or an Excel workbook into a dagboard.
//
// The conversion's shapes are @microquant/contracts/code-import's, written out, since studio,
// which loads api-core, doesn't load that entry. CODE_IMPORT_LIMITS (../code-import.ts) gives its
// limits.

/** A file of a conversion, by its name, with its bytes. */
export interface CodeImportFile {
  name: string;
  data: Uint8Array;
}

/**
 * What to convert: a notebook (.ipynb) or a Python module (.py) with the data files it reads, or an
 * Excel workbook (.xlsx, .xlsm), and what the user asks of it.
 */
export interface CodeImportRequest {
  code: CodeImportFile;
  /** Named unlike the code and each other. */
  data: CodeImportFile[];
  /** It steers every stage of the conversion, and may be empty. */
  prompt: string;
  /** The org value the conversion works in, for a backend that takes one: the scope's `assistant`. */
  org?: string;
}

/**
 * A project in a public GitHub repo to convert, by its URL, with what the user
 * asks of it and the data files it reads, on a backend that reads repos (`CodeImport.convertRepo`).
 */
export interface CodeImportRepoRequest {
  /** The repo's URL, `https://github.com/<owner>/<repo>`, or a folder's at a branch, tag or commit, `…/tree/<ref>/<folder>`. */
  repo: string;
  /** Named unlike the repo's project, `<repo>.zip`, and each other. */
  data: CodeImportFile[];
  prompt: string;
  org?: string;
}

/** The repo a conversion read: its `<host>/<owner>/<name>`, the branch, tag or commit asked for or the default branch's name, the commit, and the folder, if it read one. */
export interface CodeImportSource {
  repo: string;
  ref: string;
  commit: string;
  folder?: string;
}

/** What a conversion takes: CODE_IMPORT_LIMITS, or a backend's own. */
export interface CodeImportLimits {
  /** The name endings of the code. */
  extensions: readonly string[];
  /**
   * The name endings of a data file that the conversion takes alone, as its code, when no file of
   * `extensions` is with it, and with no data files: a CSV file, as a workbook with one table.
   * Absent when it takes none.
   */
  tableExtensions?: readonly string[];
  /** The most data files a conversion takes. */
  maxDataFiles: number;
  /** The largest file, code or data, in bytes. */
  maxFileBytes: number;
  /** The most bytes of all the files together, when there's a limit. */
  maxRequestBytes?: number;
}

/** What a conversion's model calls spent: their tokens, as the vendor counted them, and their cost estimated from list prices, in US dollars. */
export interface CodeImportSpend {
  tokens: { input: number; cacheRead: number; cacheWrite: number; output: number };
  /** Absent where the backend doesn't price the calls, such as a subscriber's AI credits. */
  cost?: number;
}

/** An operation the conversion ran, once it has run. */
export interface CodeImportOperation {
  /** Who ran it: `coordinator`, or the specialist the file was handed to, such as `notebook`. */
  agent: string;
  /** The operation, such as `create_function`, or `ask_specialist` for the hand-off to a specialist. */
  operation: string;
  /** The brick, dagboard, file or specialist it acted on; empty when it acted on nothing named. */
  target: string;
  /** Why it failed, which the model then corrects; absent when it succeeded. */
  error?: string;
  /** What the conversion has spent so far, where the backend counts it. */
  spent?: CodeImportSpend;
}

/** A step of the code, and what it became. */
export interface CodeImportStep {
  file: string;
  /** The step's id: a cell's, a function's, or a workbook's table, input or formula group's. */
  step: string;
  /** The bricks its logic became. */
  bricks: string[];
  /** The widget nodes its inputs and outputs became. */
  widgets: string[];
  /** Why it was left out, or how it changed. */
  note: string | null;
}

/** A notebook's saved output, or a workbook's saved value, compared with the node of the dagboard that stands for it. */
export interface CodeImportCheck {
  step: string;
  /** The output's place among the step's saved outputs, from 0. */
  output: number;
  node: string | null;
  status: 'matched' | 'differed' | 'unchecked';
  expected: string | null;
  actual: string | null;
  /** Why it differed, or why it couldn't be checked. */
  note: string | null;
}

/** What the conversion made, and how it checked it. */
export interface CodeImportReport {
  /** The dagboard's id: in the bundle, or in the user's private folder where the conversion saved it. */
  dagboard: string;
  summary: string;
  map: CodeImportStep[];
  checks: CodeImportCheck[];
  /** The packages the code imports that no runtime has. */
  missingPackages: string[];
}

export interface CodeImportResult {
  /** The model's last answer: why it stopped, when there's no report. */
  answer: string;
  /** The dagboard and the temporary bricks it uses, as `Bundles.export` gives them, with the report on a backend with drafts. */
  bundle?: Uint8Array;
  /** The report; absent when the model gave up. */
  report?: CodeImportReport;
  /** What the conversion saved, with the report on a backend without drafts. */
  saved?: CodeImportSaved;
  /** The repo it read, for convertRepo. */
  source?: CodeImportSource;
  /** Why the conversion stopped before it was done, when it gives the last dagboard it saved anyway, with the bundle and a report that says so. */
  unfinished?: string;
  /** What the conversion spent, where the backend counts it. */
  spent?: CodeImportSpend;
}

/**
 * What a conversion saved in the user's private folder, on a backend without drafts:
 * the report's dagboard and the temporary bricks it uses, which the user keeps, or discards with
 * `CodeImport.discard`. The conversion deleted everything else it saved.
 */
export interface CodeImportSaved {
  /** The dagboard's resource ID, such as `mq.dagboard.Dagboard/_root/_private/Sales`. */
  dagboard: string;
  /** The bricks' ids, such as `_private/weekly_units`. */
  functions: string[];
}

/**
 * The conversion of a notebook, a Python module or an Excel workbook into a dagboard, for the user
 * to review before they keep it. A backend with drafts, such as the single-user edition's with the
 * user's own AI key, returns a bundle that `Bundles.import` saves. A backend without
 * drafts, such as studio's over ai-assistant with the org's engine, saves the
 * conversion in the user's private folder, and has `discard`. Its limits say whether it takes
 * workbooks.
 */
/** What a conversion may cost with the user's own key, in US dollars, before it runs. Both are absent when the backend can't tell, as on a subscriber's managed AI. */
export interface CodeImportEstimate {
  /** A clean run's cost: each file read once, and no brick failing. */
  low?: number;
  /** A run that checks and fixes its work, as real runs do. */
  high?: number;
}

export interface CodeImport {
  /** What a request may hold, when it isn't CODE_IMPORT_LIMITS. */
  limits?: CodeImportLimits;
  /**
   * Converts the code, calling `onOperation` as each of the conversion's operations ends, and
   * resolves with the result. On a backend with drafts, nothing is saved until the bundle is
   * imported with `Bundles.import`. It rejects as a stream fails, with the google.rpc.Status:
   * FAILED_PRECONDITION with `AI_KEY_MISSING` without a key, and INVALID_ARGUMENT for a request
   * outside the limits. Aborting the signal cancels the conversion, and it rejects with the
   * signal's reason.
   */
  convert(request: CodeImportRequest, onOperation: (operation: CodeImportOperation) => void, signal?: AbortSignal): Promise<CodeImportResult>;
  /**
   * On a backend that reads public GitHub repos, as the single-user edition's does: converts
   * the project at the repo's URL as `convert` converts a project's zip, and the result names the
   * repo and the commit it read. It rejects as `convert` does, and with NOT_FOUND for a repo that's
   * private or missing, or a branch, tag, commit or folder it hasn't, INVALID_ARGUMENT for another
   * host's repo or a project over a zip's limits, and RESOURCE_EXHAUSTED once GitHub's requests
   * without an account are used up for the hour.
   */
  convertRepo?(request: CodeImportRepoRequest, onOperation: (operation: CodeImportOperation) => void, signal?: AbortSignal): Promise<CodeImportResult>;
  /**
   * On a backend that runs conversions with the user's own key, as the single-user edition's does:
   * what converting `request` may cost, computed from what the conversion sends, with no AI call.
   * The app asks the user before it converts when `high` is over CODE_IMPORT_CONFIRM_ABOVE.
   */
  estimate?(request: CodeImportRequest, signal?: AbortSignal): Promise<CodeImportEstimate>;
  /** Deletes what a conversion saved, on a backend without drafts. What's already gone is no failure. */
  discard?(saved: CodeImportSaved): Promise<void>;
}
