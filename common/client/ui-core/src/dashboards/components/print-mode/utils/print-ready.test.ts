// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { printAsPdf } from './print-ready.ts';

describe('printAsPdf', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.title = '';
  });

  // The document's title as the print dialog opens
  function printed(title: string): string {
    let shown = '';
    vi.spyOn(window, 'print').mockImplementation(() => {
      shown = document.title;
    });
    printAsPdf(title);
    return shown;
  }

  it('titles the document as the PDF is named while the dialog is open, then gives the tab its title back', () => {
    document.title = 'Prices and indicators · dagboard.ai';
    expect(printed('Prices and indicators')).toBe('Prices and indicators');
    window.dispatchEvent(new Event('afterprint'));
    expect(document.title).toBe('Prices and indicators · dagboard.ai');
  });

  it("names it without what a file name can't hold, and a title of which nothing is kept as Untitled Dagboard", () => {
    expect(printed('Q1/Q2: "sales"?')).toBe('Q1_Q2_ _sales_');
    window.dispatchEvent(new Event('afterprint'));
    expect(printed('..')).toBe('Untitled Dagboard');
  });

  it('keeps a title the document took while the dialog was open', () => {
    document.title = 'Prices · dagboard.ai';
    printed('Prices');
    document.title = 'Home · dagboard.ai';
    window.dispatchEvent(new Event('afterprint'));
    expect(document.title).toBe('Home · dagboard.ai');
  });
});
