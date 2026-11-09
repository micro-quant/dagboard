// @vitest-environment jsdom
// The report's Page Setup: Apply saves its fields to the report, and the dialog gives the keyboard
// focus back to the Page Setup button that opened it, as Close does. Its header comes before the
// report's content in the page, and its footer after, the order a tagged PDF reads them in.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  click,
  dialogPart,
  openPage,
  openPdf,
  toolbar,
  waitForPage,
  button,
} from './DashboardPage.testing.tsx';
import { act } from 'react';
import { modals } from '@mantine/modals';
import { afterEach, describe, expect, it, vi } from 'vitest';

import useLayoutStore from '../core/hooks/useLayoutStore.ts';
import { closeShareDialog } from './toolbar/share-dialog.ts';

const tour = (id: string) =>
  document.querySelector<HTMLElement>(`[data-tour='${id}']`);

const pageSetup = () =>
  [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
    (dialog) =>
      dialog.querySelector('h2')?.textContent === 'Page Setup'
  );

// A press from the keyboard: the control has the focus as it acts
async function press(element: HTMLElement) {
  act(() => element.focus());
  await click(element);
}

// Types `text` into a text input, as React reads it
function type(input: HTMLInputElement, text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// The report to edit, from Share's PDF tab, then its Page Setup
async function openPageSetup() {
  await openPage();
  act(() => button('Share')!.focus());
  await openPdf();
  await press(dialogPart('edit-report'));
  await waitForPage(() => expect(toolbar()).toBeNull());
  await waitForPage(() => expect(tour('report-page-setup')).not.toBeNull());
  await press(tour('report-page-setup')!);
  await waitForPage(() => expect(pageSetup()).toBeDefined());
}

const control = (dialog: HTMLElement, name: string) =>
  [...dialog.querySelectorAll<HTMLElement>('button')].find(
    (button) => button.textContent?.trim() === name
  )!;

const input = (dialog: HTMLElement, label: string) => {
  const labelElement = [...dialog.querySelectorAll('label')].find(
    (element) => element.textContent?.trim() === label
  )!;
  return document.getElementById(labelElement.htmlFor) as HTMLInputElement;
};

describe("the report's Page Setup", () => {
  afterEach(() => {
    act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
    act(() => closeShareDialog());
    act(() => modals.closeAll());
    vi.restoreAllMocks();
  });

  it('gives the focus back to Page Setup once Apply saves it', async () => {
    await openPageSetup();
    const dialog = pageSetup()!;
    await click(control(dialog, 'Header'));
    await waitForPage(() =>
      expect(input(dialog, 'Header Left')).not.toBeNull()
    );
    type(input(dialog, 'Header Left'), 'Quarterly review');

    await press(control(dialog, 'Apply'));
    await waitForPage(() => expect(pageSetup()).toBeUndefined());
    await waitForPage(() =>
      expect(document.activeElement).toBe(tour('report-page-setup'))
    );
    expect(
      document.querySelector('.report-print-header')?.textContent
    ).toContain('Quarterly review');
  });

  it('puts its header before the report and its footer after it, as a tagged PDF reads them', async () => {
    await openPageSetup();
    const dialog = pageSetup()!;
    await click(control(dialog, 'Header'));
    await waitForPage(() =>
      expect(input(dialog, 'Header Left')).not.toBeNull()
    );
    type(input(dialog, 'Header Left'), 'Quarterly review');
    await click(control(dialog, 'Footer'));
    await waitForPage(() =>
      expect(input(dialog, 'Footer Left')).not.toBeNull()
    );
    type(input(dialog, 'Footer Left'), 'Confidential');
    await press(control(dialog, 'Apply'));
    await waitForPage(() =>
      expect(document.querySelector('.report-print-header')).not.toBeNull()
    );

    const header = document.querySelector('.report-print-header')!;
    const content = document.querySelector('.report-print-content')!;
    const footer = document.querySelector('.report-print-footer-fields')!;
    expect(footer.textContent).toContain('Confidential');
    const follows = (a: Node, b: Node) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(header, content)).toBe(true);
    expect(follows(content, footer)).toBe(true);
  });
});
