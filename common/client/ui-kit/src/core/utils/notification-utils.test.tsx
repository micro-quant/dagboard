// @vitest-environment jsdom
// How long toasts stay: an error until it's closed, also with the focus on it, and a success for a
// few seconds.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { MantineEmotionProvider } from '@mantine/emotion';
import { Notifications, notifications } from '@mantine/notifications';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { notifyError, notifySuccess } from './notification-utils.tsx';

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

function renderNotifications() {
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MantineEmotionProvider>
        <MantineProvider>
          <Notifications transitionDuration={0} />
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
