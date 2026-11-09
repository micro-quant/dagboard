// @vitest-environment jsdom
// Escape closes the newest toast that the user may close, before the page's own Escape, unless a
// dialog, a menu or a list is open over the page.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { notifications, notificationsStore } from '@mantine/notifications';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { BESIDE_THE_PAGE } from '../../tips/anchors.ts';
import { useEscapeClosesToast } from './useEscapeClosesToast.ts';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function Host() {
  useEscapeClosesToast();
  return <button type="button">On the page</button>;
}

let root: Root;
let container: HTMLDivElement;
// The page's own Escape, as the full view's, which listens on the window
const pageEscape = vi.fn();
const onPage = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && !event.defaultPrevented) pageEscape();
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<Host />));
  window.addEventListener('keydown', onPage);
});

afterEach(() => {
  window.removeEventListener('keydown', onPage);
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  act(() => notifications.clean());
  pageEscape.mockReset();
});

const shownIds = () => notificationsStore.getState().notifications.map(({ id }) => id);

/** Presses Escape on `target`, as the keyboard does, and returns whether it got there. */
function escapeOn(target: HTMLElement): boolean {
  const reached = vi.fn();
  target.addEventListener('keydown', reached);
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  target.removeEventListener('keydown', reached);
  return reached.mock.calls.length > 0;
}

test('Escape closes the newest toast, then the next, then reaches the page', () => {
  act(() => {
    notifications.show({ id: 'first', message: 'First', autoClose: false });
    notifications.show({ id: 'second', message: 'Second', autoClose: false });
  });
  const button = container.querySelector('button')!;
  button.focus();

  // The focus stays where it was, and nothing under the toast hears that Escape
  expect(escapeOn(button)).toBe(false);
  expect(shownIds()).toEqual(['first']);
  expect(document.activeElement).toBe(button);
  expect(pageEscape).not.toHaveBeenCalled();

  expect(escapeOn(button)).toBe(false);
  expect(shownIds()).toEqual([]);

  expect(escapeOn(button)).toBe(true);
  expect(pageEscape).toHaveBeenCalledTimes(1);
});

test("Escape leaves a toast without a close button, and the page's Escape is the page's", () => {
  act(() => {
    notifications.show({ id: 'kept', message: 'Saving', autoClose: false, withCloseButton: false });
  });
  expect(escapeOn(container.querySelector('button')!)).toBe(true);
  expect(shownIds()).toEqual(['kept']);
  expect(pageEscape).toHaveBeenCalledTimes(1);
});

test('a dialog open over the page takes its Escape first', () => {
  act(() => {
    notifications.show({ id: 'error', message: 'Failed', autoClose: false });
  });
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  const field = document.createElement('input');
  dialog.append(field);
  document.body.append(dialog);

  expect(escapeOn(field)).toBe(true);
  expect(shownIds()).toEqual(['error']);
});

test('a tip beside the page, under the toast, keeps its Escape for after the toast', () => {
  act(() => {
    notifications.show({ id: 'error', message: 'Failed', autoClose: false });
  });
  const tip = document.createElement('div');
  tip.setAttribute('role', 'dialog');
  tip.setAttribute(BESIDE_THE_PAGE, '');
  const got = document.createElement('button');
  tip.append(got);
  document.body.append(tip);

  expect(escapeOn(got)).toBe(false);
  expect(shownIds()).toEqual([]);
  expect(escapeOn(got)).toBe(true);
});
