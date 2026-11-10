// @vitest-environment jsdom
// A busy button gives back the focus the browser took from it as it turned disabled. In a dialog,
// the focus waits on the dialog meanwhile, so the dialog's focus trap keeps Tab inside it.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Button, MantineProvider, Modal } from '@mantine/core';
import { afterEach, beforeAll, expect, it } from 'vitest';

import { useBusyFocus } from './useBusyFocus.ts';
import {
  blurWhenDisabled,
  focusFromKeyboard,
  stopBlurring,
} from './useBusyFocus.testing.ts';

beforeAll(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no matchMedia, which Mantine reads for the color scheme and reduced motion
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
  stopBlurring();
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const wait = (ms: number) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));

const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (one) => one.textContent === name
  )!;

// The work, held open until the test ends it
let fail = () => {};
const work = () =>
  new Promise<void>((_resolve, reject) => {
    fail = () => reject(new Error('No'));
  });

/** Trust, which stays busy until its work fails. */
function Trust() {
  const [busy, setBusy] = useState(false);
  const ref = useBusyFocus(busy);
  const trust = async () => {
    setBusy(true);
    await work().catch(() => {});
    setBusy(false);
  };
  return (
    <Button ref={ref} loading={busy} onClick={() => void trust()}>
      Trust
    </Button>
  );
}

function render(inDialog: boolean) {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() =>
    root!.render(
      <MantineProvider>
        <Button>Behind</Button>
        {inDialog ? (
          <Modal
            opened
            onClose={() => {}}
            title="Trust it?"
            transitionProps={{ duration: 0 }}
          >
            <Trust />
          </Modal>
        ) : (
          <Trust />
        )}
      </MantineProvider>
    )
  );
}

const press = async (trust: HTMLButtonElement) => {
  const blurred = blurWhenDisabled();
  focusFromKeyboard(trust);
  await act(async () => trust.click());
  await wait(0);
  expect(blurred()).toBe(1);
};

it("keeps the focus on a dialog while its button is busy, and gives it back to the button once it's done", async () => {
  render(true);
  await wait(20);
  const trust = button('Trust');
  await press(trust);
  const dialog = trust.closest('[role="dialog"]');
  expect(dialog).not.toBeNull();
  expect(document.activeElement).toBe(dialog);

  await act(async () => fail());
  await wait(0);
  expect(document.activeElement).toBe(trust);
});

it("leaves the focus where the user took it from the dialog while it's busy", async () => {
  render(true);
  await wait(20);
  const trust = button('Trust');
  await press(trust);
  const close = document.querySelector<HTMLButtonElement>(
    '[role="dialog"] .mantine-Modal-close'
  )!;
  act(() => close.focus());

  await act(async () => fail());
  await wait(0);
  expect(document.activeElement).toBe(close);
});

it('leaves the focus on the page while a button outside a dialog is busy', async () => {
  render(false);
  const trust = button('Trust');
  await press(trust);
  expect(document.activeElement).toBe(document.body);

  await act(async () => fail());
  await wait(0);
  expect(document.activeElement).toBe(trust);
});
