// The private sources' own tokens, kept together, by `<host>/<path>`, in one item: in the
// session, and on the device for the hosts whose Remember is on.

import type { GitHost } from '@microquant/api-core';
import type { HostedRepo } from '@microquant/contracts/bundles';
import type { KeyStorage } from '../assistant-key.ts';
import { isHosted } from './hosts.ts';
import { SOURCES } from './keys.ts';
import { remembers } from './settings.ts';

export const sourceKey = ({ host, path }: HostedRepo): string => `${host}/${path.toLowerCase()}`;
export const hostOfKey = (key: string): GitHost => key.slice(0, key.indexOf('/')) as GitHost;

// The sources' tokens: this tab's copy, or else the device's, which this tab then keeps for its session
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

// Keeps the sources' tokens in the session, and on the device those of the hosts whose Remember is on
export function keepSources(storage: KeyStorage, sources: Record<string, string>): void {
  storage.session.setItem(SOURCES, JSON.stringify(sources));
  const remembered = Object.entries(sources).filter(([key]) => remembers(storage.local, hostOfKey(key)));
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
    // Only the tokens of repos on GitHub or GitLab, as setSource keeps them
    return Object.fromEntries(Object.entries(kept).filter(([key, token]) => isHosted(hostOfKey(key)) && typeof token === 'string' && token !== ''));
  } catch {
    // Tokens the app can't read are none
    return {};
  }
}
