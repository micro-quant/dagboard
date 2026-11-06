// When a folder's driver syncs on its own, and the timers it schedules those syncs with: a test
// passes fake ones, and the app the global ones.

/** How long after a commit the tab syncs, and how often it syncs while it's shown. */
export const SYNC_AFTER_COMMIT = 1000;
export const SYNC_EVERY = 30_000;

/** The timers a driver schedules its syncs with. */
export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
  setInterval(run: () => void, ms: number): unknown;
  clearInterval(timer: unknown): void;
}

/** The global timers, a driver's default. */
export const TIMERS: Timers = {
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  setInterval: (run, ms) => setInterval(run, ms),
  clearInterval: (timer) => clearInterval(timer as ReturnType<typeof setInterval>),
};
