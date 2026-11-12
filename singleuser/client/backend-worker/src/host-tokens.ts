// The user's own tokens for the git hosts the workspace is pushed to, one per host, kept as
// the AI key is (assistant-key.ts): in sessionStorage for this tab's session, and in localStorage
// too while that host's "Remember on this device" is on, which is the default. backend-worker adds
// the repo's host's token to the metadata of PushRepo alone, and the monoserver sends it to the host
// and keeps no copy, so it is never in IndexedDB, a bundle, a folder, a Python worker or a log.
// Each host's Remember is kept in localStorage. Where the workspace can be kept in a repo on the
// host, the monoserver holds the token in memory too, which `give` hands it as the tab
// starts and as the token is set, removed or changed in another tab.
//
// Where the app offers it, the user connects a host with one click instead: a sign-in in
// a window of the host's own, as the drives' (drive-sign-in.ts), whose token, kept as a pasted one
// is, on the device only while the host's Remember is on, and renewed before it expires,
// replaces a pasted one, as a token pasted then replaces the sign-in. GitLab's sign-in asks for read_api alone where the token only reads a private source.
//
// A git server the user names by its URL has a token of its own too, by the server's
// origin, kept and handed on as a host's is, which only the syncs of a repo there send. It has no
// one-click sign-in. The servers with a token are the ones whose Remember the settings name.
//
// A repo may have a token of its own too, on GitHub, GitLab or a git server by its URL: a git
// source's, or the one the workspace is kept in. Every call to that repo sends it in place of the
// host's, and no call to another repo does, so that a token made for one repo, as a fine-grained
// token that reaches one owner's repos alone, doesn't replace the host's. It's always pasted: a
// host's one-click sign-in stays the host's. The repos' tokens are kept together, by repo, in one
// item, in the session and, for a repo whose Remember is on, on the device, and handed to the
// monoserver as the host's are, with the repo's path. A repo's Remember is the host's until the
// user sets its own.

import {
  Code, type GitAccess, type GitHost, type HostSignIn, type HostTokens, type HostTokenStatus, type HostTokenUpdate, type RepoHost, type TokenRepo,
} from '@microquant/api-core';
import { HOST_TOKEN_METADATA } from '@microquant/contracts/bundles';
import type { KeyStorage } from './assistant-key.ts';
import { WindowSignIn, type DriveSignInConfig, type SignInOptions } from './drive-sign-in.ts';
import { checkHost, failure, HOST_NAMES, HOSTS, isHosted } from './host-tokens/hosts.ts';
import { clearedKey, REPO_SETTINGS, SETTINGS, SOURCE_CLEARED, SOURCES, tokenKey } from './host-tokens/keys.ts';
import { keptHosts, readSettings, remembers } from './host-tokens/settings.ts';
import { keepSources, readRepoSettings, readSources, remembersRepo, repoKey, repoOfKey, sourcesOf } from './host-tokens/sources.ts';
import { forget, tokenOf, windowEvents, windowStorage } from './host-tokens/stored.ts';

// Each host's one-click sign-in, under this prefix and the host, and its window's name
const SIGN_IN_KEY = 'microquant.git.sign-in.';
const SIGN_IN_WINDOW = 'microquant-git-sign-in';

/** Hands the monoserver the host's token, or none once it's removed, or with `path`, the own token of that repo there. */
export type GiveToken = (host: RepoHost, token: string | undefined, path?: string) => Promise<unknown>;

/** A host's one-click sign-in: the drives' config, with the page where the user picks the repos it reaches, and the scopes each use asks for. */
export interface GitSignInConfig extends DriveSignInConfig {
  /** Where the user picks the repos the app reaches, as a GitHub App's installation page. */
  install?: string;
  /** The scopes to read and to write, where the host scopes its tokens: by default, the config's scope for both. */
  scopes?: Readonly<Record<GitAccess, string>>;
}

/** The hosts' one-click sign-ins, and the app's sign-in page they send the user back to, with the window's means, as the drives' are. */
export interface GitSignInOptions extends Omit<SignInOptions<GitHost>, 'providers' | 'names' | 'key' | 'window' | 'give' | 'storage' | 'account'> {
  hosts: Readonly<Partial<Record<GitHost, GitSignInConfig>>>;
}

export class WindowHostTokens implements HostTokens {
  /** The hosts the user may connect with one click, where the app offers any. */
  readonly signIns?: readonly HostSignIn[];
  private readonly storage?: KeyStorage;
  private readonly events?: KeyStorage['events'];
  private readonly give?: GiveToken;
  private readonly configs?: GitSignInOptions['hosts'];
  private readonly oauth?: WindowSignIn<GitHost>;
  // The token each host's sign-in gave last, which comes before a pasted one: none once it expired or was forgotten
  private readonly signedIn = new Map<GitHost, string | undefined>();
  private readonly onStorage = (event: Event) => this.changedElsewhere(event as Event & { key: string | null; newValue: string | null });

  /**
   * Keeps the tokens in `storage`, or else in the window's sessionStorage and localStorage, and
   * hands each to the monoserver with `give`, where it keeps the workspace in a repo on its host,
   * with the one-click sign-in of each host that `signIns` offers.
   */
  constructor(storage?: KeyStorage, give?: GiveToken, signIns?: GitSignInOptions) {
    this.storage = storage;
    this.give = give;
    this.events = storage ? storage.events : windowEvents();
    this.events?.addEventListener('storage', this.onStorage);
    const stores = this.stores();
    for (const host of keptHosts(stores)) {
      const token = stores && tokenOf(stores, host);
      if (token !== undefined) {
        this.hand(host);
      }
    }
    for (const key of Object.keys(stores === undefined ? {} : sourcesOf(stores))) {
      this.handSource(key);
    }
    if (signIns !== undefined) {
      const { hosts, ...means } = signIns;
      this.configs = hosts;
      this.oauth = new WindowSignIn<GitHost>({
        ...means, providers: hosts, names: HOST_NAMES, key: SIGN_IN_KEY, window: SIGN_IN_WINDOW, ...(storage !== undefined && { storage }),
        remember: (host) => {
          const stores = this.stores();
          return stores === undefined || remembers(stores.local, host);
        },
        give: async (host, token) => {
          this.signedIn.set(host, token);
          this.hand(host);
        },
      });
      this.signIns = this.oauth.providers.map((host) => ({ host, ...(hosts[host]?.install !== undefined && { install: hosts[host].install }) }));
    }
  }

  async status(host: RepoHost): Promise<HostTokenStatus> {
    checkHost(host);
    const storage = this.stores();
    const connected = this.connected(host);
    return {
      set: (storage !== undefined && tokenOf(storage, host) !== undefined) || connected !== undefined,
      remember: storage === undefined || remembers(storage.local, host),
      ...(connected !== undefined && { connected }),
    };
  }

  /**
   * Opens the host's sign-in, which only a click may do, so at once, and resolves with the new
   * status once the window keeps its token, which replaces a pasted one, or undefined when the user
   * refused or closed the window.
   */
  async signIn(host: GitHost, access: GitAccess): Promise<HostTokenStatus | undefined> {
    checkHost(host);
    const config = this.configs?.[host];
    if (this.oauth === undefined || config === undefined) {
      throw failure(Code.FAILED_PRECONDITION, `This app doesn't connect ${HOST_NAMES[host]} with one click`);
    }
    if (!(await this.oauth.signIn(host, config.scopes?.[access]))) {
      return undefined;
    }
    const storage = this.stores();
    if (storage !== undefined && tokenOf(storage, host) !== undefined) {
      forget(storage, host);
    }
    this.hand(host);
    return this.status(host);
  }

  async set(host: RepoHost, { token, remember }: HostTokenUpdate): Promise<HostTokenStatus> {
    checkHost(host);
    if (token !== undefined && token.trim() === '') {
      throw failure(Code.INVALID_ARGUMENT, `The token for ${host} is empty`);
    }
    const storage = this.stores();
    if (storage === undefined) {
      throw failure(Code.FAILED_PRECONDITION, `The browser doesn't let the app keep your token for ${host}. Allow this site to store data, and try again.`);
    }
    const remembered = remember ?? remembers(storage.local, host);
    const kept = token?.trim() ?? tokenOf(storage, host);
    try {
      storage.local.setItem(SETTINGS, JSON.stringify({ ...readSettings(storage.local), [host]: { remember: remembered } }));
      if (kept !== undefined) {
        storage.session.setItem(tokenKey(host), kept);
      }
      if (kept !== undefined && remembered) {
        storage.local.setItem(tokenKey(host), kept);
      } else {
        storage.local.removeItem(tokenKey(host));
      }
      if (remember !== undefined) {
        keepSources(storage, sourcesOf(storage));
      }
    } catch {
      throw failure(Code.FAILED_PRECONDITION, `The browser didn't let the app keep your token for ${host}. Allow this site to store data, and try again.`);
    }
    if (remember !== undefined && isHosted(host)) {
      // The sign-in follows Remember, as the pasted token does
      this.oauth?.rememberChanged(host);
    }
    if (token !== undefined) {
      // A token pasted replaces the sign-in, whose end hands the monoserver this one
      if (isHosted(host) && this.oauth?.signedIn(host)) {
        await this.oauth.signOut(host);
      }
      this.hand(host);
    }
    return this.status(host);
  }

  async clear(host: RepoHost): Promise<void> {
    checkHost(host);
    const storage = this.stores();
    if (storage === undefined) {
      return;
    }
    forget(storage, host);
    if (isHosted(host)) {
      await this.oauth?.signOut(host);
    }
    this.hand(host);
  }

  /**
   * Keeps `token` as the own token of a private source's repo on GitHub or GitLab, apart from the
   * host's, or forgets the repo's with undefined. It's kept on the device while the repo's Remember is on.
   */
  async setSource(repo: { host: GitHost; path: string }, token: string | undefined): Promise<void> {
    if (!isHosted(repo.host)) {
      throw failure(Code.INVALID_ARGUMENT, `The app keeps a source's own token for a repo on GitHub or GitLab, not ${JSON.stringify(`${repo.host}/${repo.path}`)}`);
    }
    if (token === undefined) {
      await this.clearRepo(repo);
    } else {
      await this.setRepo(repo, { token });
    }
  }

  async repoStatus(repo: TokenRepo): Promise<HostTokenStatus> {
    const key = repoKey(repo);
    const storage = this.stores();
    return {
      set: storage !== undefined && sourcesOf(storage)[key] !== undefined,
      remember: storage === undefined || remembersRepo(storage.local, key),
    };
  }

  async setRepo(repo: TokenRepo, { token, remember }: HostTokenUpdate): Promise<HostTokenStatus> {
    const key = repoKey(repo);
    if (token !== undefined && token.trim() === '') {
      throw failure(Code.INVALID_ARGUMENT, `The token for ${key} is empty`);
    }
    const storage = this.stores();
    if (storage === undefined) {
      throw failure(Code.FAILED_PRECONDITION, `The browser doesn't let the app keep your token for ${repo.host}. Allow this site to store data, and try again.`);
    }
    try {
      if (remember !== undefined) {
        storage.local.setItem(REPO_SETTINGS, JSON.stringify({ ...readRepoSettings(storage.local), [key]: remember }));
      }
      const sources = sourcesOf(storage);
      keepSources(storage, token === undefined ? sources : { ...sources, [key]: token.trim() });
    } catch {
      throw failure(Code.FAILED_PRECONDITION, `The browser didn't let the app keep your token for ${repo.host}. Allow this site to store data, and try again.`);
    }
    if (token !== undefined) {
      this.handSource(key);
    }
    return this.repoStatus(repo);
  }

  async clearRepo(repo: TokenRepo): Promise<void> {
    const key = repoKey(repo);
    const storage = this.stores();
    if (storage === undefined) {
      return;
    }
    const others = Object.fromEntries(Object.entries(sourcesOf(storage)).filter(([kept]) => kept !== key));
    try {
      keepSources(storage, others);
      // The other tabs drop their session's copy as they hear the mark, as a host's cleared token
      storage.local.setItem(SOURCE_CLEARED, key);
      storage.local.removeItem(SOURCE_CLEARED);
    } catch {
      throw failure(Code.FAILED_PRECONDITION, `The browser didn't let the app forget your token for ${repo.host}. Allow this site to store data, and try again.`);
    }
    this.handSource(key);
  }

  /**
   * The metadata that carries the token of a call to the host to the monoserver: with `path`, the
   * repo's own, where the window keeps one, and else the host's, or none without either.
   */
  metadata(host: GitHost, path?: string): Record<string, string> {
    const storage = this.stores();
    let own: string | undefined;
    if (path !== undefined && storage !== undefined) {
      try {
        own = sourcesOf(storage)[repoKey({ host, path })];
      } catch {
        // A path the app keeps no token for has none of its own
      }
    }
    const token = own ?? (HOSTS.includes(host) ? this.current(host) : undefined);
    return token === undefined ? {} : { [HOST_TOKEN_METADATA]: token };
  }

  /** Renews at once each one-click sign-in whose renewal is due by the clock, as after the computer slept. */
  wake(): Promise<void> {
    return this.oauth?.wake() ?? Promise.resolve();
  }

  /** Stops following the other tabs, and renewing the sign-ins. */
  close(): void {
    this.events?.removeEventListener('storage', this.onStorage);
    this.oauth?.close();
  }

  // What the sign-in's token may do, where the window keeps one
  private connected(host: RepoHost): GitAccess | undefined {
    if (!isHosted(host) || this.oauth?.signedIn(host) !== true) {
      return undefined;
    }
    const scopes = this.configs?.[host]?.scopes;
    return scopes === undefined || (this.oauth.scope(host) ?? '').split(' ').includes(scopes.write) ? 'write' : 'read';
  }

  // The token the monoserver gets: the sign-in's, or else the one pasted
  private current(host: RepoHost): string | undefined {
    const storage = this.stores();
    return (isHosted(host) ? this.signedIn.get(host) : undefined) ?? (storage === undefined ? undefined : tokenOf(storage, host));
  }

  // Another tab set a token it remembers, or cleared one: heard as its cleared mark is set, not as it's removed
  private changedElsewhere({ key, newValue }: { key: string | null; newValue: string | null }): void {
    const storage = this.stores();
    if (storage !== undefined && (key === SOURCES || key === null)) {
      this.sourcesElsewhere(storage, key === null ? undefined : newValue);
    }
    if (storage !== undefined && key === SOURCE_CLEARED && newValue !== null) {
      const sources = readSources(storage.session.getItem(SOURCES));
      if (newValue in sources) {
        delete sources[newValue];
        storage.session.setItem(SOURCES, JSON.stringify(sources));
        this.handSource(newValue);
      }
    }
    for (const host of keptHosts(storage)) {
      if (key === tokenKey(host) && newValue !== null) {
        storage?.session.setItem(tokenKey(host), newValue);
        this.hand(host);
      } else if ((key === clearedKey(host) && newValue !== null) || key === null) {
        storage?.session.removeItem(tokenKey(host));
        this.hand(host);
      }
    }
  }

  // The monoserver's copy, which a failed call leaves as it was
  private hand(host: RepoHost): void {
    this.give?.(host, this.current(host)).catch(() => {});
  }

  // The monoserver's copy of a repo's own token, by its key
  private handSource(key: string): void {
    const storage = this.stores();
    const repo = repoOfKey(key);
    if (repo === undefined) {
      return;
    }
    const token = storage === undefined ? undefined : sourcesOf(storage)[key];
    this.give?.(repo.host, token, repo.path).catch(() => {});
  }

  // Another tab changed the repos' tokens on the device, or the site's data was cleared (undefined):
  // this tab's session takes the device's, and keeps its own of the repos whose Remember is off
  private sourcesElsewhere(storage: KeyStorage, device: string | null | undefined): void {
    const before = readSources(storage.session.getItem(SOURCES));
    const own = Object.entries(before).filter(([key]) => !remembersRepo(storage.local, key));
    const after: Record<string, string> = device === undefined ? {} : { ...Object.fromEntries(own), ...readSources(device) };
    storage.session.setItem(SOURCES, JSON.stringify(after));
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (before[key] !== after[key]) {
        this.handSource(key);
      }
    }
  }

  private stores(): KeyStorage | undefined {
    return this.storage ?? windowStorage();
  }
}
