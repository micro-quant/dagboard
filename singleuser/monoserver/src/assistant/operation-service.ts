// The Operations method, for the port router: singleuser.Operations/Run
// (@microquant/contracts/mcp-app). It runs one AI operation on the workspace, through the
// router's own methods, as the assistant's tool loop runs them (operations.ts), the create_widgets
// feature's among them, for the app in an AI client's frame, whose model called the
// operation's tool. It takes no key, since the AI
// client runs the conversation. A failed operation answers its reason for the model, as a tool
// result with isError does; an operation that doesn't exist, or a request that isn't one, is
// INVALID_ARGUMENT, as an unknown tool is an error of the call itself in MCP.
//
// It also runs the import's operations on the files the app keeps since start_import, which come
// with each call, as the app's own conversion reads them (../code-import/),
// on the workspace: start_import puts the import's data files in the workspace's, under the code
// file's name, analyze_sheet a workbook's tables, and analyze_project the data files that a
// project's code reads, where bricks read them; the client's model saved the dagboard
// there, so import_bundle checks it and hands its report to the app. call_function's and
// compute_dag's answers reach the model summarised, each column to its first rows, as everywhere
// the model reads them (operations.ts), so the request's withhold, which an older app sends for a
// workbook's or a CSV file's import, changes nothing. list_functions answers every brick in brief,
// as the chat's does, and only each brick's name where the brief list would be too long for the
// AI client to show the model whole (operations/brief.ts).
//
// start_import's answer also gives what an import otherwise reads first: the code file's analysis
// in brief (code-import/analysis-brief.ts), from running analyze_code, analyze_sheet or
// analyze_project as that operation runs, so a workbook's tables and a project's data files go in
// the workspace too, and its instructions give a project only the sections of the specialists for
// the kinds of file it holds; and each as the model gets that operation's own answer, the runtimes,
// the names of the user's dagboards and the catalogue entries of the widgets an import uses most.
// It leaves out an analysis or a lookup that fails, and the widgets first, or the analysis rather
// than a lookup, when the answer would grow too long for a client to show whole, saying in its
// notes what to call instead.
//
// create_function also runs the new brick on its fixtures, as the app's own conversion does, and
// its answer carries the run, summarised as call_function's, or why the brick couldn't run, which
// doesn't fail the create (operations/fixtures.ts).
//
// create_functions, which only an MCP app offers, runs create_function on each of several bricks,
// which the user confirmed once in the app (operations/batch.ts), each with its run on its
// fixtures. Its answer is an error when any brick failed, though the others were created, so the
// model reads which failed.
//
// build_dagboard, which only an MCP app offers, creates the bricks, then computes and saves the
// dagboard, by create_function's, compute_dag's and save_dagboard's runs, which the user confirmed
// once in the app (operations/build.ts). The app sends it the import's files while one is open,
// with what the import's builds made, which only those builds replace, and which its answer gives
// back for the app to keep. Then a build that saved the dagboard also hands the import to the
// user's review, as import_bundle does, with a report of the build, after the same check of the
// saved dagboard; import_bundle still gives the fuller report.
//
// build_from_module, which an MCP endpoint offers only with the one_file_build variant on, splits one
// Python module into build_dagboard's bricks and dagboard with the analyser, without running it, and
// builds them as build_dagboard does, its answer's entries at their lines in the module; and
// get_dagboard with as_module true gives a dagboard as such a module (operations/build-from-module.ts).
// Both run only for a request that the endpoint's mark gives that variant; without it, they answer
// as they do with the variant off.

import type { ImportFile } from '@microquant/contracts/code-import';
import {
  APP_VARIANTS, BUILD_DAGBOARD, BUILD_FROM_MODULE, CREATE_FUNCTIONS, IMPORT_FILE_OPERATIONS, importDataPath, importFilesProblem, importInstructions, importSpecialist, ONE_FILE_BUILD,
  RUN_OPERATION, START_IMPORT, ranInTabAnswer, type ImportBuilt, type MadeByOperation, type RunOperationRequest, type RunOperationResult,
} from '@microquant/contracts/mcp-app';
import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import { analysisBrief, ANALYSIS_OPERATIONS, projectKinds, type AnalysisKind } from '../code-import/analysis-brief.ts';
import { checkImport, ImportFiles, inReview, objectOf, stringOf, type CodeAnalyser } from '../code-import/import-files.ts';
import { messageOf } from '../errors.ts';
import type { DataFile } from '../store/index.ts';
import { Operations, UnknownOperation, type OperationGateway, type OperationResult, type SourceNamespaces } from './operations.ts';
import { batchBricks, createFunctions } from './operations/batch.ts';
import { mcpListing } from './operations/brief.ts';
import { build, buildArgs } from './operations/build.ts';
import { dagboardAsModule, splitToBuild, withLines } from './operations/build-from-module.ts';
import { createdBrick, withFixturesRun } from './operations/fixtures.ts';

// The one workspace's org
const ROOT_ORG = '_root';

// The widgets an import uses most, whose catalogue entries start_import gives
const IMPORT_WIDGETS: readonly string[] = [
  'Table', 'Float Output', 'Bar Chart', 'Line Chart', 'Markdown', 'Text Output', 'Single Select', 'Multi Select', 'Int Input',
];

// The most names of the user's dagboards that start_import gives
const IMPORT_DAGBOARDS = 50;

// The longest start_import answer, as the endpoint relays it to the client (EndpointAnswer): a
// client such as Claude Code saves a tool's answer of over 50,000 characters to a file, which the
// model must then read back
const IMPORT_ANSWER_CAP = 44_000;

// A lookup that start_import's answer gives: the operation it runs, the list of its answer that
// the field holds, and what the model calls for the field when the answer leaves it out
interface ImportLookup {
  field: 'runtimes' | 'dagboards' | 'widgets';
  operation: string;
  args: Record<string, unknown>;
  list: string;
  instead: string;
}

// In the order the answer gives them, after the analysis; it leaves them out from the last when
// it's too long even without the analysis
const IMPORT_LOOKUPS: readonly ImportLookup[] = [
  { field: 'runtimes', operation: 'list_runtime_environments', args: {}, list: 'items', instead: 'call list_runtime_environments for them' },
  { field: 'dagboards', operation: 'list_dagboards', args: {}, list: 'dagboards', instead: "call list_dagboards before you first save the import's dagboard" },
  { field: 'widgets', operation: 'widget_catalog', args: { subtypes: IMPORT_WIDGETS }, list: 'widgets', instead: `call widget_catalog with ${JSON.stringify(IMPORT_WIDGETS)} for them` },
];

// The analysis that start_import gives for each specialist's code file
const ANALYSIS_KINDS: Readonly<Record<string, AnalysisKind>> = { notebook: 'code', python: 'code', spreadsheet: 'sheet', project: 'project' };

// The specialist for each kind of file a project's overview lists, which the project specialist
// hands files of that kind to
const PROJECT_KIND_SPECIALISTS: Readonly<Record<string, string>> = { notebook: 'notebook', module: 'python', workbook: 'spreadsheet' };

// start_import's analysis: the brief, with the specialists a project hands its files on to, or why
// the analysis failed
type ImportAnalysis = { brief: string; handedOn?: string[] } | { failed: string };

type Route = (body: unknown, context: CallContext) => Promise<unknown>;

/** Keeps data files in the workspace, each replacing any at its path. */
type WriteData = (files: DataFile[]) => Promise<void>;

export class OperationService {
  private readonly operations: Operations;
  private readonly analyser?: CodeAnalyser;
  private readonly writeData?: WriteData;

  /**
   * Runs the operations' calls on `gateway`: the router. `analyser` reads an import's files, and
   * `writeData` keeps its data files and a workbook's tables in the workspace; without either, the
   * import's operations that need it fail, saying why. `sources` gives the namespaces of the
   * sources the user added, and the libraries the app names short (SourceNamespaces).
   */
  constructor(gateway: OperationGateway, analyser?: CodeAnalyser, writeData?: WriteData, sources?: SourceNamespaces) {
    this.operations = new Operations(gateway, sources);
    this.analyser = analyser;
    this.writeData = writeData;
  }

  /** The methods served, from a request and the call's context to its answer. */
  methods(): Record<string, Route> {
    return { [RUN_OPERATION]: (body, context) => this.run(body, context) };
  }

  /** RunOperationRequest → RunOperationResult. A cancelled call rejects with its signal's reason. */
  async run(body: unknown, { signal }: CallContext): Promise<RunOperationResult> {
    const { name, arguments: args, files, built, variants } = requestOf(body);
    // What one_file_build adds runs only for a call that an endpoint which turned it on marked so;
    // any other answers as it does with the variant off
    const oneFileBuild = variants?.includes(ONE_FILE_BUILD) === true;
    try {
      if (name === START_IMPORT || IMPORT_FILE_OPERATIONS.includes(name)) {
        return await this.runOnFiles(name, args, files, signal);
      }
      if (name === CREATE_FUNCTIONS) {
        return await this.createFunctions(args, signal);
      }
      if (name === BUILD_DAGBOARD) {
        return await this.build(args, files, built, signal);
      }
      if (oneFileBuild && name === BUILD_FROM_MODULE) {
        const split = await splitToBuild(args, this.analyser, signal);
        const answer = await this.build(split.args, files, built, signal);
        return { ...answer, output: withLines(answer.output, split) };
      }
      if (oneFileBuild && name === 'get_dagboard' && args.as_module === true) {
        return { output: await dagboardAsModule(args, (operation, operationArgs) => this.operations.run(operation, operationArgs, ROOT_ORG, signal), this.analyser, signal), isError: false };
      }
      const { output: full, operation } = name === 'create_function' ? await this.createFunction(args, signal) : await this.operations.run(name, args, ROOT_ORG, signal);
      // Every brick's full metadata would pass what the AI client shows the model of one answer
      const output = name === 'list_functions' ? mcpListing(full) : full;
      const type = operation?.type;
      const made: MadeByOperation | undefined = (type === 'create_function' || type === 'save_dagboard') && operation !== undefined ? { type, id: operation.id } : undefined;
      return { output, isError: false, ...(made !== undefined && { made }) };
    } catch (err) {
      signal.throwIfAborted();
      if (err instanceof UnknownOperation) {
        throw new RpcError(Code.INVALID_ARGUMENT, err.message);
      }
      return { output: `${name} failed: ${messageOf(err)}`, isError: true };
    }
  }

  // create_function, then the new brick's run on its fixtures, as the app's own conversion runs it
  // (operations/fixtures.ts). A refused create runs nothing, and fails with its refusal.
  private async createFunction(args: unknown, signal: AbortSignal): Promise<OperationResult> {
    const { output, operation } = await this.operations.run('create_function', args, ROOT_ORG, signal);
    const brick = createdBrick(output);
    return { output: brick === undefined ? output : await withFixturesRun(this.operations, brick, ROOT_ORG, signal), ...(operation !== undefined && { operation }) };
  }

  // create_functions: each brick through create_function's own run and its run on its fixtures,
  // once the arguments pass, and the first brick it made, which the app opens
  private async createFunctions(args: Record<string, unknown>, signal: AbortSignal): Promise<RunOperationResult> {
    const bricks = batchBricks(args);
    const { output, isError, made } = await createFunctions(bricks, (brick) => this.createFunction(brick, signal), signal);
    return { output, isError, ...(made !== undefined && { made: { type: 'create_function', id: made.id } }) };
  }

  // build_dagboard, once the arguments pass. With the import's files, the import is open: its builds
  // replace the bricks they made, save under a free name, and hand the saved dagboard to the review.
  private async build(args: Record<string, unknown>, files: ImportFile[] | undefined, built: ImportBuilt | undefined, signal: AbortSignal): Promise<RunOperationResult> {
    const inImport = files !== undefined && files.length > 0;
    const result = await build(buildArgs(args), {
      run: (name, operationArgs) => this.operations.run(name, operationArgs, ROOT_ORG, signal),
      save: (brick, replace) => (replace ? this.operations.replaceFunction(brick, signal) : this.operations.run('create_function', brick, ROOT_ORG, signal)),
      withFixturesRun: async (output) => {
        const brick = createdBrick(output);
        return brick === undefined ? output : withFixturesRun(this.operations, brick, ROOT_ORG, signal);
      },
      storedDagboardId: (id) => this.operations.storedDagboardId(id),
      signal,
    }, inImport ? (built ?? { bricks: [], dagboards: {} }) : undefined);
    const type = result.made?.type;
    const made: MadeByOperation | undefined = (type === 'create_function' || type === 'save_dagboard') ? { type, id: result.made!.id } : undefined;
    const answer: RunOperationResult = {
      output: result.output, isError: result.isError, ...(made !== undefined && { made }), ...(result.built !== undefined && { built: result.built }),
    };
    if (!inImport || result.saved === undefined) {
      return answer;
    }
    const output = JSON.parse(result.output) as Record<string, unknown>;
    try {
      const { report } = await checkImport(this.operations, {
        resource_id: result.saved, summary: result.reviewSummary ?? '', map: [], checks: [], missing_packages: [],
      }, ROOT_ORG, signal);
      return { ...answer, output: JSON.stringify({ ...output, review: 'in_review' }), report };
    } catch (err) {
      signal.throwIfAborted();
      const notes = [`It wasn't handed to the user's review: ${messageOf(err)}. Call import_bundle once it's fixed.`];
      return { ...answer, output: JSON.stringify({ ...output, notes }), isError: true };
    }
  }

  // An import's operation, on the files the app keeps, or start_import's
  private async runOnFiles(name: string, args: Record<string, unknown>, files: ImportFile[] | undefined, signal: AbortSignal): Promise<RunOperationResult> {
    if (files === undefined || files.length === 0) {
      throw new Error(
        name === START_IMPORT
          ? 'the app passed no files to import'
          : 'there are no files to import: call start_import first, which hands the app the files',
      );
    }
    if (name === START_IMPORT) {
      return { output: await this.startImport(files, signal), isError: false };
    }
    const kept = new ImportFiles(files, this.analyser, signal);
    switch (name) {
      case 'analyze_code':
        return { output: await kept.analyse(objectOf(args)), isError: false };
      case 'read_code':
        return { output: await kept.read(objectOf(args)), isError: false };
      case 'analyze_project': {
        const overview = await kept.analyseProject(objectOf(args));
        // The data files its code reads, where its bricks read them, each time, as a workbook's tables
        const files = kept.projectData(stringOf(objectOf(args), 'file'), overview);
        if (files.length > 0) {
          await this.write(files);
        }
        return { output: overview, isError: false };
      }
      case 'analyze_sheet': {
        const analysis = await kept.analyseSheet(objectOf(args));
        // Its tables, where its bricks read them, each time, since no call knows of another
        const tables = await kept.sheetTables(kept.file(stringOf(objectOf(args), 'file')));
        const encoder = new TextEncoder();
        await this.write(tables.map(({ path, text }) => ({ path, bytes: encoder.encode(text) })));
        return { output: analysis, isError: false };
      }
      case 'read_sheet':
        return { output: await kept.readSheet(objectOf(args)), isError: false };
      case 'import_bundle': {
        const { resourceId, report } = await checkImport(this.operations, args, ROOT_ORG, signal);
        return { output: inReview(resourceId), isError: false, report };
      }
      default:
        throw new UnknownOperation(name);
    }
  }

  // start_import: the import's data files in the workspace, and what the model gets of them
  private async startImport(files: ImportFile[], signal: AbortSignal): Promise<string> {
    const [code, ...data] = files;
    const problem = importFilesProblem(files.map(({ name, data: bytes }) => ({ name, size: bytes.byteLength })), { text: false });
    const specialist = importSpecialist(code!.name);
    if (problem !== undefined || specialist === undefined) {
      throw new Error(problem ?? `${code!.name} has no specialist`);
    }
    const paths = data.map(({ name }) => importDataPath(code!.name, name));
    if (new Set(paths).size < paths.length) {
      throw new Error(`two data files would have the same path: ${paths.join(', ')}`);
    }
    if (data.length > 0) {
      await this.write(data.map(({ data: bytes }, i) => ({ path: paths[i]!, bytes })));
    }
    const kind = ANALYSIS_KINDS[specialist.id]!;
    const [analysed, looked] = await Promise.all([this.importAnalysis(kind, files, signal), this.importLookups(signal)]);
    const answer = {
      files: files.map(({ name, data: bytes }, i) => ({ name, bytes: bytes.byteLength, path: i === 0 ? null : paths[i - 1]! })),
      specialist: specialist.id,
      instructions: importInstructions(specialist, APP_VARIANTS, 'handedOn' in analysed ? analysed.handedOn : undefined),
    };
    return importAnswer(answer, kind, analysed, looked);
  }

  // start_import's analysis of the code file, as the operation for its kind runs it, putting a
  // workbook's tables or a project's data files in the workspace, in brief; for a project, also the
  // specialists for the kinds of file it holds. A failure is the analysis's reason.
  private async importAnalysis(kind: AnalysisKind, files: ImportFile[], signal: AbortSignal): Promise<ImportAnalysis> {
    const kept = new ImportFiles(files, this.analyser, signal);
    const args = { file: files[0]!.name };
    try {
      if (kind === 'code') {
        return { brief: analysisBrief(kind, await kept.analyse(args)) };
      }
      if (kind === 'sheet') {
        const analysis = await kept.analyseSheet(args);
        const tables = await kept.sheetTables(kept.file(args.file));
        const encoder = new TextEncoder();
        await this.write(tables.map(({ path, text }) => ({ path, bytes: encoder.encode(text) })));
        return { brief: analysisBrief(kind, analysis) };
      }
      const overview = await kept.analyseProject(args);
      const data = kept.projectData(args.file, overview);
      if (data.length > 0) {
        await this.write(data);
      }
      const handedOn = projectKinds(overview).flatMap((fileKind) => PROJECT_KIND_SPECIALISTS[fileKind] ?? []);
      return { brief: analysisBrief(kind, overview), handedOn };
    } catch (err) {
      signal.throwIfAborted();
      return { failed: messageOf(err).replace(/\.$/, '') };
    }
  }

  // Each of start_import's lookups, run together, as the model would get its operation's answer:
  // the field's list, or why the operation failed
  private async importLookups(signal: AbortSignal): Promise<Map<ImportLookup, unknown[] | string>> {
    const looked = await Promise.all(IMPORT_LOOKUPS.map(async (lookup): Promise<[ImportLookup, unknown[] | string]> => {
      try {
        const { output } = await this.operations.run(lookup.operation, lookup.args, ROOT_ORG, signal);
        const list = (JSON.parse(output) as Record<string, unknown>)[lookup.list];
        if (!Array.isArray(list)) {
          throw new Error(`its answer has no ${lookup.list}`);
        }
        return [lookup, list];
      } catch (err) {
        return [lookup, messageOf(err).replace(/\.$/, '')];
      }
    }));
    signal.throwIfAborted();
    return new Map(looked);
  }

  private write(files: DataFile[]): Promise<void> {
    if (this.writeData === undefined) {
      throw new Error("the workspace's data files can't be written here");
    }
    return this.writeData(files);
  }
}

// start_import's answer with its analysis and what its lookups gave: the first IMPORT_DAGBOARDS
// dagboards' names, and a note on each field it leaves out or cuts short, saying what to call
// instead. To keep it shorter than IMPORT_ANSWER_CAP as the endpoint relays it, it gives the
// lookups that fit with the analysis left out, leaving out the widgets, then the dagboards, then
// the runtimes, and then the analysis only if it fits with them: so the analysis, which the model
// can get from its own tool, never takes a lookup's place.
function importAnswer(answer: Record<string, unknown>, kind: AnalysisKind, analysed: ImportAnalysis, looked: Map<ImportLookup, unknown[] | string>): string {
  const operation = ANALYSIS_OPERATIONS[kind];
  const instead = `call ${operation} as the instructions say${kind === 'code' ? ', or read the file with read_code' : ''}`;
  let analysis = 'brief' in analysed ? analysed.brief : undefined;
  let analysisNote = 'failed' in analysed ? `analysis is left out, since ${operation} failed: ${analysed.failed}. Instead, ${instead}.` : undefined;
  const given: [ImportLookup, unknown[]][] = [];
  const notes = new Map<ImportLookup, string>();
  for (const lookup of IMPORT_LOOKUPS) {
    const list = looked.get(lookup)!;
    if (typeof list === 'string') {
      notes.set(lookup, `${lookup.field} is left out, since ${lookup.operation} failed: ${list}. Instead, ${lookup.instead}.`);
      continue;
    }
    if (lookup.field === 'dagboards' && list.length > IMPORT_DAGBOARDS) {
      const more = list.length - IMPORT_DAGBOARDS;
      notes.set(lookup, `dagboards names ${IMPORT_DAGBOARDS} of the user's ${list.length} dagboards: ${more} more exist, and list_dagboards lists them all. Call it before you first save the import's dagboard.`);
    }
    given.push([lookup, lookup.field === 'dagboards' ? list.slice(0, IMPORT_DAGBOARDS) : list]);
  }
  const text = () => {
    const said = [...(analysisNote === undefined ? [] : [analysisNote]), ...IMPORT_LOOKUPS.flatMap((lookup) => notes.get(lookup) ?? [])];
    return JSON.stringify({
      ...answer,
      ...(analysis !== undefined && { analysis }),
      ...Object.fromEntries(given.map(([{ field }, list]) => [field, list])),
      ...(said.length > 0 && { notes: said }),
    });
  };
  // The lookups that fit with the analysis left out, then the analysis if it fits with them
  const brief = analysis;
  const leftOut = `analysis is left out, to keep this answer short enough to show whole. Instead, ${instead}.`;
  if (brief !== undefined) {
    analysis = undefined;
    analysisNote = leftOut;
  }
  while (given.length > 0 && relayedLength(text()) >= IMPORT_ANSWER_CAP) {
    const [lookup] = given.pop()!;
    notes.set(lookup, `${lookup.field} is left out, to keep this answer short enough to show whole. Instead, ${lookup.instead}.`);
  }
  if (brief !== undefined) {
    analysis = brief;
    analysisNote = undefined;
    if (relayedLength(text()) >= IMPORT_ANSWER_CAP) {
      analysis = undefined;
      analysisNote = leftOut;
    }
  }
  return text();
}

// How long an answer is as the endpoint relays it, with a call's id as long as any
function relayedLength(output: string): number {
  return JSON.stringify(ranInTabAnswer(START_IMPORT, crypto.randomUUID(), output)).length;
}

function requestOf(body: unknown): RunOperationRequest {
  const { name, arguments: args, files, withhold: withholding, built, variants } = (body ?? {}) as Partial<RunOperationRequest>;
  if (typeof name !== 'string' || name === '') {
    throw new RpcError(Code.INVALID_ARGUMENT, 'name must be the name of an AI operation');
  }
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'arguments must be a JSON object');
  }
  if (files !== undefined && (!Array.isArray(files) || files.some((file) => typeof file?.name !== 'string' || !(file.data instanceof Uint8Array)))) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'files must be a list of files, {name, data}, with their bytes as a Uint8Array');
  }
  if (withholding !== undefined && typeof withholding !== 'boolean') {
    throw new RpcError(Code.INVALID_ARGUMENT, 'withhold must be a boolean');
  }
  if (built !== undefined && !isBuilt(built)) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'built must be what build_dagboard answered: {bricks, dagboards}');
  }
  if (variants !== undefined && (!Array.isArray(variants) || variants.some((id) => typeof id !== 'string'))) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'variants must be a list of variant ids');
  }
  return {
    name, arguments: args, ...(files !== undefined && { files }), ...(withholding !== undefined && { withhold: withholding }), ...(built !== undefined && { built }),
    ...(variants !== undefined && { variants }),
  };
}

function isBuilt(value: unknown): value is ImportBuilt {
  const { bricks, dagboards } = (value ?? {}) as Partial<Record<keyof ImportBuilt, unknown>>;
  return Array.isArray(bricks) && bricks.every((id) => typeof id === 'string')
    && dagboards !== null && typeof dagboards === 'object' && !Array.isArray(dagboards) && Object.values(dagboards).every((id) => typeof id === 'string');
}
