// The analyser's methods, which a Python worker serves: the analysis and the steps of code, a
// project's overview, a workbook's analysis, cells and tables, and one module's bricks and
// dagboard, split and joined, with the shapes they take and answer.

/**
 * CodeFile → its analysis, as compact JSON text valid against contracts/ai/code-analysis.json
 * (bridge-core's `bridge_core.analysis.analyze`). Like ReadCode, it loads no package and
 * neither imports nor runs any of the file, and fails a file the analyser refuses with
 * INVALID_ARGUMENT, whose message says why for the user.
 */
export const ANALYZE_CODE = 'singleuser.RuntimeWorker/AnalyzeCode';
/** CodeFile → the source of its steps, as JSON text: CodeSteps (bridge-core's `bridge_core.analysis.read_code`). */
export const READ_CODE = 'singleuser.RuntimeWorker/ReadCode';
/**
 * CodeFile, a project's zip → its overview, as compact JSON text valid against
 * contracts/ai/project-analysis.json (bridge-core's `bridge_core.analysis.analyze_project`): its
 * files, the project's modules each imports, the packages, and what it leaves out. Like the two
 * above, it loads no package and neither imports nor runs any of the files, and fails a zip it
 * can't read, or one over its caps, with INVALID_ARGUMENT, whose message says why for the user.
 */
export const ANALYZE_PROJECT = 'singleuser.RuntimeWorker/AnalyzeProject';
/**
 * CodeFile, an Excel workbook (.xlsx or .xlsm) → its analysis, as compact JSON text valid against
 * contracts/ai/sheet-analysis.json (bridge-core's `bridge_core.analysis.analyze_sheet`): its data
 * tables, inputs, formula groups, charts and the values Excel saved, with a table's rows and a
 * group's values past the first ten left out. It evaluates nothing, and fails a file it can't read,
 * such as an .xls or a password-protected workbook, with INVALID_ARGUMENT, whose message says why
 * for the user, as ReadSheet and SheetTables do.
 */
export const ANALYZE_SHEET = 'singleuser.RuntimeWorker/AnalyzeSheet';
/** CodeFile, with the ranges to read → their cells, as JSON text: SheetCells (`bridge_core.analysis.read_sheet`). */
export const READ_SHEET = 'singleuser.RuntimeWorker/ReadSheet';
/** CodeFile → each table's data file, as JSON text: SheetTable[] (`bridge_core.analysis.sheet_tables`). */
export const SHEET_TABLES = 'singleuser.RuntimeWorker/SheetTables';

/**
 * CodeFile, a Python module → its bricks and its dagboard's plan, as compact JSON text: ModuleSplit
 * (bridge-core's `bridge_core.analysis.split_module`). Like AnalyzeCode, it neither imports nor runs
 * any of the module, and fails a module with a line that can't become a node with INVALID_ARGUMENT,
 * whose message names each such line for the model.
 */
export const SPLIT_MODULE = 'singleuser.RuntimeWorker/SplitModule';
/**
 * CodeFile, a plan's JSON, ModuleJoin → the Python module of its bricks and nodes, as compact JSON text: {module}
 * (`bridge_core.analysis.join_module`). It fails bricks that one module can't hold together, such
 * as two that define a name differently, with INVALID_ARGUMENT.
 */
export const JOIN_MODULE = 'singleuser.RuntimeWorker/JoinModule';

/** The analyser's methods, which a Python worker serves once it has started. */
export const CODE_METHODS = [ANALYZE_CODE, READ_CODE, ANALYZE_PROJECT, ANALYZE_SHEET, READ_SHEET, SHEET_TABLES, SPLIT_MODULE, JOIN_MODULE] as const;

/** A file to read, such as a notebook, a Python module, a CSV or an Excel workbook, with no proto. */
export interface CodeFile {
  /**
   * The file's name, whose extension says how it's read: `.ipynb`, `.py`, or any other text,
   * `.zip` for AnalyzeProject, and `.xlsx` or `.xlsm` for the sheet methods; or a zip's, with
   * `member`, the file of it to read.
   */
  name: string;
  /** Its bytes, at most 20 MB. */
  data: Uint8Array;
  /** For ReadCode, the steps to read, by the ids its analysis gives them. Default: every step. */
  steps?: readonly string[];
  /**
   * For AnalyzeCode, ReadCode and the sheet methods on a project's zip, the path of the file in it
   * to read, such as `sales/report.ipynb` or `sales/model.xlsx`, which the answer names
   * `<zip>/<path>`. Default: the file itself.
   */
  member?: string;
  /**
   * For ReadSheet, the ranges to read: an area such as `Orders!A1:D20`, which names its sheet
   * when the workbook has several, a sheet's name, a table's or a defined name. Default: every sheet.
   */
  ranges?: readonly string[];
}

/**
 * ReadCode's answer. It reads what AnalyzeCode refuses too, apart from a file over 20 MB or that
 * isn't text: a notebook in another nbformat or for another kernel by its cells, and any other
 * text whole, as the step `file`.
 */
export interface CodeSteps {
  /** The file's name. */
  file: string;
  /** The steps asked for, in the file's order, until their source reaches 100 KiB. */
  steps: CodeStep[];
  /** The steps left out after those, by their ids, to ask for again. */
  omitted: string[];
}

/** A step's source, without its outputs. */
export interface CodeStep {
  id: string;
  kind: 'code' | 'markdown' | 'raw';
  /** Its first and last line, from 1: in the cell's source for a notebook, and in the file otherwise. */
  lines: { start: number; end: number };
  source: string;
  /** Whether it was cut at a line end, at 100 KiB: `lines` then says what `source` holds. */
  truncated: boolean;
}

/**
 * ReadSheet's answer: the cells of the ranges asked for, in their order and each range's by row,
 * until there are 2000. A table's rows past its first ten, and a formula group's cells past its
 * first ten, are left out, as the analysis leaves them out: the dagboard reads them from the
 * table's data file, and the check compares the rest.
 */
export interface SheetCells {
  /** The file's name. */
  file: string;
  cells: SheetCell[];
  /** How many cells were left out as a table's or a group's. */
  withheld: number;
  /** Whether the cells stop at 2000, before the ranges end. */
  truncated: boolean;
}

/** A cell, with the value Excel saved for it. */
export interface SheetCell {
  /** Its sheet and name, such as `Orders!B2` or `'My Sheet'!B2`. */
  cell: string;
  /** `text`, `number`, `boolean`, `date`, `datetime`, `time` or `error`, or null for a formula with no value saved. */
  type: string | null;
  /** Its value: a date or a time in ISO 8601, and an error as Excel writes it, such as `#N/A`. */
  value: string | number | boolean | null;
  /** Its formula, with its `=`, or null for a constant. */
  formula: string | null;
}

/** A table's data file, as the analysis names it: CSV with a header row, in UTF-8. */
export interface SheetTable {
  /** Its path in the workspace's data files, such as `sales/Orders.csv`. */
  path: string;
  text: string;
}

/** A value in a module's plan: a node's output, its only one for null, or a literal. */
export type PlanValue = { node: number; output: string | null } | { literal: unknown };

/** A call of a module's plan: a brick's, with its arguments by parameter, or a widget's, as the module names it. */
export type PlanCall =
  | { brick: string; args: Record<string, PlanValue> }
  | { widget: string; args: PlanValue[]; kwargs: Record<string, PlanValue> };

/** A node of a module's plan: its call, at its line, with the name the module assigns it to, if any. */
export type PlanNode = { id: number; line: number; var?: string } & PlanCall;

/** A brick of a module, as SplitModule gives it. */
export interface PlanBrick {
  name: string;
  /** The line its function starts at, in the module. */
  line: number;
  /** Its code, as create_function takes it. */
  code: string;
  /** Its parameters, in order, each with its annotation's source, and its default where it's a literal. */
  parameters: { name: string; annotation: string | null; default?: unknown }[];
  /** The keys of the TypedDict it returns, where the module defines it; null otherwise. */
  outputs: string[] | null;
}

/** SplitModule's answer: a module's bricks, in its order, and its dagboard's nodes, each after those it reads, and tabs. */
export interface ModuleSplit {
  bricks: PlanBrick[];
  nodes: PlanNode[];
  tabs: { name: string; line: number; items: number[] }[];
}

/** JoinModule's plan: the bricks' code, the nodes, each after those it reads, with a name for those to assign, and the tabs. */
export interface ModuleJoin {
  bricks: { name: string; code: string }[];
  nodes: ({ id: number; var?: string } & PlanCall)[];
  tabs: { name: string; items: number[] }[];
}
