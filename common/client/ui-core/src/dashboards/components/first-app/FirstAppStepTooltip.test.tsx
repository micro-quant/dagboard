// @vitest-environment jsdom
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { FirstAppStepTooltip, STRANDED_MS } from './FirstAppStepTooltip.tsx';

beforeAll(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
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
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host?.remove();
  document.querySelector('[data-tour="probe"]')?.remove();
});

// Step 2, Add a Logic Brick, and step 3, Wire the input to the brick, by their index
const BRICK = 1;
const WIRE = 2;

interface Shown {
  index: number;
  anchor?: string;
  text?: string;
  dialog?: boolean;
}

function render({ index, anchor, text, dialog }: Shown) {
  if (!root) {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  }
  act(() =>
    root!.render(
      <MantineProvider>
        <FirstAppStepTooltip
          index={index}
          anchor={anchor}
          text={text}
          part={undefined}
          next={undefined}
          dialog={dialog}
        />
      </MantineProvider>
    )
  );
}

const card = () =>
  document.querySelector<HTMLElement>('[data-first-app="step"]');
const said = () =>
  document.querySelector('[role="status"]')?.textContent ?? '';
const buttonsOfCard = () =>
  [...(card()?.querySelectorAll('button') ?? [])].map(
    (button) => button.textContent
  );
const past = (ms: number) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));

describe("the first-app tutorial's step with no control on the page to point at", () => {
  it("shows its card at the page's foot once it has waited, with its buttons, and says why", async () => {
    render({ index: WIRE });
    expect(card()).toBeNull();

    await past(STRANDED_MS + 100);
    expect(card()).not.toBeNull();
    expect(card()!.getAttribute('data-first-app-step')).toBe('wire');
    expect(card()!.style.bottom).toBe('24px');
    expect(buttonsOfCard()).toEqual(['End tutorial', 'Back', 'Skip step']);
    expect(card()!.textContent).toContain('builds on one you skipped');
    expect(said()).toContain('Wire the input to the brick');
    expect(said()).toContain('builds on one you skipped');
  });

  it('waits, with no card, while a dialog is open', async () => {
    render({ index: WIRE, dialog: true });
    await past(STRANDED_MS + 100);
    expect(card()).toBeNull();
    expect(said()).not.toContain('builds on one you skipped');
  });

  it('points at its control again once one shows', async () => {
    const anchor = document.createElement('button');
    anchor.dataset.tour = 'probe';
    document.body.append(anchor);
    render({ index: WIRE });
    await past(STRANDED_MS + 100);
    expect(card()!.style.bottom).toBe('24px');

    render({ index: WIRE, anchor: 'probe', text: 'Click the brick.' });
    expect(card()!.style.bottom).toBe('');
    expect(card()!.textContent).toContain('Click the brick.');
    expect(card()!.textContent).not.toContain('builds on one you skipped');
  });

  it('keeps the card, and its focus, at once, as Skip step goes on to it', () => {
    const anchor = document.createElement('button');
    anchor.dataset.tour = 'probe';
    document.body.append(anchor);
    render({ index: BRICK, anchor: 'probe', text: 'Click the + again.' });
    const skip = [...card()!.querySelectorAll('button')].find(
      (button) => button.textContent === 'Skip step'
    )!;
    skip.focus();

    render({ index: WIRE });
    expect(card()).not.toBeNull();
    expect(card()!.getAttribute('data-first-app-step')).toBe('wire');
    expect(card()!.contains(document.activeElement)).toBe(true);
  });
});
