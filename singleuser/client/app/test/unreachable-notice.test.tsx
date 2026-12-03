// @vitest-environment jsdom
// The notice when the app's server gives no response for a host's file: one notice, however
// often the window finds it, which says the server doesn't answer, with Reload and Reset and
// reload, or offline, says the packages load once the browser is back online. Reset and reload
// removes the app's Service Worker and its caches, and nothing else, then reloads.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { Notifications, notifications } from '@mantine/notifications';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetAndReload, showUnreachableNotice, type ResetBrowser } from '../src/unreachable-notice.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;

beforeEach(async () => {
  // Mantine reads the color scheme
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener: () => {}, removeEventListener: () => {} }));
  const element = document.createElement('div');
  document.body.append(element);
  root = createRoot(element);
  await act(async () => {
    root.render(<MantineProvider><Notifications /></MantineProvider>);
  });
});

afterEach(() => {
  act(() => notifications.clean());
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** A browser with the app's Service Worker and caches, and another cache, which records what a reset does. */
function fakeBrowser() {
  const done: string[] = [];
  const caches = new Set(['mq-release:https://old.example/:abc', 'mq-release-state:https://old.example/', 'widget-files']);
  const browser: ResetBrowser = {
    serviceWorker: { getRegistrations: () => Promise.resolve([{ unregister: () => (done.push('unregister'), Promise.resolve(true)) } as unknown as ServiceWorkerRegistration]) },
    caches: { keys: () => Promise.resolve([...caches]), delete: (name: string) => (done.push(`delete ${name}`), Promise.resolve(caches.delete(name))) },
    reload: () => done.push('reload'),
  };
  return { browser, done, caches };
}

const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name);

it("says once that the app's server doesn't answer, with Reload and Reset and reload", async () => {
  const { browser, done, caches } = fakeBrowser();
  const text = "Packages that this browser hasn't saved yet can't load, because old.example doesn't answer.";

  await act(() => showUnreachableNotice({ host: 'old.example', online: true, browser }));
  await act(() => showUnreachableNotice({ host: 'old.example', online: true, browser }));
  expect(document.body.textContent).toContain("Can't reach the app's server");
  expect(document.body.textContent!.split(text)).toHaveLength(2);
  expect(document.body.textContent).toContain('Your workspace stays.');

  act(() => button('Reload')!.click());
  expect(done).toEqual(['reload']);
  await act(async () => button('Reset and reload')!.click());
  await vi.waitFor(() => expect(done).toContain('reload'));
  expect(done.slice(1)).toEqual(['unregister', 'delete mq-release:https://old.example/:abc', 'delete mq-release-state:https://old.example/', 'reload']);
  expect([...caches]).toEqual(['widget-files']);
});

it('says offline that the packages load once the browser is back online, with no reset', async () => {
  await act(() => showUnreachableNotice({ host: 'old.example', online: false, browser: fakeBrowser().browser }));
  expect(document.body.textContent).toContain("You're offline, so packages that this browser hasn't saved yet can't load.");
  expect(button('Reset and reload')).toBeUndefined();
});

it('reloads even where the browser refuses to list its Service Workers or caches', async () => {
  const done: string[] = [];
  await resetAndReload({
    serviceWorker: { getRegistrations: () => Promise.reject(new Error('SecurityError')) },
    caches: { keys: () => Promise.reject(new Error('SecurityError')), delete: () => Promise.resolve(false) },
    reload: () => done.push('reload'),
  });
  expect(done).toEqual(['reload']);
});
