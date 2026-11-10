// When the window renews a sign-in: a provider that gives a refresh token, with a token endpoint
// to renew it at, has its access token renewed RENEW_BEFORE_MS before it expires, so the
// monoserver never holds an expired one while the user works. Where the endpoint can't be reached,
// the window tries again RENEW_RETRY_MS later. A provider without a refresh token, as Google's,
// isn't renewed: the user signs in again once its token expires.

import type { DriveSignInConfig } from './request.ts';
import type { Session } from './session.ts';

/** What the port uses of the window's timers. */
export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

/** How long before the access token expires the window renews it, in ms. */
export const RENEW_BEFORE_MS = 5 * 60_000;
/** How long the window waits to try again when it couldn't reach the drive to renew the token, in ms. */
export const RENEW_RETRY_MS = 60_000;

/**
 * The refresh token to renew the sign-in with now, where it expires within RENEW_BEFORE_MS of
 * `now` and the provider has a token endpoint: undefined where it isn't renewed now.
 */
export function dueRefresh(session: Session, config: DriveSignInConfig, now: number): string | undefined {
  if (session.refresh === undefined || config.token === undefined || session.expires - now > RENEW_BEFORE_MS) {
    return undefined;
  }
  return session.refresh;
}

/**
 * How long from `now` the sign-in is renewed, in ms, at once where it's already due: undefined
 * where it isn't, with no sign-in, no refresh token or no token endpoint.
 */
export function renewIn(session: Session | undefined, config: DriveSignInConfig | undefined, now: number): number | undefined {
  if (session?.refresh === undefined || config?.token === undefined) {
    return undefined;
  }
  return Math.max(0, session.expires - RENEW_BEFORE_MS - now);
}

/**
 * Each provider's next renewal, one at a time, until they stop. A renewal keeps its time by the
 * clock too, since a browser's timers don't count the time the computer sleeps, and the tokens
 * expire by the clock: `due` takes the renewals whose time has come that a timer hasn't run yet.
 */
export class Renewals<P extends string> {
  private readonly timers: Timers;
  private readonly run: (provider: P) => void;
  private readonly now: () => number;
  private readonly pending = new Map<P, { timer: unknown; at: number }>();
  private stopped = false;

  constructor(timers: Timers, run: (provider: P) => void, now: () => number = Date.now) {
    this.timers = timers;
    this.run = run;
    this.now = now;
  }

  /** Renews the provider's sign-in `ms` from now, in place of the renewal it had, or never with undefined. */
  later(drive: P, ms: number | undefined): void {
    this.timers.clearTimeout(this.pending.get(drive)?.timer);
    this.pending.delete(drive);
    if (ms !== undefined && !this.stopped) {
      const timer = this.timers.setTimeout(() => {
        this.pending.delete(drive);
        this.run(drive);
      }, ms);
      this.pending.set(drive, { timer, at: this.now() + ms });
    }
  }

  /** The providers whose renewal's time has come by the clock, which no longer wait for their timers: the caller renews them. */
  due(): P[] {
    const now = this.now();
    const due = [...this.pending].filter(([, { at }]) => at <= now).map(([drive]) => drive);
    due.forEach((drive) => this.later(drive, undefined));
    return due;
  }

  /** Cancels every renewal, and schedules none from then on. */
  stop(): void {
    this.stopped = true;
    this.pending.forEach(({ timer }) => this.timers.clearTimeout(timer));
    this.pending.clear();
  }
}
