// @vitest-environment jsdom
// The header and footer the report's Page Setup gives every printed page.
import { act } from 'react';
import { formatDate } from '@microquant/model/core/i18n/locale';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PageSetupPrint } from './ReportPrint.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const blank = { left: '', center: '', right: '' };

// The dagboard's state, which the header and footer read through its context
const dagboard = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
}));

vi.mock('../../providers/DagboardProvider/DagboardProvider.tsx', () => ({
  useDagboardContext: (selector: (state: unknown) => unknown) =>
    selector(dagboard.state),
}));

let container: HTMLElement | undefined;
let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  container?.remove();
});

/** Renders the header and footer of a dagboard named `id` with its Page Setup's `header` and `footer`. */
function render(id: string, header = blank, footer = blank) {
  dagboard.state = {
    dashboard: { id, settings: { report: { header, footer } } },
  };
  container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  act(() =>
    root.render(
      <>
        <PageSetupPrint part="header" />
        <PageSetupPrint part="footer" />
      </>
    )
  );
  unmount = () => act(() => root.unmount());
  const texts = (selector: string) => {
    const fields = container!.querySelector(selector);
    return fields && [...fields.children].map((field) => field.textContent);
  };
  return {
    header: texts('.report-print-header'),
    footer: texts('.report-print-footer-fields'),
  };
}

describe("the report's Page Setup header and footer in print", () => {
  it('prints nothing without them', () => {
    expect(render('prices')).toEqual({ header: null, footer: null });
  });

  it('prints their texts on the left, the center and the right, with the placeholders filled in', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const today = new Date(2026, 10, 2, 12);
    vi.setSystemTime(today);
    try {
      const { header, footer } = render(
        'prices',
        { left: 'ZZHEADERLEFT ${dashboardName}', center: '', right: '${date}' },
        { left: '', center: '${currentUrl}', right: 'ZZFOOTERRIGHT ${pageCount}' }
      );
      expect(header).toEqual([
        'ZZHEADERLEFT prices',
        '',
        formatDate(today),
      ]);
      // the page count is the browser's, which only the PDF as an image has
      expect(footer).toEqual(['', `${window.location.origin}${window.location.pathname}`, 'ZZFOOTERRIGHT']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('names a dagboard not saved yet "Untitled Dagboard", as its footer does', () => {
    const { header } = render(NEW_PAGE_ID, {
      ...blank,
      left: '${dashboardName}',
    });
    expect(header).toEqual(['Untitled Dagboard', '', '']);
  });

  it('shows only in print', () => {
    render('prices', { ...blank, center: 'Confidential' });
    expect(
      container!.querySelector<HTMLElement>('.report-print-header')!.style.display
    ).toBe('none');
  });
});
