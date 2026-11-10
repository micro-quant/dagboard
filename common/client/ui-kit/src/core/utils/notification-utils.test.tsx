// @vitest-environment jsdom
// How long toasts stay: an error until it's closed, also with the focus on it, and a success for a
// few seconds, longer as its text grows, so that it can be read; and that a repeated error doesn't
// pile up copies.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { MantineEmotionProvider } from '@mantine/emotion';
import { Notifications, notifications } from '@mantine/notifications';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { notifyError, notifyInfo, notifySuccess, notifyWarning } from './notification-utils.tsx';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no matchMedia, which Mantine reads for the color scheme
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
});

let root: Root | undefined;
afterEach(() => {
  act(() => notifications.clean());
  act(() => root?.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function renderNotifications(limit?: number) {
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MantineEmotionProvider>
        <MantineProvider>
          <Notifications transitionDuration={0} limit={limit} />
        </MantineProvider>
      </MantineEmotionProvider>
    )
  );
}

const shown = () =>
  [...document.querySelectorAll('.mantine-Notification-root')].map((n) => n.textContent);

/** Moves the clock on by `ms`, 50 ms at a time, so React renders and sets the next timer in between. */
function advance(ms: number) {
  for (let i = 0; i < ms; i += 50) {
    act(() => {
      vi.advanceTimersByTime(50);
    });
  }
}

test('an error stays until it is closed, also while its close button has the focus', () => {
  renderNotifications();
  act(() => notifyError("Couldn't save the dagboard", 'The browser has no room left for it.'));
  advance(100);
  expect(shown()).toEqual(["Error: Couldn't save the dagboardThe browser has no room left for it."]);

  act(() => document.querySelector<HTMLButtonElement>('.mantine-Notification-root button')!.focus());
  advance(60_000);
  expect(shown()).toHaveLength(1);

  act(() => document.querySelector<HTMLButtonElement>('.mantine-Notification-root button')!.click());
  advance(1000);
  expect(shown()).toEqual([]);
});

test('a success goes after a few seconds', () => {
  renderNotifications();
  act(() => notifySuccess('Appearance saved'));
  advance(100);
  expect(shown()).toEqual(['Success: Appearance saved']);
  advance(5000);
  expect(shown()).toEqual([]);
});

test('a long success stays long enough to read', () => {
  renderNotifications();
  act(() =>
    notifySuccess('Sharing outside the org is off: its shares let no one in until it’s on again')
  );
  advance(5000);
  expect(shown()).toHaveLength(1);
  advance(3000);
  expect(shown()).toEqual([]);
});

test('an info or a warning stays longer with a long message, up to ten seconds', () => {
  renderNotifications();
  act(() => notifyInfo('Nothing to sync', 'My folder and the library hold the same files.'));
  act(() => notifyWarning('Check the inputs', 'x'.repeat(500)));
  advance(4000);
  expect(shown()).toHaveLength(2);
  advance(6500);
  expect(shown()).toEqual([]);
});

test('a warning keeps the time its caller gives', () => {
  renderNotifications();
  act(() => notifyWarning('Offline', 'x'.repeat(200), { autoClose: 1000 }));
  advance(1500);
  expect(shown()).toEqual([]);
});

test('a repeated error replaces its copy, so the toasts after it still show', () => {
  // the app shows three toasts at a time, and keeps the rest waiting until one closes
  renderNotifications(3);
  for (let i = 0; i < 4; i++) {
    act(() => notifyError('The library didn’t sync', 'Try again in a moment.'));
  }
  act(() => notifyError('The versions weren’t kept', 'Try again in a moment.'));
  act(() => notifySuccess('Linked to the repository'));
  advance(100);
  expect(shown()).toEqual([
    'Error: The library didn’t syncTry again in a moment.',
    'Error: The versions weren’t keptTry again in a moment.',
    'Success: Linked to the repository',
  ]);
});

test('a repeated error shows as a new toast, so a screen reader says it again', () => {
  renderNotifications();
  act(() => notifyError('The library didn’t sync'));
  advance(100);
  const first = document.querySelector('.mantine-Notification-root');
  act(() => notifyError('The library didn’t sync'));
  advance(100);
  const toasts = document.querySelectorAll('.mantine-Notification-root');
  expect(toasts).toHaveLength(1);
  expect(toasts[0]).not.toBe(first);
  expect(toasts[0]!.getAttribute('role')).toBe('alert');
});

test('an error closed by its button shows again when it happens again', () => {
  renderNotifications();
  act(() => notifyError('The library didn’t sync'));
  advance(100);
  act(() => document.querySelector<HTMLButtonElement>('.mantine-Notification-root button')!.click());
  advance(1000);
  expect(shown()).toEqual([]);
  act(() => notifyError('The library didn’t sync'));
  advance(100);
  expect(shown()).toEqual(['Error: The library didn’t sync']);
});
