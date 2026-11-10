// The user's sign-in to each cloud drive the app offers, kept in the window and nowhere else, as
// the AI key is (assistant-key.ts): in sessionStorage for this tab's session, and in localStorage
// too, so the other tabs and the next visit have it, unless the provider's `remember` is off, as a
// git host's Remember may be. The monoserver gets only the access token, over Storage/DriveToken,
// and holds it in memory: as the window starts, as it renews the token, and once the user signs in
// again.
//
// The user signs in in a window of the drive's own, with OAuth 2.0 in the browser and no server of
// ours, since the single-user edition has none. Only a click may open the window, so signIn opens
// it at once, before anything it awaits, and sends it to the drive once the request is ready.
// OneDrive's and Dropbox's sign-ins give a code, which the window turns into tokens with PKCE, and
// a refresh token, which renews the access token before it expires. Google's gives the access token
// itself, for an hour, with no refresh token, so the user signs in again after it. The drive sends
// the sign-in's window back to the app's sign-in page (DRIVE_SIGN_IN_PAGE), which answers on a
// BroadcastChannel, and a sign-in left without an answer as the user comes back to the app is
// given up, so that the user can start it again at once.
//
// A drive whose folders the app sees only once the user picks them, as Google Drive's with
// `drive.file`, has a picker of its own, which a source from outside is read through.
//
// Where the user is signed in to dagboard.ai, a drive whose sign-in takes an account hint gets the
// session's email as one, so that the drive preselects that account. It goes to the drive's own
// authorization endpoint and nowhere else.
//
// The git hosts' one-click sign-ins are the same flow, as WindowSignIn over the hosts
// (host-tokens.ts): GitLab's with PKCE at its own token endpoint, and GitHub's through the account
// service's exchange, which holds the GitHub App's client secret. Their redirect URI is their own
// page's, GIT_SIGN_IN_PAGE, which answers on the same channel. A sign-in may ask for its own scope,
// as GitLab's does for reading only, and keeps the scope the host granted.
//
// Its parts are in drive-sign-in/ beside it: the sign-ins as stored (stored.ts) and what each holds
// (session.ts), the sign-in's request with PKCE (request.ts) and its tokens (tokens.ts), the
// sign-in's window and its answer on the channel (answer.ts), the renewals (renewal.ts) and the
// drives' pickers (picker.ts).

import { Code } from '@microquant/api-core';
import { DRIVE_NAMES, type DriveProvider } from '@microquant/contracts/storage';
import type { KeyStorage } from './assistant-key.ts';
import { FEATURES, waitForAnswer, type Answer, type SignInChannel, type SignInWindow } from './drive-sign-in/answer.ts';
import { failure, Unreachable } from './drive-sign-in/errors.ts';
import { pickerUrl, pickOf, type DrivePick } from './drive-sign-in/picker.ts';
import { dueRefresh, Renewals, renewIn, RENEW_RETRY_MS, type Timers } from './drive-sign-in/renewal.ts';
import { authorizeUrl, challenge, random, type DriveSignInConfig } from './drive-sign-in/request.ts';
import { accessOf, expiresAt, scopeOf, type Session } from './drive-sign-in/session.ts';
import { StoredSignIns, windowEvents } from './drive-sign-in/stored.ts';
import { requestTokens } from './drive-sign-in/tokens.ts';

export { SIGN_IN_GRACE_MS, SIGN_IN_WAIT_MS, type SignInChannel, type SignInWindow } from './drive-sign-in/answer.ts';
export type { DrivePick } from './drive-sign-in/picker.ts';
export { RENEW_BEFORE_MS, RENEW_RETRY_MS, type Timers } from './drive-sign-in/renewal.ts';
export type { DriveSignInConfig } from './drive-sign-in/request.ts';

/** What a sign-in is to: a cloud drive, or a git host. */
export interface SignInOptions<P extends string> {
  /** The providers the app offers, each with its sign-in. */
  providers: Readonly<Partial<Record<P, DriveSignInConfig>>>;
  /** Each provider's name, as a sentence says it. */
  names: Readonly<Record<P, string>>;
  /** The prefix of the storage keys the sign-ins are kept under, which each provider's id ends. */
  key: string;
  /** The name of the sign-in's window, which a second sign-in reuses. */
  window: string;
  /** The URL of the app's sign-in page, which each provider sends the user back to. */
  redirect: string;
  /**
   * The email of the user's dagboard.ai session, or undefined with none: a drive with a `hint`
   * gets it as one. By default, none.
   */
  account?: () => Promise<string | undefined>;
  /** Gives the monoserver the access token for a provider, or none: Storage/DriveToken for a drive. */
  give: (provider: P, token: string | undefined) => Promise<unknown>;
  /** Where the sign-ins are kept: by default, the window's sessionStorage and localStorage, which it hears the other tabs change. */
  storage?: KeyStorage;
  /**
   * Whether the sign-in to a provider is kept on the device too, for the other tabs and the next
   * visit, or for this tab's session only: by default, on the device.
   */
  remember?: (provider: P) => boolean;
  /** Opens the sign-in's window: by default, window.open. */
  open?: (url: string, target: string, features: string) => SignInWindow | null;
  /** Opens the channel the sign-in page answers on: by default, a BroadcastChannel. */
  channel?: (name: string) => SignInChannel;
  /** Calls the drives' token endpoints: by default, the global fetch. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** The time, in ms. Default: Date.now. */
  now?: () => number;
  /** Default: the global timers. */
  timers?: Timers;
  /**
   * What tells the window it got the focus back, or lost it, as `focus` and `blur` events: by
   * default, the window.
   */
  focus?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

export interface DriveSignInOptions extends Omit<SignInOptions<DriveProvider>, 'providers' | 'names' | 'key' | 'window'> {
  /** The drives the app offers, each with its sign-in. */
  drives: Readonly<Partial<Record<DriveProvider, DriveSignInConfig>>>;
}

const KEY = 'microquant.drive.';
// The name of the drives' sign-in's window, which a second sign-in reuses
const WINDOW = 'microquant-drive-sign-in';

/** The user's sign-ins to the providers `P`, kept in the window. */
export class WindowSignIn<P extends string> {
  /** The providers the app offers. */
  readonly providers: P[];
  /** Settles once the monoserver has the token of each provider the window kept a sign-in to, renewed where it had to be. */
  readonly ready: Promise<void>;
  private readonly configs: SignInOptions<P>['providers'];
  private readonly names: SignInOptions<P>['names'];
  private readonly windowName: string;
  private readonly redirect: string;
  private readonly give: SignInOptions<P>['give'];
  private readonly account?: SignInOptions<P>['account'];
  private readonly stored: StoredSignIns<P>;
  private readonly events?: KeyStorage['events'];
  private readonly openWindow: NonNullable<SignInOptions<P>['open']>;
  private readonly channel: NonNullable<SignInOptions<P>['channel']>;
  private readonly fetch: NonNullable<SignInOptions<P>['fetch']>;
  private readonly now: () => number;
  private readonly timers: Timers;
  private readonly focus?: SignInOptions<P>['focus'];
  private readonly renewals: Renewals<P>;
  private readonly renewing = new Map<P, Promise<void>>();
  // Each drive's sign-in under way, which another sign-in to the drive abandons
  private readonly waiting = new Map<P, () => void>();
  private readonly onStorage = (event: Event) => this.changedElsewhere(event as Event & { key: string | null; newValue: string | null });

  constructor(options: SignInOptions<P>) {
    this.configs = options.providers;
    this.providers = (Object.keys(options.providers) as P[]).filter((provider) => options.providers[provider] !== undefined);
    this.names = options.names;
    this.windowName = options.window;
    this.redirect = options.redirect;
    this.give = options.give;
    this.account = options.account;
    this.stored = new StoredSignIns(options.key, options.storage, options.remember ?? (() => true));
    this.events = options.storage ? options.storage.events : windowEvents();
    this.openWindow = options.open ?? ((url, target, features) => globalThis.open(url, target, features));
    this.channel = options.channel ?? ((name) => new BroadcastChannel(name));
    this.fetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.now = options.now ?? Date.now;
    this.timers = options.timers ?? { setTimeout: (run, ms) => globalThis.setTimeout(run, ms), clearTimeout: (timer) => globalThis.clearTimeout(timer as number) };
    this.focus = options.focus ?? windowEvents();
    this.renewals = new Renewals(this.timers, (drive) => void this.renew(drive), this.now);
    this.events?.addEventListener('storage', this.onStorage);
    this.ready = Promise.all(this.providers.filter((drive) => this.stored.read(drive) !== undefined).map((drive) => this.renew(drive))).then(() => {});
  }

  /** Whether the window keeps a sign-in to the drive, which may have expired. */
  signedIn(drive: P): boolean {
    return this.stored.read(drive) !== undefined;
  }

  /**
   * Opens the drive's sign-in in a window of its own, which only a click may do, and resolves with
   * whether the user signed in, once the monoserver has the token: false when the user refused,
   * closed the window or came back to the app without signing in, or started another sign-in to the
   * drive, or none came within SIGN_IN_WAIT_MS. Rejects with
   * FAILED_PRECONDITION where the app doesn't offer the drive or the browser blocked the window, and
   * with the drive's refusal. `scope` asks for other scopes than the sign-in's config.
   */
  signIn(drive: P, scope?: string): Promise<boolean> {
    const config = this.configs[drive];
    if (config === undefined) {
      return Promise.reject(failure(Code.FAILED_PRECONDITION, `This app doesn't offer ${this.names[drive]}`));
    }
    // At once, while the click's activation lasts
    const popup = this.openWindow('', this.windowName, FEATURES);
    if (popup === null) {
      return Promise.reject(failure(
        Code.FAILED_PRECONDITION, `The browser blocked the window to sign in to ${this.names[drive]}. Allow pop-ups for this site, and try again.`,
      ));
    }
    this.waiting.get(drive)?.();
    const state = random(16);
    return this.signInWith(drive, scope === undefined ? config : { ...config, scope }, popup, state, this.answer(drive, state));
  }

  /** The scopes of the sign-in the window keeps to the provider, space-separated, where it knows them. */
  scope(drive: P): string | undefined {
    return this.stored.read(drive)?.scope;
  }

  /** Whether the drive has a picker of its own. */
  picks(drive: P): boolean {
    return this.configs[drive]?.picker !== undefined;
  }

  /**
   * Opens the drive's own picker in a window of its own, which only a click may do, at the item
   * `item` when a link names one, and resolves with the folder the user picked, which the drive
   * lets the app read from then on, or undefined when they closed it or came back to the app
   * without picking one, or none came within SIGN_IN_WAIT_MS. Rejects with FAILED_PRECONDITION for
   * a drive without a picker, or where the browser blocked the window.
   */
  async pick(drive: P, item?: string): Promise<DrivePick | undefined> {
    const picker = this.configs[drive]?.picker;
    if (picker === undefined) {
      throw failure(Code.FAILED_PRECONDITION, `${this.names[drive]} has no picker in this app`);
    }
    const state = random(16);
    // At once, before the first await, while the click's activation lasts
    const popup = this.openWindow(pickerUrl(picker, this.redirect, state, item), this.windowName, FEATURES);
    if (popup === null) {
      throw failure(Code.FAILED_PRECONDITION, `The browser blocked the window to choose a folder in ${this.names[drive]}. Allow pop-ups for this site, and try again.`);
    }
    this.waiting.get(drive)?.();
    return pickOf(await this.answer(drive, state));
  }

  /**
   * Keeps this tab's sign-in to the provider on the device, or takes the device's copy away, as its
   * `remember` now says. This tab, and the others that have it, stay signed in.
   */
  rememberChanged(drive: P): void {
    this.stored.rememberChanged(drive);
  }

  /** Forgets the drive's sign-in, in every tab, and the monoserver's token. */
  async signOut(drive: P): Promise<void> {
    await this.keep(drive, undefined);
  }

  /**
   * Renews at once each sign-in whose renewal is due by the clock, as after the computer slept,
   * whose timers didn't count the sleep. Settles once the monoserver has their tokens.
   */
  async wake(): Promise<void> {
    await Promise.all(this.renewals.due().map((drive) => this.renew(drive)));
  }

  /** Stops renewing the tokens and following the other tabs. */
  close(): void {
    this.renewals.stop();
    this.events?.removeEventListener('storage', this.onStorage);
    this.waiting.forEach((abandon) => abandon());
  }

  private async signInWith(
    drive: P, config: DriveSignInConfig, popup: SignInWindow, state: string, answering: Promise<Answer | undefined>,
  ): Promise<boolean> {
    const verifier = config.token === undefined ? undefined : random(48);
    const email = config.hint === undefined ? undefined : await this.accountEmail();
    const codeChallenge = verifier === undefined ? undefined : await challenge(verifier);
    popup.location.replace(authorizeUrl(config, this.redirect, state, codeChallenge, email));
    const answer = await answering;
    if (answer === undefined || answer.error === 'access_denied') {
      return false;
    }
    if (answer.error !== undefined) {
      throw failure(Code.PERMISSION_DENIED, `${this.names[drive]} didn't sign you in: ${answer.error_description || answer.error}`);
    }
    let session: Session;
    if (verifier !== undefined) {
      session = await this.tokens(drive, config, {
        grant_type: 'authorization_code', code: answer.code ?? '', redirect_uri: this.redirect, code_verifier: verifier,
      }, config.scope).catch((err: unknown) => {
        throw err instanceof Unreachable ? failure(Code.UNAVAILABLE, err.message) : err;
      });
    } else if (answer.access_token) {
      session = { access: answer.access_token, expires: expiresAt(this.now(), answer.expires_in), ...scopeOf(answer.scope ?? config.scope) };
    } else {
      throw failure(Code.PERMISSION_DENIED, `${this.names[drive]} gave the app no access token`);
    }
    await this.keep(drive, session);
    return true;
  }

  // The email of the user's dagboard.ai session, or undefined where there's none or it can't be read now
  private async accountEmail(): Promise<string | undefined> {
    try {
      return (await this.account?.()) || undefined;
    } catch {
      return undefined;
    }
  }

  // The sign-in page's answer with `state`, listened for at once, or undefined once the sign-in is abandoned
  private answer(drive: P, state: string): Promise<Answer | undefined> {
    return waitForAnswer({ channel: this.channel, timers: this.timers, focus: this.focus, waiting: this.waiting }, drive, state);
  }

  // The tokens the drive's token endpoint answers `fields` with, or else `scope`'s
  private tokens(drive: P, config: DriveSignInConfig, fields: Record<string, string>, scope?: string): Promise<Session> {
    return requestTokens({ fetch: this.fetch, name: this.names[drive], expiry: (seconds) => expiresAt(this.now(), seconds) }, config, fields, scope);
  }

  // Keeps the sign-in, in this tab and, where the provider's remember is on, on the device, or
  // forgets it, renews it before it expires, and gives the monoserver its token
  private async keep(drive: P, session: Session | undefined): Promise<void> {
    this.stored.write(drive, session);
    this.schedule(drive, session);
    await this.give(drive, accessOf(session, this.now()));
  }

  // Gives the monoserver the kept token, renewed first where it expires soon and the drive gave a
  // refresh token, one renewal of a drive's at a time
  private renew(drive: P): Promise<void> {
    const under = this.renewing.get(drive);
    if (under !== undefined) {
      return under;
    }
    const renewing = this.renewNow(drive).catch((err: unknown) => {
      console.error(`The app couldn't give the monoserver its sign-in to ${this.names[drive]}`, err);
    }).finally(() => this.renewing.delete(drive));
    this.renewing.set(drive, renewing);
    return renewing;
  }

  private async renewNow(drive: P): Promise<void> {
    const session = this.stored.read(drive);
    const config = this.configs[drive];
    if (session === undefined || config === undefined) {
      this.schedule(drive, undefined);
      await this.give(drive, undefined);
      return;
    }
    const refresh = dueRefresh(session, config, this.now());
    if (refresh === undefined) {
      this.schedule(drive, session);
      await this.give(drive, accessOf(session, this.now()));
      return;
    }
    try {
      await this.keep(drive, await this.tokens(drive, config, { grant_type: 'refresh_token', refresh_token: refresh, ...config.refreshFields }, session.scope));
    } catch (err) {
      if (!(err instanceof Unreachable)) {
        // The drive refused the refresh token: the user signs in again, unless another tab renewed it meanwhile
        const renewed = this.stored.onDevice(drive);
        if (renewed !== undefined && renewed.refresh !== session.refresh) {
          this.stored.adopt(drive, renewed);
          this.schedule(drive, renewed);
          await this.give(drive, accessOf(renewed, this.now()));
          return;
        }
        await this.keep(drive, undefined);
        return;
      }
      this.renewals.later(drive, RENEW_RETRY_MS);
      await this.give(drive, accessOf(session, this.now()));
    }
  }

  // Renews the sign-in before it expires, where the drive gave a refresh token
  private schedule(drive: P, session: Session | undefined): void {
    this.renewals.later(drive, renewIn(session, this.configs[drive], this.now()));
  }

  // Another tab signed in, renewed the token or signed out, or the site's data was cleared. A
  // sign-in taken off the device as its remember was turned off stays in the tabs that have it
  private changedElsewhere({ key, newValue }: { key: string | null; newValue: string | null }): void {
    for (const drive of this.providers.filter((provider) => this.stored.isAbout(key, provider))) {
      if (this.stored.follow(drive, key, newValue)) {
        void this.renew(drive);
      }
    }
  }
}

/** The user's sign-ins to the cloud drives. */
export class WindowDriveSignIn extends WindowSignIn<DriveProvider> {
  constructor({ drives, ...options }: DriveSignInOptions) {
    super({ ...options, providers: drives, names: DRIVE_NAMES, key: KEY, window: WINDOW });
  }

  /** The drives the app offers. */
  get drives(): DriveProvider[] {
    return this.providers;
  }
}
