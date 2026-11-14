// The pool's workers and the calls that wait for them, which WorkerPool (../pool.ts) extends with
// the calls a runtime worker answers. It keeps the pool's state, its queue, its workers and its
// timers: it gives waiting calls workers in the order they came, as choice.ts decides, starts a
// worker on a seat where the pool has seats, and runs each call in its worker. A cancelled call's
// brick is interrupted, a call whose worker's runtime or Start failed runs once more in another,
// and a worker of other assets or libraries stops once its call ends. ../pool.ts's opening comment
// says how the pool behaves.

import { Client, Code, RpcError } from '@microquant/contracts/rpc';
import { START_RUNTIME_WORKER, type PackageFile, type RLibrary } from '@microquant/contracts/runtime-worker';
import type { BrickFile } from '../host.ts';
import type { Seat, WorkerSeats } from '../seats.ts';
import { startWaiting, stopWaiting, type Call } from './call.ts';
import { hasRoom, idleWorker, longestIdle, mayRunAgain, needsWorker, runtimeFailure, startFailure, stopReason } from './choice.ts';
import { putDataFiles } from './data-files.ts';
import { describePool } from './describe.ts';
import { interruptUntilEnded } from './interrupt.ts';
import { DEFAULT_GRACE_MILLISECONDS, DEFAULT_YIELD_MILLISECONDS, defaultWorkerLimit, SEAT_CHECK_MILLISECONDS } from './limits.ts';
import type { WorkerPoolOptions } from './options.ts';
import { markIdle, markRunning, newInterrupt, newSlot, startFiles, startRequest, untilStopped, type Slot } from './slot.ts';

export class WorkerScheduler {
  readonly workerLimit: number;
  protected readonly options: WorkerPoolOptions;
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
   * Has new workers start with the libraries the pool's `libraries` and `rLibraries` give now, as
   * after a default source moved to another commit, and terminates the workers that started with
   * others: the idle ones now, and each busy one once its call ends.
   */
  restart(): void {
    const reason = new RpcError(Code.CANCELLED, "the runtime's libraries changed");
    for (const slot of [...this.slots]) {
      if (slot.busy) {
        slot.retired = true;
      } else {
        this.stop(slot, reason);
      }
    }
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

  // A call that waits for a worker and runs in it, which WorkerPool makes of each of its methods
  protected async call(method: string, body: Call['body'], imports: string, signal: AbortSignal, files?: readonly BrickFile[], waiting?: (waits: boolean) => void): Promise<unknown> {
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
    const start = (files: readonly PackageFile[] | undefined, attached?: readonly RLibrary[]) =>
      client.unary(START_RUNTIME_WORKER, startRequest(assets, interrupt, files, attached));
    const waits = startFiles(this.options);
    // run(), which a new worker always gets a call for, stops it if Start fails
    slot.started = untilStopped(slot, waits === undefined ? start(this.options.packages) : waits.then(
      ([files, attached]) => (slot.stopped === undefined ? start(files, attached) : Promise.reject(slot.stopped)),
    ));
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
    if (slot.stopped === undefined && slot.retired === true) {
      this.stop(slot, new RpcError(Code.CANCELLED, "the runtime's libraries changed"));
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
    const putting = call.files === undefined ? undefined : putDataFiles(slot.client, slot.files, call.files);
    if (putting !== undefined) {
      await putting;
      // A call cancelled meanwhile has rejected, and its brick doesn't start
      if (call.signal.aborted) {
        return undefined;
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
