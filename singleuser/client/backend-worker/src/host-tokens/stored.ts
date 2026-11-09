// A host's token as the window keeps it: the window's storage and its events, this tab's copy
// or the device's, and its removal from every tab.

import type { RepoHost } from '@microquant/api-core';
import type { KeyStorage } from '../assistant-key.ts';
import { clearedKey, tokenKey } from './keys.ts';

// Removes the host's pasted token from every tab: the other tabs hear it as the cleared mark is set
export function forget(storage: KeyStorage, host: RepoHost): void {
  storage.session.removeItem(tokenKey(host));
  storage.local.removeItem(tokenKey(host));
  storage.local.setItem(clearedKey(host), '1');
  storage.local.removeItem(clearedKey(host));
}

// The window's storage, looked up at each use: a browser that blocks the site's storage throws
export function windowStorage(): KeyStorage | undefined {
  try {
    const { sessionStorage, localStorage } = globalThis;
    return sessionStorage && localStorage ? { session: sessionStorage, local: localStorage } : undefined;
  } catch {
    return undefined;
  }
}

export function windowEvents(): KeyStorage['events'] {
  return typeof globalThis.addEventListener === 'function' ? globalThis : undefined;
}

// This tab's copy, or else the device's, which this tab then keeps for its session
export function tokenOf({ session, local }: KeyStorage, host: RepoHost): string | undefined {
  const kept = session.getItem(tokenKey(host));
  if (kept !== null) {
    return kept;
  }
  const remembered = local.getItem(tokenKey(host));
  if (remembered === null) {
    return undefined;
  }
  session.setItem(tokenKey(host), remembered);
  return remembered;
}
