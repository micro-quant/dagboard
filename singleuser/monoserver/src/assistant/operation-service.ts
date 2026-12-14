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
// workbook's or a CSV file's import, changes nothing.
//
// create_functions, which only an MCP app offers, runs create_function on each of several bricks,
// which the user confirmed once in the app (operations/batch.ts). Its answer is an error when any
// brick failed, though the others were created, so the model reads which failed.

import type { ImportFile } from '@microquant/contracts/code-import';
import {
  APP_VARIANTS, CREATE_FUNCTIONS, IMPORT_FILE_OPERATIONS, importDataPath, importFilesProblem, importInstructions, importSpecialist, RUN_OPERATION, START_IMPORT,
  type MadeByOperation, type RunOperationRequest, type RunOperationResult,
} from '@microquant/contracts/mcp-app';
import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import { checkImport, ImportFiles, inReview, objectOf, stringOf, type CodeAnalyser } from '../code-import/import-files.ts';
import { messageOf } from '../errors.ts';
import type { DataFile } from '../store/index.ts';
import { Operations, UnknownOperation, type OperationGateway, type SourceNamespaces } from './operations.ts';
import { batchBricks, createFunctions } from './operations/batch.ts';

// The one workspace's org
const ROOT_ORG = '_root';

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
    const { name, arguments: args, files } = requestOf(body);
    try {
      if (name === START_IMPORT || IMPORT_FILE_OPERATIONS.includes(name)) {
        return await this.runOnFiles(name, args, files, signal);
      }
      if (name === CREATE_FUNCTIONS) {
        return await this.createFunctions(args, signal);
      }
      const { output, operation } = await this.operations.run(name, args, ROOT_ORG, signal);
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

  // create_functions: each brick through create_function's own run, once the arguments pass, and
  // the first brick it made, which the app opens
  private async createFunctions(args: Record<string, unknown>, signal: AbortSignal): Promise<RunOperationResult> {
    const bricks = batchBricks(args);
    const { output, isError, made } = await createFunctions(bricks, (brick) => this.operations.run('create_function', brick, ROOT_ORG, signal), signal);
    return { output, isError, ...(made !== undefined && { made: { type: 'create_function', id: made.id } }) };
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
      return { output: await this.startImport(files), isError: false };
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
  private async startImport(files: ImportFile[]): Promise<string> {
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
    return JSON.stringify({
      files: files.map(({ name, data: bytes }, i) => ({ name, bytes: bytes.byteLength, path: i === 0 ? null : paths[i - 1]! })),
      specialist: specialist.id,
      instructions: importInstructions(specialist, APP_VARIANTS),
    });
  }

  private write(files: DataFile[]): Promise<void> {
    if (this.writeData === undefined) {
      throw new Error("the workspace's data files can't be written here");
    }
    return this.writeData(files);
  }
}

function requestOf(body: unknown): RunOperationRequest {
  const { name, arguments: args, files, withhold: withholding } = (body ?? {}) as Partial<RunOperationRequest>;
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
  return { name, arguments: args, ...(files !== undefined && { files }), ...(withholding !== undefined && { withhold: withholding }) };
}
