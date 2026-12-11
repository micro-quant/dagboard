// The single-user edition's CodeImport method: converting a notebook or a Python
// module, with the data files it reads, a project's zip, an Excel workbook, a
// CSV file alone or a project in a public GitHub repo, and an optional
// prompt, into a dagboard for the user to review, by the assistant with the user's own key. The app's backend-worker calls it with the key's metadata (@microquant/contracts/assistant),
// and the monoserver serves it over the postMessage RPC (rpc.ts) as a server stream: an event per
// operation the assistant runs, then the result. Nothing is saved in the workspace: the result's
// bundle is what Bundles' Preview and Import take (bundles.ts). It has no gateway method and no
// proto, as Bundles' methods haven't, so its name is in the `singleuser.` package.
//
// Both ends are here because backend-worker and the monoserver may share only the contracts.

import type { AiSpend } from './assistant.ts';
import type { HostedRepo } from './bundles.ts';

const SERVICE = 'singleuser.CodeImport';

/** ConvertCodeRequest → a stream of ConvertCodeEvent, whose last is the result. */
export const CONVERT_CODE = `${SERVICE}/Convert`;
/**
 * ConvertCodeRequest → ConversionEstimate: what converting it may cost with the user's own key,
 * computed from what the conversion sends, with no AI call. It reads the key's metadata for the
 * model, as Convert does.
 */
export const ESTIMATE_CONVERSION = `${SERVICE}/Estimate`;

/**
 * The estimate, above which the app asks the user before it converts, in US dollars: the high end
 * of ConversionEstimate is compared with it.
 */
export const CONFIRM_CONVERSION_ABOVE = 2;

/** What a conversion may cost, in US dollars, at the prices of the model it runs on. Both are absent when there's no estimate, as for a repo, which isn't read before it converts, or a subscriber's managed AI, which counts credits. */
export interface ConversionEstimate {
  /** A clean run's cost: each file read once, its bricks written in a few answers, none failing. */
  low?: number;
  /** A run that checks and fixes its work, as real runs do. */
  high?: number;
}

/** The name endings of the code files a conversion takes: a Jupyter notebook, a Python module, a project's zip and an Excel workbook. */
export const CODE_EXTENSIONS: readonly string[] = ['.ipynb', '.py', '.zip', '.xlsx', '.xlsm'];
/** The name endings of the workbooks among them, whose conversion takes no data files: a workbook holds its data. */
export const WORKBOOK_EXTENSIONS: readonly string[] = ['.xlsx', '.xlsm'];
/**
 * The name endings of a data file that a conversion takes alone, as its code, when no file of
 * CODE_EXTENSIONS is with it: a CSV file, which converts as a workbook with one table, and takes
 * no data files either. Beside code, it's a data file of that code.
 */
export const TABLE_EXTENSIONS: readonly string[] = ['.csv'];
/** The most data files a conversion takes. */
export const MAX_DATA_FILES = 10;
/** The largest file a conversion takes, code or data, in bytes. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** A file of the import, by its name, with its bytes. */
export interface ImportFile {
  name: string;
  data: Uint8Array;
}

/** The code to convert: a file, or a public GitHub repo's URL, which the monoserver reads as a project's zip. */
export interface ConvertCodeRequest {
  /** The notebook, module, project's zip or workbook, whose name ends in one of CODE_EXTENSIONS, or a CSV file of TABLE_EXTENSIONS; absent with `repo`. */
  code?: ImportFile;
  /** The URL of a public GitHub repo, or of a folder of it at a branch, tag or commit (bundles' repoUrlOf); absent with `code`. */
  repo?: string;
  /** The data files it reads, at most MAX_DATA_FILES, with names unlike the code's and each other's; none for a workbook or a CSV file. */
  data?: ImportFile[];
  /** What the user asks of the conversion, which steers every stage. */
  prompt?: string;
}

/** An operation the assistant ran, once it has run. */
export interface ConvertCodeOperation {
  type: 'operation';
  /** Who ran it: `coordinator`, or the id of the specialist a file was handed to, such as `notebook`. */
  agent: string;
  /** The operation's name, such as `create_function`, or `ask_specialist` for a hand-off. */
  operation: string;
  /**
   * What it touched: a brick's or dagboard's id, a file's name, `<zip>/<path>` for a file of a
   * project, or a specialist's id; empty when it touched nothing named.
   */
  target: string;
  /** Why it failed, for the model to correct; absent when it succeeded. */
  error?: string;
  /** What the conversion has spent so far, its model calls' tokens and estimated cost. */
  spent?: AiSpend;
}

/** A step of the code, and what it became. */
export interface ConvertCodeStep {
  file: string;
  /** The step's id, from the analysis or read_code. */
  step: string;
  /** The ids of the bricks its logic became. */
  bricks: string[];
  /** The ids of the widget nodes its inputs and outputs became. */
  widgets: string[];
  /** Why it was left out, or how it changed. */
  note: string | null;
}

/** A notebook's saved output, or a workbook's saved value, compared with the dagboard's node that stands for it. */
export interface ConvertCodeCheck {
  step: string;
  /** The output's place in the step's saved outputs, from 0. */
  output: number;
  node: string | null;
  status: 'matched' | 'differed' | 'unchecked';
  expected: string | null;
  actual: string | null;
  note: string | null;
}

/** The assistant's report, from import_bundle. */
export interface ConvertCodeReport {
  /** The dagboard's id in the bundle. */
  dagboard: string;
  summary: string;
  map: ConvertCodeStep[];
  checks: ConvertCodeCheck[];
  /** The packages the code imports that no runtime has. */
  missingPackages: string[];
}

/** The repo a conversion read: the branch, tag or commit asked for, or the default branch's name, the commit it resolved to, and the folder, when it read one. */
export interface ConvertedRepo {
  repo: HostedRepo;
  ref: string;
  commit: string;
  folder?: string;
}

/** The last event: the assistant's last answer, and the dagboard when it handed one to the user. */
export interface ConvertCodeResult {
  type: 'result';
  /** The text of the assistant's last message: why it stopped, when it gives no bundle. */
  answer: string;
  /** The dagboard with the temporary bricks it uses, as Bundles' Export writes it, after import_bundle; else absent. */
  bundle?: Uint8Array;
  /** The report, with the bundle. */
  report?: ConvertCodeReport;
  /** The repo it read, when the request named one. */
  source?: ConvertedRepo;
  /**
   * Why the conversion stopped before it finished, such as its spend limit, when it hands over the
   * last dagboard it saved anyway, with `bundle` and a report that says so.
   */
  unfinished?: string;
  /** What the conversion spent in all, its model calls' tokens and estimated cost. */
  spent?: AiSpend;
}

export type ConvertCodeEvent = ConvertCodeOperation | ConvertCodeResult;
