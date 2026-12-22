// Local AI apps on the app's page, apart from local-ai.ts: what the page gives them to start, what
// they started, and the one way to start them, which loads local-ai.ts, with the AI client frame's
// calls and every AI operation they run, only then. So a first visit doesn't wait for it, and a page
// that loaded before this browser turned local AI apps on (flags.ts) can still start them: main.tsx
// gives what they need as the page loads, and starts them then if they're on, and Settings → AI
// starts them when the user turns the switch on in a page that started none. Settings → AI and the
// tab's panel follow what started, so its connection shows without a reload. The AI client's frame
// gives nothing, so nothing starts there.
import { drawerShown, isWide, useRightDrawer } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';
import { useCallback, useSyncExternalStore } from 'react';
import type { LocalAi, LocalAiOptions } from './local-ai.ts';
import type { LocalAiStore } from './settings.ts';

let started: LocalAi | undefined;
let given: Omit<LocalAiOptions, 'settings'> | undefined;
let starting: Promise<LocalAi> | undefined;
const listeners = new Set<() => void>();

/** What startLocalAi started on this page, if it did. */
export const localAi = (): LocalAi | undefined => started;

/** Records what startLocalAi started, and tells those that follow it. */
export function setLocalAi(localAi: LocalAi): void {
  started = localAi;
  listeners.forEach((listener) => listener());
}

/** Calls `listener` once local AI apps start on this page. Returns what stops it. */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What started on this page, and the render again once it does. */
export const useLocalAi = (): LocalAi | undefined => useSyncExternalStore(subscribe, localAi, localAi);

/**
 * Whether an AI app is connected to this page now, through the relay of dagboard.ai's MCP server or the
 * hosted relay: never
 * before local AI apps start on the page. The sidebar and the assistant say so, since an AI app that
 * uses the workspace is asked in that app, not in the assistant.
 */
export function useAiAppConnected(): boolean {
  const started = useLocalAi();
  const connection = started?.connection;
  const remote = started?.remote?.connection;
  const follow = useCallback((listener: () => void) => {
    const stops = [connection?.subscribe(listener), remote?.subscribe(listener)];
    return () => stops.forEach((stop) => stop?.());
  }, [connection, remote]);
  return useSyncExternalStore(follow, () => connection?.state().state === 'connected' || remote?.state().state === 'connected');
}

/**
 * Opens the page at `path` that an AI app's call ran on, such as the dagboard it saved, with `push`,
 * the router's. The assistant's sidebar doesn't come up with it where it wasn't showing: the device
 * keeps it open beside a dagboard's or a brick's page once the user opened it, and pages such as the
 * home keep it away, so the page that a call opens from the home would open it by itself, beside an
 * AI app that the user asks in that app, not in the assistant. It stays hidden, as the dagboard's full
 * view hides it, until the user opens it, and the device keeps the user's choice for the next load.
 */
export function openForAiApp(push: (path: string) => void, path: string): void {
  const assistant = useRightDrawer.getState();
  if (!drawerShown(assistant, isWide())) {
    assistant.hide();
  }
  push(path);
}

/** Gives what local AI apps need to start on this page: the monoserver's operations, and the app's navigation and its reading again. */
export function giveLocalAi(options: Omit<LocalAiOptions, 'settings'>): void {
  given = options;
}

/**
 * Starts local AI apps on this page with what it gave, and `settings`, this browser's by default,
 * unless they started already. Nothing starts on a page that gave nothing. A failed load can be
 * tried again.
 */
export function startOnPage(settings?: LocalAiStore): Promise<LocalAi> | undefined {
  if (started !== undefined) {
    return Promise.resolve(started);
  }
  if (starting === undefined && given !== undefined) {
    const options = { ...given, ...(settings !== undefined && { settings }) };
    starting = import('./local-ai.ts').then(({ startLocalAi }) => startLocalAi(options));
    starting.catch(() => {
      starting = undefined;
    });
  }
  return starting;
}
