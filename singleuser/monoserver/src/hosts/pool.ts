// The pool: a RuntimeHost over runtime workers, such as Pyodide hosts the window
// starts (@microquant/contracts/runtime-worker). Each worker runs one brick at a time. The pool
// starts one when a brick waits and every worker is busy, up to its limit, and gives waiting calls
// workers in the order they came, as pool/choice.ts decides.
//
// A cancel or a timeout aborts the call's signal: the call rejects at once with the signal's
// reason, and the pool interrupts the brick (pool/interrupt.ts), or terminates its worker where
// it has no way to. A worker that stops by itself fails its call and is replaced when a brick next
// needs one. A brick's own error is a FunctionResponse like any other and keeps its worker. A
// worker whose runtime failed, which answers UNAVAILABLE, as the Pyodide host does after a
// WebAssembly trap in WebKit, is terminated, and its call runs once more, first, in another. So
// does a call whose worker's Start fails, as Pyodide's start can in WebKit, rather than the worker
// stopping.
//
// describe() says what each worker is doing and how long the calls have waited (pool/describe.ts).
//
// With seats (seats.ts), the pools of every tab of the app share a budget of workers, so many tabs
// opened together don't start more workers than the device runs: each worker holds a seat
// while it runs. A pool with no worker waits for a seat, and one with workers starts another only on
// a seat that's free. An idle worker gives up its seat, and stops, once it has been idle for
// `yieldMilliseconds` while a pool waits for a seat, so every tab gets a worker in turn. A brick's
// call says while it waits (pool/call.ts), for the engine's timeout not to count the wait.
//
// The runtime's assets can change, as when a workspace runs another release of the managed Python
// environment: setAssets() has new workers start from the new assets, terminates the idle
// workers of the old ones, and each busy one once its call ends, so no call starts on the old ones.
//
// A brick's data files go to its worker before it runs, with PutDataFiles (pool/data-files.ts). A
// git library's pool gives each worker its library's files with Start, for its bricks to import, and
// every Python pool of an app with default sources gives each worker their libraries' packages, which
// the worker imports in place of its assets' wheels of them, and every R pool their R libraries,
// which the worker attaches in place of its assets' copies of them. A worker's Start waits for
// them, which the default sources give, and restart() has new workers take them again once they change.
//
// Outside RuntimeHost, since only Python has an analyser, the pool also reads code to import with
// the worker's AnalyzeCode and ReadCode, a project's zip with its AnalyzeProject,
// an Excel workbook to convert with its AnalyzeSheet, ReadSheet and SheetTables,
// one module to build a dagboard from with its SplitModule, and the module of a dagboard with its JoinModule,
// and scans code from outside the workspace with its ScanCode. Each takes a worker
// as a brick does, and prefers one that read or scanned a file before, which has the analyser or
// the scan imported.

import { fromBinary, toBinary } from '@bufbuild/protobuf';
import {
  ANALYZE_CODE, ANALYZE_PROJECT, ANALYZE_SHEET, JOIN_MODULE, READ_CODE, READ_SHEET, SCAN_CODE,
  SHEET_TABLES, SPLIT_MODULE, WORKER_COMPUTE, WORKER_COMPUTE_TMP_FN, WORKER_EXTRACT_TMP_FN_METADATA,
  WORKER_VALIDATE_SYNTAX, type CodeFile, type ScanFiles,
} from '@microquant/contracts/runtime-worker';
import {
  ComputeTmpFnRequestSchema, ComputeWorkerRequestSchema, ExtractTmpFnMetadataRequestSchema, FunctionMetadataSchema, FunctionResponseSchema,
  type ComputeTmpFnRequest, type ComputeWorkerRequest, type ExtractTmpFnMetadataRequest, type FunctionMetadata, type FunctionResponse,
} from '@microquant/contracts/shared/faasd';
import { PYPROJECT, readPyproject } from '@microquant/contracts/repo-layout';
import type { BrickFile, RuntimeHost } from './host.ts';
import { bytesAnswer, textAnswer } from './pool/call.ts';
import { DEFAULT_GRACE_MILLISECONDS, defaultWorkerLimit, RESEND_MILLISECONDS } from './pool/limits.ts';
import type { WorkerPoolOptions } from './pool/options.ts';
import { WorkerScheduler } from './pool/scheduler.ts';

export { DEFAULT_GRACE_MILLISECONDS, defaultWorkerLimit, RESEND_MILLISECONDS };
export type { WorkerPoolOptions };

// What a call to the analyser or the scan imports, so the next one prefers its worker
const ANALYSER = 'module bridge_core.analysis';
const SCANNER = 'module bridge_core.scan';

// The pool's workers, its queue and its timers are WorkerScheduler's (pool/scheduler.ts), with
// setAssets(), restart(), describe() and close(); WorkerPool adds the calls a worker answers.
export class WorkerPool extends WorkerScheduler implements RuntimeHost {
  /**
   * Fetches ahead what the bricks of `library`, the runtime's library by its package's name, import,
   * or without it, what the library that Start's packages bring declares, if any.
   */
  prefetch(library?: string): void {
    if (library !== undefined) {
      this.options.prefetch?.({ library });
      return;
    }
    const pyproject = this.options.packages?.find(({ path }) => path === PYPROJECT);
    if (pyproject !== undefined) {
      try {
        this.options.prefetch?.({ packages: readPyproject(new TextDecoder().decode(pyproject.data)).packages });
      } catch {
        // Start refuses it
      }
    }
  }

  async compute(request: ComputeWorkerRequest, signal: AbortSignal, files: readonly BrickFile[] = [], waiting?: (waits: boolean) => void): Promise<FunctionResponse> {
    const body = toBinary(ComputeWorkerRequestSchema, request);
    return fromBinary(FunctionResponseSchema, await this.bytes(WORKER_COMPUTE, body, `module ${request.request?.functionId ?? ''}`, signal, files, waiting));
  }

  async computeTmpFn(request: ComputeTmpFnRequest, signal: AbortSignal, files: readonly BrickFile[] = [], waiting?: (waits: boolean) => void): Promise<FunctionResponse> {
    const body = toBinary(ComputeTmpFnRequestSchema, request);
    return fromBinary(FunctionResponseSchema, await this.bytes(WORKER_COMPUTE_TMP_FN, body, `code ${request.code}`, signal, files, waiting));
  }

  async extractTmpFnMetadata(request: ExtractTmpFnMetadataRequest, signal: AbortSignal, waiting?: (waits: boolean) => void): Promise<FunctionMetadata> {
    const body = toBinary(ExtractTmpFnMetadataRequestSchema, request);
    return fromBinary(FunctionMetadataSchema, await this.bytes(WORKER_EXTRACT_TMP_FN_METADATA, body, `code ${request.code}`, signal, undefined, waiting));
  }

  async validateSyntax(request: ExtractTmpFnMetadataRequest, signal: AbortSignal): Promise<void> {
    // google.protobuf.Empty, which has nothing to read
    await this.bytes(WORKER_VALIDATE_SYNTAX, toBinary(ExtractTmpFnMetadataRequestSchema, request), `code ${request.code}`, signal);
  }

  /**
   * A notebook's or a Python module's analysis, as JSON text valid against contracts/ai/code-analysis.json.
   * A file the analyser refuses rejects with INVALID_ARGUMENT, whose message says why for the user.
   */
  analyzeCode(file: CodeFile, signal: AbortSignal): Promise<string> {
    return this.text(ANALYZE_CODE, file, signal);
  }

  /** The source of a file's steps, as JSON text: CodeSteps (@microquant/contracts/runtime-worker). */
  readCode(file: CodeFile, signal: AbortSignal): Promise<string> {
    return this.text(READ_CODE, file, signal);
  }

  /**
   * A project's overview, from its zip, as JSON text valid against contracts/ai/project-analysis.json.
   * A zip the analyser can't read, or over its caps, rejects with INVALID_ARGUMENT, as for the two above.
   */
  analyzeProject(file: CodeFile, signal: AbortSignal): Promise<string> {
    return this.text(ANALYZE_PROJECT, file, signal);
  }

  /**
   * An Excel workbook's analysis, as JSON text valid against contracts/ai/sheet-analysis.json. A
   * file the analyser can't read rejects with INVALID_ARGUMENT, as for the two below.
   */
  analyzeSheet(file: CodeFile, signal: AbortSignal): Promise<string> {
    return this.text(ANALYZE_SHEET, file, signal);
  }

  /** The cells of a workbook's ranges, `file.ranges`, as JSON text: SheetCells (@microquant/contracts/runtime-worker). */
  readSheet(file: CodeFile, signal: AbortSignal): Promise<string> {
    return this.text(READ_SHEET, file, signal);
  }

  /** A workbook's tables, as JSON text: the SheetTable of each data file its analysis names. */
  sheetTables(file: CodeFile, signal: AbortSignal): Promise<string> {
    return this.text(SHEET_TABLES, file, signal);
  }

  /** One module's bricks and dagboard plan, as JSON text: ModuleSplit. A module that can't become a dagboard rejects with INVALID_ARGUMENT. */
  splitModule(file: CodeFile, signal: AbortSignal): Promise<string> {
    return this.text(SPLIT_MODULE, file, signal);
  }

  /** The module of a plan, `file.data` the plan's JSON: ModuleJoin, as JSON text {module}. A plan one module can't hold rejects with INVALID_ARGUMENT. */
  joinModule(file: CodeFile, signal: AbortSignal): Promise<string> {
    return this.text(JOIN_MODULE, file, signal);
  }

  /**
   * The static findings in Python files from outside the workspace, as JSON text valid against
   * contracts/ai/code-scan.json, with their imports checked against the runtime's lock.
   */
  scanCode(files: ScanFiles, signal: AbortSignal): Promise<string> {
    return this.text(SCAN_CODE, files, signal, SCANNER);
  }

  // A brick's call, which a worker answers in bytes
  private async bytes(method: string, body: Uint8Array, imports: string, signal: AbortSignal, files?: readonly BrickFile[], waiting?: (waits: boolean) => void): Promise<Uint8Array> {
    return bytesAnswer(method, await this.call(method, body, imports, signal, files, waiting));
  }

  // The analyser's or the scan's call, which a worker answers in text
  private async text(method: string, body: CodeFile | ScanFiles, signal: AbortSignal, imports = ANALYSER): Promise<string> {
    return textAnswer(method, await this.call(method, body, imports, signal));
  }
}
