// Settings → AI clients: whether the user lets the AI apps on their computer use
// this workspace, through the relay of dagboard.ai's MCP server, which is off by default, and the
// token that pairing this browser with the server gave. They're kept in this browser's
// localStorage, at the app's origin, so every tab of the app follows them, and a change in one tab
// applies in the others at once. The token stays there: it never goes in the workspace, a bundle,
// a folder or a cloud copy. The relay's port isn't a setting: the tab connects on
// DEFAULT_RELAY_PORT only, the one port the page's CSP names (relay-connection.ts), and ignores a
// port that an earlier version kept in microquant.localAi.port.
// AI apps on the internet, such as Claude on the web and on the phone, have the same two settings
// under keys of their own (REMOTE_AI_KEYS): whether they may use the workspace, through
// dagboard.ai's hosted relay, and the tab's key there, which the tab makes and which names the
// MCP URL the user adds in their AI app. The key stays in this browser as the token does.
import { useSyncExternalStore } from 'react';

/** Where this browser keeps each setting: `on`, or nothing for off, and the token, once paired. */
export const LOCAL_AI_KEYS = {
  on: 'microquant.localAi',
  token: 'microquant.localAi.token',
} as const;

/** Where this browser keeps the settings of AI apps on the internet: `on`, and the tab's key at the hosted relay. */
export const REMOTE_AI_KEYS = {
  on: 'microquant.remoteAi',
  token: 'microquant.remoteAi.key',
} as const;

/** Where a store keeps its two settings. */
type Keys = { readonly on: string; readonly token: string };

export interface LocalAiSettings {
  /** Whether local AI apps may use the workspace. */
  on: boolean;
  /** The token that pairing gave, if this browser is paired, or the tab's key at the hosted relay. */
  token?: string;
}

/** A change to the settings: null forgets the token. */
interface LocalAiChange {
  on?: boolean;
  token?: string | null;
}

export interface LocalAiStore {
  /** The settings, the same object until they change. */
  read(): LocalAiSettings;
  set(change: LocalAiChange): void;
  /** Calls `listener` after each change, here or in another tab. Returns what stops it. */
  subscribe(listener: () => void): () => void;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Events = Pick<Window, 'addEventListener' | 'removeEventListener'>;

function windowStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    // A browser that blocks the site's storage
    return undefined;
  }
}

/**
 * The settings in `storage`, the window's localStorage by default, at `keys`, whose `storage`
 * events on `events` are another tab's changes. Without storage, they're kept for this page only.
 */
export function localAiStore(
  storage: Storage | undefined = windowStorage(), events: Events | undefined = globalThis.window, keys: Keys = LOCAL_AI_KEYS,
): LocalAiStore {
  const memory = new Map<string, string>();
  const get = (key: string): string | null => {
    try {
      return storage === undefined ? (memory.get(key) ?? null) : storage.getItem(key);
    } catch {
      return memory.get(key) ?? null;
    }
  };
  const put = (key: string, value: string | null) => {
    if (value === null) {
      memory.delete(key);
    } else {
      memory.set(key, value);
    }
    try {
      if (value === null) {
        storage?.removeItem(key);
      } else {
        storage?.setItem(key, value);
      }
    } catch {
      // A full or refused storage keeps it for this page
    }
  };
  const listeners = new Set<() => void>();
  let last: LocalAiSettings | undefined;

  const read = (): LocalAiSettings => {
    const token = get(keys.token) || undefined;
    const settings: LocalAiSettings = {
      on: get(keys.on) === 'on',
      ...(token !== undefined && { token }),
    };
    if (last?.on !== settings.on || last.token !== settings.token) {
      last = settings;
    }
    return last;
  };

  const notify = () => listeners.forEach((listener) => listener());
  const fromOtherTab = (event: Event) => {
    const { key } = event as StorageEvent;
    if (key === null || key === keys.on || key === keys.token) {
      notify();
    }
  };

  return {
    read,
    set({ on, token }) {
      if (on !== undefined) {
        put(keys.on, on ? 'on' : null);
      }
      if (token !== undefined) {
        put(keys.token, token);
      }
      notify();
    },
    subscribe(listener) {
      if (listeners.size === 0) {
        events?.addEventListener('storage', fromOtherTab);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          events?.removeEventListener('storage', fromOtherTab);
        }
      };
    },
  };
}

/** The settings in `store`, which render again when they change, here or in another tab. */
export function useLocalAiSettings(store: LocalAiStore): LocalAiSettings {
  return useSyncExternalStore(store.subscribe, store.read);
}

/** The settings of AI apps on the internet, in `storage`, as localAiStore keeps the local ones'. */
export const remoteAiStore = (storage: Storage | undefined = windowStorage(), events: Events | undefined = globalThis.window): LocalAiStore =>
  localAiStore(storage, events, REMOTE_AI_KEYS);
