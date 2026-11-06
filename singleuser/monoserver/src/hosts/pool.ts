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
// them, which the default sources' archives give.
//
// Outside RuntimeHost, since only Python has an analyser, the pool also reads code to import with
// the worker's AnalyzeCode and ReadCode, a project's zip with its AnalyzeProject,
// an Excel workbook to convert with its AnalyzeSheet, ReadSheet and SheetTables,
// and scans code from outside the workspace with its ScanCode. Each takes a worker
// as a brick does, and prefers one that read or scanned a file before, which has the analyser or
// the scan imported.

import { fromBinary, toBinary } from '@bufbuild/protobuf';
import { Client, Code, RpcError } from '@microquant/contracts/rpc';
import {
  ANALYZE_CODE, ANALYZE_PROJECT, ANALYZE_SHEET, PUT_DATA_FILES, READ_CODE, READ_SHEET, SCAN_CODE,
  SHEET_TABLES, START_RUNTIME_WORKER, WORKER_COMPUTE, WORKER_COMPUTE_TMP_FN, WORKER_EXTRACT_TMP_FN_METADATA,
  WORKER_VALIDATE_SYNTAX, type CodeFile, type PackageFile, type RLibrary, type RuntimeWorker, type ScanFiles,
} from '@microquant/contracts/runtime-worker';
import {
  ComputeTmpFnRequestSchema, ComputeWorkerRequestSchema, ExtractTmpFnMetadataRequestSchema, FunctionMetadataSchema, FunctionResponseSchema,
  type ComputeTmpFnRequest, type ComputeWorkerRequest, type ExtractTmpFnMetadataRequest, type FunctionMetadata, type FunctionResponse,
} from '@microquant/contracts/shared/faasd';
import { PYPROJECT, readPyproject } from '@microquant/contracts/repo-layout';
import type { BrickFile, RuntimeHost } from './host.ts';
import { startWaiting, stopWaiting, type Call } from './pool/call.ts';
import { hasRoom, idleWorker, longestIdle, mayRunAgain, needsWorker, runtimeFailure, startFailure, stopReason } from './pool/choice.ts';
import { changesFiles, dataFilesPut, markSending, markSent, putRequest } from './pool/data-files.ts';
import { describePool } from './pool/describe.ts';
import { interruptUntilEnded } from './pool/interrupt.ts';
import { DEFAULT_GRACE_MILLISECONDS, DEFAULT_YIELD_MILLISECONDS, defaultWorkerLimit, RESEND_MILLISECONDS, SEAT_CHECK_MILLISECONDS } from './pool/limits.ts';
import { markIdle, markRunning, newInterrupt, newSlot, startRequest, untilStopped, type Slot } from './pool/slot.ts';
import type { Seat, WorkerSeats } from './seats.ts';

export { DEFAULT_GRACE_MILLISECONDS, defaultWorkerLimit, RESEND_MILLISECONDS };

// What a call to the analyser or the scan imports, so the next one prefers its worker
const ANALYSER = 'module bridge_core.analysis';
const SCANNER = 'module bridge_core.scan';

export interface WorkerPoolOptions {
  /** Starts a worker of the runtime, such as RuntimeSpawner's spawn, for the runtime's assets at the URL it gets. */
  spawn: (assets: string) => RuntimeWorker;
  /** The URL of the runtime's assets, ending in `/`, which each worker gets with Start, until setAssets(). */
  assets: string;
  /** Default: defaultWorkerLimit(). */
  workerLimit?: number;
  /** Default: DEFAULT_GRACE_MILLISECONDS. */
  graceMilliseconds?: number;
  /**
   * How a cancelled brick is interrupted: `true` with a buffer each worker gets with Start, `'call'`
   * with the Interrupt call, for workers that can't share a buffer with the pool, and `false` not
   * at all, by terminating its worker. Default: a buffer where SharedArrayBuffer exists, as on a
   * cross-origin isolated page.
   */
  interrupts?: boolean | 'call';
  /**
   * The files of a brick library that each worker puts on its import path with Start, such as a
   * git library's at a commit, with its pyproject.toml, whose [tool.bricks] packages are
   * the optional packages its bricks may import. Default: none.
   */
  packages?: readonly PackageFile[];
  /**
   * The packages of the brick libraries that each worker gets with Start before `packages`, such as
   * the default sources' libraries' from their archives, which the runtime imports in place of its
   * own packages of them. Each worker's Start waits for them. Where they reject, as no archive gives
   * them, the workers get `packages` alone. Default: none.
   */
  libraries?: Promise<readonly PackageFile[]>;
  /**
   * The R brick libraries that each worker attaches with Start, such as the default sources' R
   * libraries from their archives, in place of the runtime's own of the same names. Each worker's
   * Start waits for them. Where they reject, as no archive gives them, the workers get none.
   * Default: none.
   */
  rLibraries?: Promise<readonly RLibrary[]>;
  /**
   * Fetches ahead the packages a library declares, the runtime's library by its name or those
   * given (@microquant/pyodide-host/environment). Default: none, so nothing is fetched ahead.
   */
  prefetch?: (declared: { library: string } | { packages: readonly string[] }) => void;
  /** The seats its workers share with other pools, in this tab and others. Default: none, so it runs up to its limit. */
  seats?: WorkerSeats;
  /** How long a worker is idle before it gives up its seat to a pool that waits for one. Default: DEFAULT_YIELD_MILLISECONDS. */
  yieldMilliseconds?: number;
}

export class WorkerPool implements RuntimeHost {
  readonly workerLimit: number;
  private readonly options: WorkerPoolOptions;
  private readonly grace: number;
  private readonly interrupts: boolean | 'call';
  // In the order they started, which is the order idle ones are picked in
  private readonly slots: Slot[] = [];
  private readonly waiting: Call[] = [];
  private assets: string;
  // The request for a seat for a new worker, while one is out
  private seating?: AbortController;
  // The check whether its idle workers should give up their seats, while it has workers
  private seatCheck?: ReturnType<typeof setInterval>;
  private closed = false;

  constructor(options: WorkerPoolOptions) {
    this.options = options;
    this.assets = options.assets;
    this.workerLimit = Math.max(1, options.workerLimit ?? defaultWorkerLimit());
    this.grace = options.graceMilliseconds ?? DEFAULT_GRACE_MILLISECONDS;
    this.interrupts = options.interrupts ?? typeof SharedArrayBuffer === 'function';
  }

  /** The URL of the assets new workers start from. */
  get runningAssets(): string {
    return this.assets;
  }

  /**
   * Has new workers start from the assets at `assets`, ending in `/`, and terminates the workers of
   * any other: the idle ones now, and each busy one once its call ends.
   */
  setAssets(assets: string): void {
    if (assets === this.assets) {
      return;
    }
    this.assets = assets;
    const reason = new RpcError(Code.CANCELLED, 'the runtime moved to other assets');
    this.slots.filter((slot) => !slot.busy && slot.assets !== assets).forEach((slot) => this.stop(slot, reason));
  }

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

  async extractTmpFnMetadata(request: ExtractTmpFnMetadataRequest, signal: AbortSignal): Promise<FunctionMetadata> {
    const body = toBinary(ExtractTmpFnMetadataRequestSchema, request);
    return fromBinary(FunctionMetadataSchema, await this.bytes(WORKER_EXTRACT_TMP_FN_METADATA, body, `code ${request.code}`, signal));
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

  /**
   * The static findings in Python files from outside the workspace, as JSON text valid against
   * contracts/ai/code-scan.json, with their imports checked against the runtime's lock.
   */
  scanCode(files: ScanFiles, signal: AbortSignal): Promise<string> {
    return this.text(SCAN_CODE, files, signal, SCANNER);
  }

  /**
   * What each worker is doing, and for how long, and the calls that wait for one, such as `2 of 3
   * workers: running mq.faasd.RuntimeWorker/Compute for 95 s, starting for 120 s; 1 waiting, the
   * first for 95 s`.
   */
  describe(): string {
    return describePool(this.slots, this.workerLimit, this.waiting, Date.now());
  }

  /** Terminates every worker and fails every call, waiting or running, with CANCELLED. */
  close(): void {
    this.closed = true;
    this.seating?.abort();
    const reason = new RpcError(Code.CANCELLED, 'the pool closed');
    this.waiting.splice(0).forEach((call) => call.reject(reason));
    [...this.slots].forEach((slot) => this.stop(slot, reason));
  }

  // A brick's call, which a worker answers in bytes
  private async bytes(method: string, body: Uint8Array, imports: string, signal: AbortSignal, files?: readonly BrickFile[], waiting?: (waits: boolean) => void): Promise<Uint8Array> {
    const answer = await this.call(method, body, imports, signal, files, waiting);
    if (!(answer instanceof Uint8Array)) {
      throw new RpcError(Code.INTERNAL, `the runtime worker answered ${method} with no bytes`);
    }
    return answer;
  }

  // The analyser's or the scan's call, which a worker answers in text
  private async text(method: string, body: CodeFile | ScanFiles, signal: AbortSignal, imports = ANALYSER): Promise<string> {
    const answer = await this.call(method, body, imports, signal);
    if (typeof answer !== 'string') {
      throw new RpcError(Code.INTERNAL, `the runtime worker answered ${method} with no text`);
    }
    return answer;
  }

  private async call(method: string, body: Call['body'], imports: string, signal: AbortSignal, files?: readonly BrickFile[], waiting?: (waits: boolean) => void): Promise<unknown> {
    signal.throwIfAborted();
    let call!: Call;
    const answer = new Promise<unknown>((resolve, reject) => {
      call = { method, body, imports, files, signal, since: Date.now(), waiting, resolve, reject };
    });
    // A waiting call leaves the queue, and a running one is interrupted by run()
    const abort = (): void => {
      const i = this.waiting.indexOf(call);
      if (i >= 0) {
        this.waiting.splice(i, 1);
      }
      call.reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    this.waiting.push(call);
    this.dispatch();
    // Every worker is busy, or every seat held: it waits, which the engine's timeout doesn't count
    if (this.waiting.includes(call)) {
      startWaiting(call);
    }
    try {
      return await answer;
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  // Gives waiting calls, first come first served, an idle worker, preferring one that imported
  // what the call imports, or a new worker while there are fewer than the limit and none is
  // ending a cancelled brick.
  private dispatch(): void {
    while (this.waiting.length > 0) {
      const call = this.waiting[0];
      const room = hasRoom(this.slots, this.workerLimit);
      const slot = idleWorker(this.slots, call.imports) ?? (room && this.options.seats === undefined ? this.start() : undefined);
      if (slot === undefined) {
        if (room && this.options.seats !== undefined) {
          this.seat(this.options.seats);
        }
        return;
      }
      this.waiting.shift();
      slot.busy = true;
      void this.run(slot, call);
    }
  }

  // Asks for a seat for a new worker, waiting for one when it has no worker, and starts the worker
  // for the first waiting call once it has one, unless it no longer needs it
  private seat(seats: WorkerSeats): void {
    if (this.seating !== undefined) {
      return;
    }
    const seating = new AbortController();
    this.seating = seating;
    const asked = this.slots.length === 0 ? seats.wait(seating.signal) : seats.take();
    const done = (): void => {
      if (this.seating === seating) {
        this.seating = undefined;
      }
    };
    asked.then((seat) => {
      done();
      if (seat === undefined) {
        // Every seat is held: its own workers take the calls as they end
        return;
      }
      if (!needsWorker(this.closed, this.waiting.length, this.slots, this.workerLimit)) {
        seat.release();
        this.dispatch();
        return;
      }
      const slot = this.start(seat);
      void this.run(slot, this.waiting.shift()!);
      this.dispatch();
    }, done);
  }

  // Stops the longest idle worker, once idle for the yield, while a pool waits for a seat
  private async yieldSeat(): Promise<void> {
    const yieldAfter = this.options.yieldMilliseconds ?? DEFAULT_YIELD_MILLISECONDS;
    const longest = longestIdle(this.slots, Date.now(), yieldAfter);
    if (longest === undefined || !(await this.options.seats!.wanted().catch(() => false))) {
      return;
    }
    if (!longest.busy && longest.stopped === undefined) {
      this.stop(longest, new RpcError(Code.CANCELLED, 'the worker gave its seat to another pool'));
    }
  }

  private start(seat?: Seat): Slot {
    const assets = this.assets;
    const worker = this.options.spawn(assets);
    const client = new Client(worker.port);
    const interrupt = newInterrupt(this.interrupts);
    const slot = newSlot(worker, assets, client, interrupt, seat);
    if (seat !== undefined && this.seatCheck === undefined) {
      this.seatCheck = setInterval(() => void this.yieldSeat(), SEAT_CHECK_MILLISECONDS);
    }
    const { packages, libraries, rLibraries } = this.options;
    const start = (files: readonly PackageFile[] | undefined, attached?: readonly RLibrary[]) =>
      client.unary(START_RUNTIME_WORKER, startRequest(assets, interrupt, files, attached));
    // run(), which a new worker always gets a call for, stops it if Start fails
    slot.started = untilStopped(slot, libraries === undefined && rLibraries === undefined ? start(packages) : Promise.all([
      libraries === undefined ? packages : libraries.then((own) => [...own, ...(packages ?? [])], () => packages),
      rLibraries?.catch(() => undefined),
    ]).then(([files, attached]) => (slot.stopped === undefined ? start(files, attached) : Promise.reject(slot.stopped))));
    slot.started.then(() => (slot.ready = true), () => {});
    void worker.exited.then((message) => this.stop(slot, new RpcError(Code.INTERNAL, `the runtime worker stopped: ${message}`)));
    this.slots.push(slot);
    return slot;
  }

  // Terminates the worker, unless it has stopped, failing its call with `reason`
  private stop(slot: Slot, reason: RpcError): void {
    if (slot.stopped !== undefined) {
      return;
    }
    slot.stopped = reason;
    this.slots.splice(this.slots.indexOf(slot), 1);
    slot.worker.terminate();
    slot.client.close();
    slot.seat?.release();
    if (this.slots.length === 0 && this.seatCheck !== undefined) {
      clearInterval(this.seatCheck);
      this.seatCheck = undefined;
    }
    slot.onStop.forEach((onStop) => onStop(reason));
    slot.onStop.clear();
    this.dispatch();
  }

  private async run(slot: Slot, call: Call): Promise<void> {
    // A new worker's start, which takes seconds and, while many tabs load, minutes, is waiting too
    if (!slot.ready && !call.waits) {
      startWaiting(call);
    }
    try {
      await slot.started;
    } catch (err) {
      // Start failed, rather than the worker stopping: the call runs once more, first, in another
      const failed = startFailure(err, slot);
      if (failed === undefined || !this.runAgain(call, failed)) {
        call.reject(err);
      }
      this.stop(slot, stopReason(err));
      return;
    }
    stopWaiting(call);
    if (!call.signal.aborted) {
      markRunning(slot, call.method);
      const running = untilStopped(slot, this.send(slot, call));
      const interrupt = (): void => this.interrupt(slot, running);
      call.signal.addEventListener('abort', interrupt, { once: true });
      try {
        const answer = await running;
        slot.imported.add(call.imports);
        call.resolve(answer);
      } catch (err) {
        // Its runtime failed: the worker goes, and the call runs once more, first, in another
        const failed = runtimeFailure(err, slot);
        if (failed === undefined || !this.runAgain(call, failed)) {
          call.reject(err);
        }
        if (failed !== undefined) {
          this.stop(slot, failed);
        }
      } finally {
        call.signal.removeEventListener('abort', interrupt);
        slot.interrupting = false;
      }
    }
    if (slot.stopped === undefined && slot.assets !== this.assets) {
      this.stop(slot, new RpcError(Code.CANCELLED, 'the runtime moved to other assets'));
      return;
    }
    if (slot.stopped === undefined) {
      markIdle(slot, call.method);
      this.dispatch();
    }
  }

  // Puts a call whose worker's runtime failed first in the queue, unless it ran again before or was
  // cancelled, and says whether it did
  private runAgain(call: Call, failed: RpcError): boolean {
    if (!mayRunAgain(call)) {
      return false;
    }
    console.warn(`${failed.message}, so the brick runs again in another worker`);
    call.again = true;
    this.waiting.unshift(call);
    startWaiting(call);
    return true;
  }

  // The call in its worker, after giving it the brick's data files it lacks and removing the others
  private async send(slot: Slot, call: Call): Promise<unknown> {
    if (call.files !== undefined) {
      const put = dataFilesPut(slot.files, call.files);
      if (changesFiles(put)) {
        // Until the worker answers, it may or may not have them, so a failure leaves them to send or remove again
        markSending(slot.files, put);
        await slot.client.unary(PUT_DATA_FILES, putRequest(put));
        markSent(slot.files, put);
        // A call cancelled meanwhile has rejected, and its brick doesn't start
        if (call.signal.aborted) {
          return undefined;
        }
      }
    }
    return slot.client.unary(call.method, call.body);
  }

  // Asks the brick to stop, and terminates its worker if it hasn't within the grace, or at once
  // without a way to interrupt it
  private interrupt(slot: Slot, running: Promise<unknown>): void {
    const reason = new RpcError(Code.CANCELLED, 'the brick was cancelled');
    if (slot.interrupt === undefined) {
      this.stop(slot, reason);
      return;
    }
    slot.interrupting = true;
    interruptUntilEnded({ interrupt: slot.interrupt, client: slot.client }, running, this.grace, () => this.stop(slot, reason));
  }
}
