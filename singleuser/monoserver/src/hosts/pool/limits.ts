// The pool's limits: how many workers a device runs, how long a cancelled brick has to end, how
// often SIGINT is written again, and how long an idle worker keeps a seat another pool waits for.

/** How long a cancelled brick has to end after SIGINT before its worker is terminated. */
export const DEFAULT_GRACE_MILLISECONDS = 1_000;

/** How often SIGINT is written again while a cancelled brick runs on, since Pyodide can lose one. */
export const RESEND_MILLISECONDS = 100;

/** How long a worker is idle before it gives up its seat to a pool that waits for one. */
export const DEFAULT_YIELD_MILLISECONDS = 5_000;

/** How often a pool with idle workers checks whether a pool waits for a seat. */
export const SEAT_CHECK_MILLISECONDS = 1_000;

/**
 * The most workers for a device with `cores` logical cores: one less than the cores, which leaves
 * one to the page, at most 3, which fit 1.5 GB at about 401 MiB each, and at least 1.
 */
export const defaultWorkerLimit = (cores: number = globalThis.navigator?.hardwareConcurrency ?? 1): number =>
  Math.max(1, Math.min(cores - 1, 3));
