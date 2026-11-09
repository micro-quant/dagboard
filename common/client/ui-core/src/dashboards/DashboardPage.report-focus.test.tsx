// @vitest-environment jsdom
// The keyboard focus as the report opens from Share's PDF tab, as it closes, and as its PDF as an
// image is made: the control that had it goes each time, so the focus moves to a control of what
// shows, rather than falling to the page. The report's close button says what it closes.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  button,
  click,
  dialogPart,
  openPage,
  openPdf,
  toolbar,
  waitForPage,
} from './DashboardPage.testing.tsx';
import { act } from 'react';
import { modals } from '@mantine/modals';
import { afterEach, describe, expect, it, vi } from 'vitest';

import useLayoutStore from '../core/hooks/useLayoutStore.ts';
import { closeShareDialog } from './toolbar/share-dialog.ts';

// html2pdf, which the report's PDF as an image draws with, and the jsPDF document it gives
const html2pdf = vi.hoisted(() => {
  const pdf = {
    internal: {
      getNumberOfPages: () => 1,
      pageSize: { getWidth: () => 11, getHeight: () => 8.5 },
    },
    setPage: () => {},
    setFontSize: () => {},
    setTextColor: () => {},
    text: () => {},
    save: (_name?: string) => {},
  };
  const worker = {
    from: () => worker,
    set: () => worker,
    toContainer: async () => {},
    toCanvas: async () => {},
    toImg: async () => {},
    toPdf: () => ({ get: async () => pdf }),
  };
  return { pdf, worker };
});
vi.mock('html2pdf.js/src/index.js', () => ({
  default: () => html2pdf.worker,
}));

const tour = (id: string) =>
  document.querySelector<HTMLElement>(`[data-tour='${id}']`);

// A press from the keyboard: the control has the focus as it acts
async function press(element: HTMLElement) {
  act(() => element.focus());
  await click(element);
}

// Share, its PDF tab, then the tab's `part`, pressed from the keyboard
async function fromShare(part: 'report' | 'edit-report') {
  act(() => button('Share')!.focus());
  await openPdf();
  await press(dialogPart(part));
  await waitForPage(() => expect(toolbar()).toBeNull());
}

describe('the focus as the report opens and closes', () => {
  afterEach(() => {
    act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
    act(() => closeShareDialog());
    act(() => modals.closeAll());
    vi.restoreAllMocks();
  });

  it("moves to the report's Save as PDF once Lay out as a report opens it", async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    await openPage();

    await fromShare('report');
    await waitForPage(() =>
      expect(document.activeElement).toBe(tour('report-generate-pdf'))
    );
  });

  it('moves to Page Setup once Edit report layout opens the report to edit', async () => {
    await openPage();

    await fromShare('edit-report');
    await waitForPage(() =>
      expect(document.activeElement).toBe(tour('report-page-setup'))
    );
  });

  it("moves to the toolbar's Share once the report's Close closes it", async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    await openPage();
    await fromShare('report');
    await waitForPage(() => expect(tour('report-close')).not.toBeNull());
    // The bar isn't a dialog, so its × says what it closes
    expect(tour('report-close')!.getAttribute('aria-label')).toBe(
      'Close the report'
    );

    await press(tour('report-close')!);
    await waitForPage(() => expect(toolbar()).not.toBeNull());
    await waitForPage(() =>
      expect(document.activeElement).toBe(tour('dagboard-toolbar-share'))
    );
  });

  it('moves back to More ways to save a PDF once the PDF as an image is saved', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => {});
    const save = vi.spyOn(html2pdf.pdf, 'save');
    await openPage();
    await fromShare('report');

    const options = tour('report-pdf-options')!;
    await press(options);
    await waitForPage(() =>
      expect(document.body.textContent).toContain('Download PDF (image)')
    );
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (menuItem) => menuItem.textContent === 'Download PDF (image)'
    )!;
    await press(item);
    await waitForPage(() => expect(save).toHaveBeenCalled());
    await waitForPage(() =>
      expect(document.activeElement).toBe(tour('report-pdf-options'))
    );
  });
});
