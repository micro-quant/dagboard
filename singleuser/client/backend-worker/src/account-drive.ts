// The subscriber's dagboard.ai account as a place to keep the workspace, from the
// window. Its sign-in is the account's, which the app keeps (AccountSignIn), so the window gives the
// monoserver the subscriber's Firebase ID token over Storage/DriveToken, as it gives a drive's
// access token: once the subscriber signs in from Your data, and again five minutes before each
// token expires, renewed. Free use calls nothing: where the browser remembers a session, the window
// asks the monoserver at start whether the workspace is kept in the account, and gets a token only
// then, or once the user chooses the account. Signing out forgets the token, and the workspace
// stays in this browser.

import { ACCOUNT_DRIVE, STORAGE_STATUS, type StorageStatus, type StorageStatusRequest } from '@microquant/contracts/storage';
import { RENEW_BEFORE_MS, RENEW_RETRY_MS, type Timers } from './drive-sign-in.ts';
import type { Gateway } from './gateway.ts';

/** The app's sign-in to the subscriber's account, which the window's account drive uses. */
export interface AccountSignIn {
  /** Whether this browser remembers a session, which may have ended, with no request. */
  signedIn(): boolean;
  /**
   * From a click: resolves with whether the subscriber is signed in, with a verified email, or
   * takes them where they sign in, and resolves with false.
   */
  signIn(): Promise<boolean>;
  /** Signs out of the account, in this browser. */
  signOut(): Promise<void>;
  /** The session's ID token, renewed first with `force`, or none without a session. */
  token(force?: boolean): Promise<string | undefined>;
  /** Calls `listener` once this browser signs in or out, in any tab. Returns the stop. */
  onChange(listener: () => void): () => void;
}

export interface AccountDriveOptions {
  signIn: AccountSignIn;
  /** Gives the monoserver the ID token, or none: Storage/DriveToken. */
  give: (token: string | undefined) => Promise<unknown>;
  /** Whether the workspace is kept in a folder in the account, as the monoserver says. */
  kept: () => Promise<boolean>;
  /** The time, in ms. Default: Date.now. */
  now?: () => number;
  /** Default: the global timers. */
  timers?: Timers;
}

/** How long an ID token lasts where the window can't read its expiry: Firebase's last an hour. */
const TOKEN_LASTS_MS = 60 * 60_000;
/** How long the storage port's status waits for the token as the window starts, in ms. */
const READY_WAIT_MS = 10_000;

export class WindowAccountDrive {
  /** Settles once the monoserver has the token, where the workspace is kept in the account and the browser remembers a session. */
  readonly ready: Promise<void>;
  private readonly account: AccountSignIn;
  private readonly give: AccountDriveOptions['give'];
  private readonly now: () => number;
  private readonly timers: Timers;
  private readonly unlisten: () => void;
  // Whether the window gives the monoserver the token: once the account is used
  private used = false;
  // Whether the monoserver has a token, as the window last gave it
  private given = false;
  private renewal: unknown;
  private renewing?: Promise<void>;
  private closed = false;

  constructor({ signIn, give, kept, now = Date.now, timers }: AccountDriveOptions) {
    this.account = signIn;
    this.give = give;
    this.now = now;
    this.timers = timers ?? { setTimeout: (run, ms) => globalThis.setTimeout(run, ms), clearTimeout: (timer) => globalThis.clearTimeout(timer as number) };
    this.unlisten = signIn.onChange(() => {
      if (this.used) {
        void this.renew();
      }
    });
    this.ready = signIn.signedIn()
      ? kept().then((inAccount) => (inAccount ? this.use() : undefined), (err: unknown) => {
        console.error("The app couldn't tell whether the workspace is kept in your dagboard.ai account", err);
      })
      : Promise.resolve();
  }

  /**
   * Settles once `ready` has, or after READY_WAIT_MS, whichever is first: the storage port's status
   * waits for it, so that a workspace kept in the account isn't shown as signed out while the
   * window gets its token.
   */
  whenReady(): Promise<void> {
    let timer: unknown;
    const later = new Promise<void>((done) => {
      timer = this.timers.setTimeout(done, READY_WAIT_MS);
    });
    return Promise.race([this.ready, later]).finally(() => this.timers.clearTimeout(timer));
  }

  /** Whether this browser remembers a session, which may have ended. */
  signedIn(): boolean {
    return this.account.signedIn();
  }

  /**
   * From a click: signs in, or takes the user where they sign in, and resolves with whether the
   * monoserver has the token now.
   */
  async signIn(): Promise<boolean> {
    if (!(await this.account.signIn())) {
      return false;
    }
    this.used = true;
    await this.renew(true);
    return this.given;
  }

  /** Signs out of the account, and forgets the monoserver's token. */
  async signOut(): Promise<void> {
    await this.account.signOut();
    this.later(undefined);
    this.given = false;
    await this.give(undefined);
  }

  /** Gives the monoserver the token from now on, where the browser remembers a session: as the workspace is kept in the account, or the user chooses it. */
  use(): Promise<void> {
    if (!this.used) {
      this.used = true;
      void this.renew();
    }
    return this.renewing ?? Promise.resolve();
  }

  /** Stops renewing the token and following the sign-in. */
  close(): void {
    this.closed = true;
    this.unlisten();
    this.later(undefined);
  }

  // Gives the monoserver the session's token, one renewal at a time, with none where there's no session
  private renew(force = false): Promise<void> {
    const after = this.renewing ?? Promise.resolve();
    const renewing = after.then(() => this.renewNow(force)).finally(() => {
      if (this.renewing === renewing) {
        this.renewing = undefined;
      }
    });
    this.renewing = renewing;
    return renewing;
  }

  private async renewNow(force: boolean): Promise<void> {
    let token: string | undefined;
    try {
      token = this.account.signedIn() ? await this.account.token(force) : undefined;
    } catch (err) {
      // Firebase couldn't be reached: the monoserver keeps the token it has, and the window tries again later
      console.error("The app couldn't renew your sign-in to your dagboard.ai account", err);
      this.later(RENEW_RETRY_MS);
      return;
    }
    this.later(token === undefined ? undefined : Math.max(0, expiry(token, this.now()) - RENEW_BEFORE_MS - this.now()));
    this.given = token !== undefined;
    await this.give(token).catch((err: unknown) => {
      console.error("The app couldn't give the monoserver its sign-in to your dagboard.ai account", err);
    });
  }

  private later(ms: number | undefined): void {
    this.timers.clearTimeout(this.renewal);
    this.renewal = undefined;
    if (ms !== undefined && !this.closed) {
      this.renewal = this.timers.setTimeout(() => void this.renew(true), ms);
    }
  }
}

/** When an ID token expires, in ms, from its `exp`, or an hour from `now` where it has none the window can read. */
export function expiry(token: string, now: number): number {
  try {
    const payload = token.split('.')[1] ?? '';
    const { exp } = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/'))) as { exp?: unknown };
    if (typeof exp === 'number' && Number.isFinite(exp)) {
      return exp * 1000;
    }
  } catch {
    // Not a JWT the window can read
  }
  return now + TOKEN_LASTS_MS;
}

/** The account drive over the monoserver behind `gateway`, which asks it whether the workspace is kept in the account. */
export function windowAccountDrive(
  gateway: Gateway, signIn: AccountSignIn, give: AccountDriveOptions['give'], options: Pick<AccountDriveOptions, 'now' | 'timers'> = {},
): WindowAccountDrive {
  return new WindowAccountDrive({
    signIn,
    give,
    kept: async () => {
      const status = await gateway.call<StorageStatus>(STORAGE_STATUS, {} satisfies StorageStatusRequest);
      return status.location === 'folder' && status.drive === ACCOUNT_DRIVE;
    },
    ...options,
  });
}
