// The app as main.tsx starts it, in jsdom: backend-worker over a MessageChannel to the monoserver's
// router, whose object store is in a fake IndexedDB, with the saves that keep the dagboards'
// pictures and the widgets' package sources where the flag turns them on, and the
// app's router on a memory history.

// The store reads IDBKeyRange from the globals
import { AI_SOURCE_PART } from '@microquant/app-shell/link-ai/settings-part.ts';
import { closeMakeDialog } from '@microquant/app-shell/make/make.ts';
import { usePromptText } from '@microquant/app-shell/Prompt.tsx';
import 'fake-indexeddb/auto';
import { notifications } from '@mantine/notifications';
import { spotlight } from '@mantine/spotlight';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { withPreviews } from '@microquant/app-shell/home/previews.ts';
import { createWorkerBackend, type AccountAccess, type WorkerBackend } from '@microquant/backend-worker';
import { serve } from '@microquant/contracts/rpc';
import type { RuntimeHosts } from '@microquant/monoserver/hosts';
import { createRouter } from '@microquant/monoserver/router';
import type { SourceDriver } from '@microquant/monoserver/sources';
import { ObjectStore } from '@microquant/monoserver/store';
import useAiChatStore from '@microquant/ui-core/core/ai-assistant/store/useAiChatStore.ts';
import { usePanelConversion } from '@microquant/ui-core/core/code-import/usePanelConversion.ts';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import { loadDrawers } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';
import { useFirstAppStore } from '@microquant/ui-core/core/tips/useFirstAppStore.ts';
import { queryClient } from '@microquant/ui-core/core/utils/queryClient.tsx';
import { createMemoryHistory } from '@tanstack/react-router';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { AppProviders } from '../src/AppProviders.tsx';
import { npmSourcesOn } from '../src/flags.ts';
import { createAppRouter, type AppRouter } from '../src/router.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The workspace: the monoserver's store, which outlives the app's pages, as IndexedDB does. */
export let store: ObjectStore;
const opened: { close(): void }[] = [];
let container: HTMLDivElement;
let root: Root | undefined;

const emptyStore = (now?: () => Date) => new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true, now });

beforeEach(() => {
  store = emptyStore();
  // A wide screen, so the header is the desktop one
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  // The panels and the grid watch their size, and Mantine's lists scroll to their options
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  sessionStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  closeApp();
  account = undefined;
  sourceDrivers = [];
  hosts = undefined;
  strict = false;
  // The next test starts with the tutorial neither offered nor asked for yet, whichever test ran
  // before it. Within a test, reopening the page keeps it, as it keeps the other stores' state
  useFirstAppStore.setState(useFirstAppStore.getInitialState());
  store.close();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// A Mantine transition steps through two animation frames, and the second starts the timer of its
// last step. One toggled again within those frames, such as a button's loading state around a
// quick action, starts another run without cancelling the first, whose timer its unmount then
// can't clear: it would set the state of a closed page, after jsdom has gone if the file has
// ended, and React would find no window. So the harness keeps the frames the page asks
// for, and the timers they start, and closeApp cancels those left.
const frames = new Set<number>();
const frameTimers = new Set<number>();
const requestFrame = window.requestAnimationFrame.bind(window);
const cancelFrame = window.cancelAnimationFrame.bind(window);
window.requestAnimationFrame = (callback) => {
  const id = requestFrame((time) => {
    frames.delete(id);
    const setTimeoutBefore = window.setTimeout;
    window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      const timer = setTimeoutBefore(handler, timeout, ...args);
      frameTimers.add(timer);
      return timer;
    }) as typeof window.setTimeout;
    try {
      callback(time);
    } finally {
      window.setTimeout = setTimeoutBefore;
    }
  });
  frames.add(id);
  return id;
};
window.cancelAnimationFrame = (id) => {
  frames.delete(id);
  cancelFrame(id);
};

/**
 * Closes the app and starts on a new, empty workspace, as another browser profile has. `now` is
 * the store's clock, which stamps each save.
 */
export function newWorkspace(now?: () => Date) {
  closeApp();
  store.close();
  store = emptyStore(now);
}

/** The subscriber's sign-in that the backends get, as main.tsx gives it where the build offers sign-in. */
let account: AccountAccess | undefined;

/**
 * Gives the backends opened from now on, until the test ends, the subscriber's sign-in.
 * The test imports it after its mocks, so that the harness loads none of the sign-in.
 */
export function giveAccount(access: AccountAccess | undefined) {
  account = access;
}

/** The kinds of source the user may add, beyond the browser workspace, on the monoservers opened from now on: none until a test gives some. */
let sourceDrivers: SourceDriver[] = [];

/** Gives the monoservers opened from now on, until the test ends, these kinds of source the user may add. */
export function giveSourceDrivers(drivers: SourceDriver[]) {
  sourceDrivers = drivers;
}

/** The runtime hosts of the monoservers opened from now on: none until a test gives some, so no brick runs. */
let hosts: RuntimeHosts | undefined;

/** Gives the monoservers opened from now on, until the test ends, these runtime hosts, such as a fake that reads bricks' inputs. */
export function giveHosts(given: RuntimeHosts) {
  hosts = given;
}

/** Whether the apps opened from now on render in React's StrictMode, as main.tsx's does, which runs each effect twice as it mounts in development. */
let strict = false;

/** Renders the apps opened from now on, until the test ends, in StrictMode. */
export function renderStrict() {
  strict = true;
}

/** A backend on a new monoserver over the workspace's store. */
export function connect(): WorkerBackend {
  const { port1, port2 } = new MessageChannel();
  const stop = serve(port2, createRouter({ store, sourceDrivers, ...(hosts && { hosts }) }));
  const backend = createWorkerBackend(port1, { packageSources: npmSourcesOn(), ...(account && { account }) });
  opened.push(backend, { close: stop }, port2);
  return backend;
}

export interface OpenApp {
  backend: WorkerBackend;
  router: AppRouter;
  /** What the page shows. */
  text(): string;
  /** The pages that the app loaded outside its router, the host's, which jsdom doesn't load, by their paths. */
  loaded: string[];
}

/**
 * Opens the app at `path`, as a new tab would, and waits for its route to load. `starting` gets the
 * router first, as main.tsx's analytics do, and the backend, before the page asks it anything. A page that a link loads outside the router is recorded
 * in `loaded`, and the app stays.
 */
export async function openApp(path: string, starting?: (router: AppRouter, backend: WorkerBackend) => void): Promise<OpenApp> {
  closeApp();
  const backend = withPreviews(connect());
  const router = createAppRouter({ backend, history: createMemoryHistory({ initialEntries: [path] }) });
  const loaded: string[] = [];
  const navigate = router.navigate;
  router.navigate = async (options) => {
    if (!options.reloadDocument) return navigate(options);
    loaded.push(router.buildLocation(options as Parameters<AppRouter['buildLocation']>[0]).publicHref);
  };
  starting?.(router, backend);
  root = createRoot(container);
  await act(async () => {
    const app = <AppProviders backend={backend} router={router} />;
    root!.render(strict ? <StrictMode>{app}</StrictMode> : app);
    await router.load();
  });
  return { backend, router, text: () => document.body.textContent ?? '', loaded };
}

/** Closes the app's page: its tree, its backend and its monoserver, but not the store. */
export function closeApp() {
  if (root !== undefined) {
    const unmounting = root;
    act(() => unmounting.unmount());
    root = undefined;
  }
  // The frames the page left, and the timers they started, such as a transition's (above)
  frames.forEach(cancelFrame);
  frames.clear();
  frameTimers.forEach((timer) => window.clearTimeout(timer));
  frameTimers.clear();
  opened.splice(0).forEach((it) => it.close());
  blurring?.disconnect();
  blurring = undefined;
  // A new tab starts with no queries, its drawers as the device keeps them, no overlay, such as
  // Settings, no conversation or conversion in the panel, nothing in the prompt, Make's dialog and
  // the search closed, and no toast
  queryClient.clear();
  loadDrawers();
  useOverlayStore.setState({ activeOverlay: null });
  useAiChatStore.setState({ thread: undefined, threadTooLong: false, pendingQuestion: undefined, pendingNote: undefined });
  usePanelConversion.getState().clear();
  usePromptText.setState({ text: '', files: [], repo: '', handedOff: undefined });
  closeMakeDialog();
  spotlight.close();
  notifications.clean();
}

/** Waits until `check` passes, letting the monoserver answer and React render in between. */
export async function eventually<T>(check: () => T | Promise<T>, timeout = 10_000): Promise<T> {
  return vi.waitFor(
    async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      return check();
    },
    { timeout, interval: 20 },
  );
}

/** The element that matches `selector` and whose text is `text`, once the page shows it. */
export async function find<E extends Element = HTMLElement>(selector: string, text?: string, timeout?: number): Promise<E> {
  return eventually(() => {
    const found = [...document.querySelectorAll<E>(selector)].find(
      (element) => text === undefined || element.textContent?.trim() === text,
    );
    expect(found, `${selector}${text === undefined ? '' : ` "${text}"`}`).toBeDefined();
    return found!;
  }, timeout);
}

/** Clicks `element`, as a user does. */
export async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
}

/** Picks one of Settings → AI's ways to use AI, by the id of its part, once the choice shows. */
export async function pickAiWay(id: string) {
  await click(await find(`[data-testid="settings-section"] [data-way="${id}"]`));
}

/**
 * Picks the AI built into dagboard.ai in the Set up AI dialog, where it opens on another of its
 * ways, and returns the dialog once it shows the own key's field.
 */
export async function pickBuiltInAi(dialog: HTMLElement): Promise<HTMLElement> {
  const way = await eventually(() => {
    const shown = dialog.querySelector<HTMLElement>('[data-testid="ai-setup-way"]');
    expect(shown ?? dialog.querySelector('form input[type="password"]'), 'the dialog\'s way or its form').toBeTruthy();
    return shown?.dataset.shownWay;
  });
  if (way !== undefined && way !== AI_SOURCE_PART) {
    await click(dialog.querySelector(`[data-way="${AI_SOURCE_PART}"]`)!);
  }
  await eventually(() => expect(dialog.querySelector('form input[type="password"]')).toBeTruthy());
  return dialog;
}

/**
 * Opens the Settings dialog from the sidebar's gear, which every page shows in place of the header,
 * or the rail's, as a dagboard's page opens with, and then the section with
 * this id.
 */
export async function openSettingsFromSidebar(section?: string) {
  await click(
    await eventually(() => {
      const found =
        [...document.querySelectorAll('[data-testid="sidebar"] button')].find((button) => button.textContent?.trim() === 'Settings') ??
        document.querySelector('[data-testid="sidebar-rail"] button[aria-label="Settings"]');
      expect(found, 'Settings').toBeTruthy();
      return found!;
    }),
  );
  if (section !== undefined) {
    await click(await find(`[data-section="${section}"]`));
  }
}

let blurring: MutationObserver | undefined;

/**
 * From now until the page closes, blurs the focused element as it turns disabled, as Chrome does
 * to a busy button and jsdom doesn't, so that the focus falls to the page. Returns a count of the
 * elements it blurred so far, so that a test knows the button was busy.
 */
export function blurWhenDisabled(): () => number {
  let blurred = 0;
  blurring?.disconnect();
  blurring = new MutationObserver((records) => {
    for (const { target } of records) {
      if (target === document.activeElement && (target as HTMLElement).matches(':disabled')) {
        blurred += 1;
        // jsdom won't blur a disabled element: the focus moves to one that then goes
        const away = document.body.appendChild(document.createElement('button'));
        away.focus();
        away.remove();
      }
    }
  });
  blurring.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['disabled'] });
  return () => blurred;
}

/** Clicks `button` from the keyboard's focus, as Enter or Space presses it. */
export async function press(button: HTMLElement) {
  act(() => button.focus());
  await click(button);
}

/** Types `value` into a React-controlled input. */
export async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
