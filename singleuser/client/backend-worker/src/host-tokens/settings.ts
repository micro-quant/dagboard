// Each host's Remember, kept in localStorage, and the hosts that may have a token kept.

import type { RepoHost } from '@microquant/api-core';
import { isGitServer } from '@microquant/contracts/storage';
import type { KeyStorage } from '../assistant-key.ts';
import { HOSTS } from './hosts.ts';
import { SETTINGS } from './keys.ts';

// The hosts that may have a token kept: GitHub, GitLab, and the git servers whose Remember the settings name
export function keptHosts(storage: KeyStorage | undefined): RepoHost[] {
  const servers = storage === undefined ? [] : Object.keys(readSettings(storage.local)).filter(isGitServer);
  return [...HOSTS, ...servers];
}

export function readSettings(local: KeyStorage['local']): Record<string, unknown> {
  try {
    const kept: unknown = JSON.parse(local.getItem(SETTINGS) ?? '{}');
    return kept !== null && typeof kept === 'object' && !Array.isArray(kept) ? (kept as Record<string, unknown>) : {};
  } catch {
    // Settings the app can't read are the defaults
    return {};
  }
}

// Whether the host's Remember is on: by default, it is
export function remembers(local: KeyStorage['local'], host: RepoHost): boolean {
  const remember = (readSettings(local)[host] as { remember?: unknown } | undefined)?.remember;
  return typeof remember === 'boolean' ? remember : true;
}
