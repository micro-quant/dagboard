// The files of an import, as the import_code feature's operations read them:
// by the name the import gives each, or a file of a project's zip as `<zip>/<path>`,
// which the analyser reads from the zip as it is, a workbook's among them. The app's own conversion reads them here, and so
// do the operations that the app runs in an AI client's frame, where the client's model imports
// the files that start_import handed the app, with the same messages. Here too
// is import_bundle's check of the dagboard and its report, which both make before they hand it on,
// and the data files of a project's zip that its code reads, which both put in the workspace's data
// files where the project's overview names them.

import { unzipSync } from 'fflate';
import { shownOutput, storedArgs } from '@microquant/contracts/ai-refs';
import type { ConvertCodeCheck, ConvertCodeReport, ConvertCodeStep, ImportFile } from '@microquant/contracts/code-import';
import type { CodeFile } from '@microquant/contracts/runtime-worker';
import { resourceId, type Operations } from '../assistant/operations.ts';
import { messageOf } from '../errors.ts';

/** Reads code to import without running it, such as the pool of Pyodide hosts. */
export interface CodeAnalyser {
  /** The file's analysis, as JSON text. Rejects for a file the analyser refuses, saying why. */
  analyzeCode(file: CodeFile, signal: AbortSignal): Promise<string>;
  /** The source of the file's steps, as JSON text. */
  readCode(file: CodeFile, signal: AbortSignal): Promise<string>;
  /** A project's overview, from its zip, as JSON text. Rejects for a zip the analyser refuses, saying why. */
  analyzeProject(file: CodeFile, signal: AbortSignal): Promise<string>;
  /** A workbook's analysis, as JSON text. Rejects for a file the analyser refuses, saying why, as the two below do. */
  analyzeSheet(file: CodeFile, signal: AbortSignal): Promise<string>;
  /** The cells of a workbook's ranges, `file.ranges`, as JSON text. */
  readSheet(file: CodeFile, signal: AbortSignal): Promise<string>;
  /** A workbook's tables, as JSON text: a list of {path, text}, each table's data file. */
  sheetTables(file: CodeFile, signal: AbortSignal): Promise<string>;
  /** One module's bricks and dagboard plan, as JSON text. Rejects for a module that can't become a dagboard, saying why. */
  splitModule?(file: CodeFile, signal: AbortSignal): Promise<string>;
  /** The module of a dagboard's plan, `file.data` the plan's JSON, as JSON text {module}. Rejects for a plan one module can't hold, saying why. */
  joinModule?(file: CodeFile, signal: AbortSignal): Promise<string>;
}

/** A file of an import, as the analyser reads it, with its size or where it is, for the model. */
interface FileOfImport {
  name: string;
  code: CodeFile;
  size: string;
}

export type Args = Record<string, unknown>;

/** An import's files, which its operations read with the analyser. */
export class ImportFiles {
  private readonly files: readonly ImportFile[];
  private readonly analyser?: CodeAnalyser;
  private readonly signal: AbortSignal;

  /** Reads `files` with `analyser`: without it, every read fails, saying why. */
  constructor(files: readonly ImportFile[], analyser: CodeAnalyser | undefined, signal: AbortSignal) {
    this.files = files;
    this.analyser = analyser;
    this.signal = signal;
  }

  /** analyze_code: the file's analysis. */
  analyse(args: Args): Promise<string> {
    return this.reader().analyzeCode(this.file(stringOf(args, 'file')).code, this.signal);
  }

  /** read_code: the source of the steps asked for, or of every step. */
  read(args: Args): Promise<string> {
    const { code } = this.file(stringOf(args, 'file'));
    const { steps } = args;
    if (steps !== null && steps !== undefined && (!Array.isArray(steps) || steps.some((s) => typeof s !== 'string'))) {
      throw new Error('steps must be a list of step ids, or null');
    }
    return this.reader().readCode(steps === null || steps === undefined ? code : { ...code, steps }, this.signal);
  }

  /** analyze_project: a project's overview, from its zip. */
  analyseProject(args: Args): Promise<string> {
    const name = stringOf(args, 'file');
    const { code } = this.file(name);
    if (code.member !== undefined || !isZip(name)) {
      throw new Error(`${name} isn't a project's zip: analyze_code reads it`);
    }
    return this.reader().analyzeProject(code, this.signal);
  }

  /** analyze_sheet's analysis of the workbook named, without its tables. */
  analyseSheet(args: Args): Promise<string> {
    return this.reader().analyzeSheet(this.file(stringOf(args, 'file')).code, this.signal);
  }

  /** read_sheet: the cells of the ranges asked for, or of every sheet. */
  readSheet(args: Args): Promise<string> {
    const file = this.file(stringOf(args, 'file'));
    const { ranges } = args;
    if (ranges !== null && ranges !== undefined && (!Array.isArray(ranges) || ranges.some((r) => typeof r !== 'string'))) {
      throw new Error('ranges must be a list of ranges, or null');
    }
    return this.reader().readSheet({ ...file.code, ...(Array.isArray(ranges) && { ranges }) }, this.signal);
  }

  /**
   * The data files of the project's zip `name` that its overview, analyze_project's answer, names a
   * dataFile: the files its code reads, which the overview bounds as it bounds the project, each at
   * its dataFile in the workspace's data files, unpacked from the file of the zip at its path.
   */
  projectData(name: string, overview: string): { path: string; bytes: Uint8Array }[] {
    const { files } = JSON.parse(overview) as { files: { path: string; dataFile: string | null }[] };
    const named = new Map(files.flatMap(({ path, dataFile }) => (dataFile === null ? [] : [[path, dataFile] as const])));
    if (named.size === 0) {
      return [];
    }
    const { code } = this.file(name);
    // The first file at a path, as the project keeps it. It's picked as the zip is read: unzipSync
    // answers by entry name, so a later entry of the very same name would take the first's place.
    const picked = new Set<string>();
    let unpacked: Record<string, Uint8Array>;
    try {
      unpacked = unzipSync(code.data, {
        filter: (entry) => {
          const path = pathInProject(entry.name);
          if (!named.has(path) || picked.has(path)) {
            return false;
          }
          picked.add(path);
          return true;
        },
      });
    } catch (err) {
      throw new Error(`the data files of ${name} can't be unpacked: ${messageOf(err)}`, { cause: err });
    }
    return Object.entries(unpacked).map(([entry, bytes]) => ({ path: named.get(pathInProject(entry))!, bytes }));
  }

  /**
   * The size in bytes of the file of a zip of the import that `<zip>/<path>` names, unpacked, as
   * the zip's directory gives it: of the first file at that path, as the project keeps it. Undefined
   * for a file of the import itself, or a path the zip lacks or can't be read for.
   */
  bytesInZip(name: string): number | undefined {
    const { code } = this.file(name);
    if (code.member === undefined) {
      return undefined;
    }
    const path = pathInProject(code.member);
    let bytes: number | undefined;
    try {
      // Nothing is unpacked: the filter reads each entry's size, and keeps none
      unzipSync(code.data, {
        filter: (entry) => {
          if (bytes === undefined && pathInProject(entry.name) === path) {
            bytes = entry.originalSize;
          }
          return false;
        },
      });
    } catch {
      return undefined;
    }
    return bytes;
  }

  /** A workbook's tables, each as its data file. */
  async sheetTables(file: FileOfImport): Promise<{ path: string; text: string }[]> {
    return JSON.parse(await this.reader().sheetTables(file.code, this.signal)) as { path: string; text: string }[];
  }

  /**
   * The file of the import with this name, or the file of a zip of the import that `<zip>/<path>`
   * names, which the analyser reads from the zip: as the analyser reads it, with its size or where
   * it is.
   */
  file(name: string): FileOfImport {
    const file = this.files.find((f) => f.name === name);
    if (file !== undefined) {
      return { name, code: { name, data: file.data }, size: sizeOf(file) };
    }
    const zip = this.files.find((f) => isZip(f.name) && name.startsWith(`${f.name}/`) && name.length > f.name.length + 1);
    if (zip !== undefined) {
      return { name, code: { name: zip.name, data: zip.data, member: name.slice(zip.name.length + 1) }, size: `a file of the project ${zip.name}` };
    }
    const zips = this.files.filter((f) => isZip(f.name)).map((f) => ` or a file of ${f.name} as \`${f.name}/<path>\``).join('');
    throw new Error(`there's no file ${name}; the files are ${this.files.map((f) => f.name).join(', ')}${zips}`);
  }

  private reader(): CodeAnalyser {
    if (this.analyser === undefined) {
      throw new Error("the analyser isn't available here, so the files can't be read");
    }
    return this.analyser;
  }
}

/** What import_bundle hands on once its checks pass: the dagboard's resource and object ids, and the report. */
interface CheckedImport {
  resourceId: string;
  objectId: string;
  report: ConvertCodeReport;
}

/**
 * import_bundle's checks: its report, read from its arguments, and the dagboard it names, which
 * must be saved in `org` and validate. Throws an Error whose message the model reads to correct
 * itself.
 */
export async function checkImport(operations: Operations, args: Args, org: string, signal: AbortSignal): Promise<CheckedImport> {
  // The model names the dagboard and the bricks as people see them
  const stored = storedArgs('import_bundle', args);
  const id = stringOf(stored, 'resource_id');
  const { objectId } = resourceId(id);
  const report = reportOf(stored, objectId);
  const { output: dagboard } = await operations.run('get_dagboard', { resource_id: id }, org, signal);
  const { output: badNodes } = await operations.run('validate_dagboard', { dagboard_json: dagboard }, org, signal);
  if (Object.keys((JSON.parse(badNodes) as { items?: object }).items ?? {}).length > 0) {
    throw new Error(`the dagboard doesn't validate: ${badNodes}. Fix it, save it again with save_dagboard, and call import_bundle again`);
  }
  return { resourceId: id, objectId, report };
}

/** import_bundle's output, once the dagboard is handed to the user's review. */
export const inReview = (id: string): string => shownOutput('import_bundle', JSON.stringify({ status: 'in_review', resource_id: id }));

// import_bundle's report, read from its arguments. A map entry that names several steps stands for
// one entry per step, in the order given, so the report the user reviews is the same as when the
// model writes each step's entry
function reportOf(args: Args, dagboard: string): ConvertCodeReport {
  const map = listOf(args, 'map').flatMap((value, i): ConvertCodeStep[] => {
    const where = `map[${i}]`;
    const entry = objectOf(value, where);
    const file = stringOf(entry, 'file', where);
    const steps = stepsOf(entry, where);
    const bricks = stringsOf(entry, 'bricks', where);
    const widgets = stringsOf(entry, 'widgets', where);
    const note = nullableStringOf(entry, 'note', where);
    return steps.map((step) => ({ file, step, bricks: [...bricks], widgets: [...widgets], note }));
  });
  const checks = listOf(args, 'checks').map((entry, i): ConvertCodeCheck => {
    const check = objectOf(entry, `checks[${i}]`);
    const { output, status } = check;
    if (typeof output !== 'number' || !Number.isInteger(output) || output < 0) {
      throw new Error(`checks[${i}].output must be the output's place in its step, from 0`);
    }
    if (status !== 'matched' && status !== 'differed' && status !== 'unchecked') {
      throw new Error(`checks[${i}].status must be matched, differed or unchecked`);
    }
    return {
      step: stringOf(check, 'step', `checks[${i}]`),
      output,
      node: nullableStringOf(check, 'node', `checks[${i}]`),
      status,
      expected: nullableStringOf(check, 'expected', `checks[${i}]`),
      actual: nullableStringOf(check, 'actual', `checks[${i}]`),
      note: nullableStringOf(check, 'note', `checks[${i}]`),
    };
  });
  return { dagboard, summary: stringOf(args, 'summary'), map, checks, missingPackages: stringsOf(args, 'missing_packages') };
}

// The steps a map entry names: one in `step`, or several that became the same bricks and widgets
// with the same note in `steps`, with the other null or left out
function stepsOf(entry: Args, where: string): string[] {
  const step = entry.step ?? null;
  const steps = entry.steps ?? null;
  if (step !== null && steps !== null) {
    throw new Error(`${where} has both step and steps: give one step's id in step, or several steps' ids in steps, and null for the other`);
  }
  if (steps === null) {
    if (step === null) {
      throw new Error(`${where} names no step: give its id in step, or several steps' ids in steps`);
    }
    return [stringOf(entry, 'step', where)];
  }
  const ids = stringsOf(entry, 'steps', where);
  if (ids.length === 0) {
    throw new Error(`${where}.steps is empty: give the ids of the steps it stands for, or one step's id in step with steps null`);
  }
  return ids;
}

/** The arguments, or a value in them, as an object. */
export function objectOf(value: unknown, where = 'the arguments'): Args {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${where} must be a JSON object`);
  }
  return value as Args;
}

const named = (where: string | undefined, name: string): string => (where === undefined ? name : `${where}.${name}`);

/** The string `name` of the arguments. */
export function stringOf(args: Args, name: string, where?: string): string {
  const value = args[name];
  if (typeof value !== 'string') {
    throw new Error(`${named(where, name)} must be a string`);
  }
  return value;
}

function nullableStringOf(args: Args, name: string, where?: string): string | null {
  const value = args[name] ?? null;
  if (value !== null && typeof value !== 'string') {
    throw new Error(`${named(where, name)} must be a string or null`);
  }
  return value;
}

function listOf(args: Args, name: string, where?: string): unknown[] {
  const value = args[name];
  if (!Array.isArray(value)) {
    throw new Error(`${named(where, name)} must be a list`);
  }
  return value;
}

function stringsOf(args: Args, name: string, where?: string): string[] {
  const value = listOf(args, name, where);
  if (value.some((item) => typeof item !== 'string')) {
    throw new Error(`${named(where, name)} must be a list of strings`);
  }
  return value as string[];
}

// A zip entry's path in its project, as project.py reads it: with `/` for `\`, and no empty or `.` parts
const pathInProject = (entry: string): string => entry.replace(/\\/g, '/').split('/').filter((part) => part !== '' && part !== '.').join('/');

/** Whether the file named is a project's zip. */
const isZip = (name: string): boolean => name.toLowerCase().endsWith('.zip');

/** A file's size, for the model. */
export const sizeOf = ({ data }: ImportFile): string => `${data.byteLength.toLocaleString('en-US')} bytes`;
