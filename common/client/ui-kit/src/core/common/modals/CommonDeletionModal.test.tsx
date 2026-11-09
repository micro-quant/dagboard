// @vitest-environment jsdom
// The delete confirmation's names for screen readers: the input says the word to type, and
// the copy button keeps the word in its own name and says when it has copied it, or could not.
// A delete that fails ends the wait and says why, whatever it failed with.
import { act, forwardRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { ContextModalProps } from '@mantine/modals';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { DeletionModal } from './CommonDeletionModal.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    return <svg data-iconify={icon} />;
  }),
}));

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
  act(() => root?.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

function render(onDelete: () => Promise<void> | void = vi.fn()) {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const props = {
    context: { closeModal: vi.fn() },
    id: 'delete',
    innerProps: {
      message: 'Prices will be deleted.',
      confirmButtonText: 'Delete dagboard',
      onDelete,
    },
  } as unknown as ContextModalProps<{
    message: string;
    confirmButtonText: string;
    onDelete: () => void;
  }>;
  act(() =>
    root!.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <DeletionModal {...props} />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  return container;
}

test('names the input with the word to type, which the placeholder shows too', () => {
  const container = render();
  const input = container.querySelector<HTMLInputElement>('input')!;
  expect(input.getAttribute('aria-label')).toBe('Type Delete to confirm');
  expect(input.placeholder).toBe('Delete');
});

test('names the copy button with the word, and says once it has copied it', async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const container = render();
  const copy = container.querySelector<HTMLButtonElement>('button[aria-label="Copy Delete"]')!;
  expect(copy.textContent).toBe('Delete');
  const status = container.querySelector('[role="status"]')!;
  expect(status.textContent).toBe('');

  await act(async () => copy.click());
  expect(writeText).toHaveBeenCalledWith('Delete');
  expect(status.textContent).toBe('Copied to clipboard');
});

test('says when the browser refuses to copy the word', async () => {
  const writeText = vi.fn(async () => {
    throw new DOMException('Write permission denied.', 'NotAllowedError');
  });
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const container = render();
  const copy = container.querySelector<HTMLButtonElement>('button[aria-label="Copy Delete"]')!;

  await act(async () => copy.click());
  expect(writeText).toHaveBeenCalledWith('Delete');
  expect(container.querySelector('[role="status"]')!.textContent).toBe(
    'Failed to copy to clipboard'
  );
  expect(document.body.textContent).toContain('Failed to copy to clipboard');
});

// Types the word and submits, as the user confirms
async function confirm(container: HTMLElement) {
  const input = container.querySelector<HTMLInputElement>('input')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(input, 'Delete');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  return input;
}

// The dialog's last alert, under the field: the first is the warning over it
const failure = (container: HTMLElement) => [...container.querySelectorAll('[role="alert"]')].at(-1)!.textContent;

test("says the backend's message when the delete fails with its status", async () => {
  const refused = Object.assign(new Response(null, { status: 403 }), {
    error: { code: 7, message: 'This dagboard is shared with you to view.', details: [] },
  });
  const container = render(() => Promise.reject(refused));
  const input = await confirm(container);
  expect(input.disabled).toBe(false);
  expect(failure(container)).toBe('This dagboard is shared with you to view.');
});

test("ends the wait and says the error's message when the delete fails otherwise", async () => {
  const container = render(() => Promise.reject(new TypeError('Failed to fetch')));
  const input = await confirm(container);
  expect(input.disabled).toBe(false);
  expect(failure(container)).toBe('Failed to fetch');
});

test('says the delete failed when the failure has no message', async () => {
  const container = render(() => Promise.reject(undefined));
  const input = await confirm(container);
  expect(input.disabled).toBe(false);
  expect(failure(container)).toBe('Failed to delete');
});

test("the copy's popover timer ends with the dialog, which a delete closes just after a copy", async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => {}) } });
    const container = render();
    const copy = container.querySelector<HTMLButtonElement>('button[aria-label="Copy Delete"]')!;
    await act(async () => copy.click());
    expect(container.querySelector('[role="status"]')!.textContent).toBe('Copied to clipboard');
    // Past what the mount and the focus started: only the popover's wait is left
    act(() => vi.advanceTimersByTime(1000));
    expect(vi.getTimerCount()).toBe(1);

    act(() => root?.unmount());
    root = undefined;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
