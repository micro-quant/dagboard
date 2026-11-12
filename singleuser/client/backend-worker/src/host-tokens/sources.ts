// The repos' own tokens, kept together, by repo, in one item: in the session, and on the device for
// the repos whose Remember is on. A repo's Remember is its own once the user sets it, and else its
// host's. A repo on GitHub or GitLab is the same repo in any case, so its key is `<host>/<path>` with
// the path in lower case; a repo on a git server by its URL is `<origin>/<path>`, as its URL says it.

import { Code, type RepoHost, type TokenRepo } from '@microquant/api-core';
import { isGitServer } from '@microquant/contracts/storage';
import type { KeyStorage } from '../assistant-key.ts';
import { failure, isHosted } from './hosts.ts';
import { REPO_SETTINGS, SOURCES } from './keys.ts';
import { remembers } from './settings.ts';

// A repo's path on GitHub, where it's `<owner>/<name>`, or GitLab, where groups may hold groups
const HOSTED_PATH = /^[^/\s]+(\/[^/\s]+)+$/;
// A repo's path on a git server: its URL's path, of the names git and the servers allow
const SERVER_PATH = /^[\w.~-]+(\/[\w.~-]+)*$/;

/** The key a repo's own token is kept by, or INVALID_ARGUMENT for a repo the app keeps no token for. */
export function repoKey({ host, path }: TokenRepo): string {
  if (isHosted(host) && typeof path === 'string' && HOSTED_PATH.test(path)) {
    return `${host}/${path.toLowerCase()}`;
  }
  if (isGitServer(host) && typeof path === 'string' && SERVER_PATH.test(path) && !path.split('/').some((part) => part === '.' || part === '..')) {
    return `${host}/${path}`;
  }
  throw failure(Code.INVALID_ARGUMENT, `The app keeps a repo's own token for a repo on GitHub, GitLab or a git server by its URL, not ${JSON.stringify(`${host}/${path}`)}`);
}

/** The repo a key names, or undefined for a key that names none. */
export function repoOfKey(key: string): TokenRepo | undefined {
  // A git server's origin holds `//`, and its path starts after the origin
  const scheme = /^https?:\/\//.exec(key)?.[0].length ?? 0;
  const cut = key.indexOf('/', scheme);
  if (cut <= scheme) {
    return undefined;
  }
  const repo = { host: key.slice(0, cut) as RepoHost, path: key.slice(cut + 1) };
  try {
    return repoKey(repo) === key ? repo : undefined;
  } catch {
    return undefined;
  }
}

/** The repos' own Remember, which the user set, by key. */
export function readRepoSettings(local: KeyStorage['local']): Record<string, boolean> {
  try {
    const kept: unknown = JSON.parse(local.getItem(REPO_SETTINGS) ?? '{}');
    if (kept === null || typeof kept !== 'object' || Array.isArray(kept)) {
      return {};
    }
    return Object.fromEntries(Object.entries(kept).filter(([, remember]) => typeof remember === 'boolean')) as Record<string, boolean>;
  } catch {
    // Settings the app can't read are the defaults
    return {};
  }
}

/** Whether the repo's token is kept on the device: its own Remember, once the user set it, else its host's. */
export function remembersRepo(local: KeyStorage['local'], key: string): boolean {
  const own = readRepoSettings(local)[key];
  const repo = repoOfKey(key);
  return own ?? (repo === undefined || remembers(local, repo.host));
}

// The repos' tokens: this tab's copy, or else the device's, which this tab then keeps for its session
export function sourcesOf({ session, local }: KeyStorage): Record<string, string> {
  const kept = session.getItem(SOURCES);
  if (kept !== null) {
    return readSources(kept);
  }
  const remembered = local.getItem(SOURCES);
  if (remembered !== null) {
    session.setItem(SOURCES, remembered);
  }
  return readSources(remembered);
}

// Keeps the repos' tokens in the session, and on the device those of the repos whose Remember is on
export function keepSources(storage: KeyStorage, sources: Record<string, string>): void {
  storage.session.setItem(SOURCES, JSON.stringify(sources));
  const remembered = Object.entries(sources).filter(([key]) => remembersRepo(storage.local, key));
  if (remembered.length === 0) {
    storage.local.removeItem(SOURCES);
  } else {
    storage.local.setItem(SOURCES, JSON.stringify(Object.fromEntries(remembered)));
  }
}

export function readSources(item: string | null): Record<string, string> {
  try {
    const kept: unknown = JSON.parse(item ?? '{}');
    if (kept === null || typeof kept !== 'object' || Array.isArray(kept)) {
      return {};
    }
    // Only the tokens of repos the app keeps one for, as setRepo keeps them
    return Object.fromEntries(Object.entries(kept).filter(([key, token]) => repoOfKey(key) !== undefined && typeof token === 'string' && token !== ''));
  } catch {
    // Tokens the app can't read are none
    return {};
  }
}
