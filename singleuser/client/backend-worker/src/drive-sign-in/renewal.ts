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

/** Each provider's next renewal, one at a time, until they stop. */
export class Renewals<P extends string> {
  private readonly timers: Timers;
  private readonly run: (provider: P) => void;
  private readonly pending = new Map<P, unknown>();
  private stopped = false;

  constructor(timers: Timers, run: (provider: P) => void) {
    this.timers = timers;
    this.run = run;
  }

  /** Renews the provider's sign-in `ms` from now, in place of the renewal it had, or never with undefined. */
  later(drive: P, ms: number | undefined): void {
    this.timers.clearTimeout(this.pending.get(drive));
    this.pending.delete(drive);
    if (ms !== undefined && !this.stopped) {
      this.pending.set(drive, this.timers.setTimeout(() => this.run(drive), ms));
    }
  }

  /** Cancels every renewal, and schedules none from then on. */
  stop(): void {
    this.stopped = true;
    this.pending.forEach((timer) => this.timers.clearTimeout(timer));
    this.pending.clear();
  }
}
